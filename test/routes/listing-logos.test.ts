/** A listing's logo: sent by the business, checked by the desk, then served to everyone from its own address. */
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createEventBus, runHousekeeping } from '../../src/app';
import { forgetLogoAsker, LOGO } from '../../src/modules/catalog';
import { listingLogos, listings } from '../../src/modules/catalog/tables';
import { users } from '../../src/modules/identity/tables';
import { vendorMembers } from '../../src/modules/vendors/tables';
import { auditLog, outbox } from '../../src/platform/db/tables';
import { EDGE_TAG } from '../../src/platform/http/context';
import { mustRun } from '../../src/platform/queue';
import { deskBrowser } from '../desk';
import { Browser, makeEnv, type TestEnv } from '../helpers';
import { JPEG, PNG, WEBP } from '../pictures';

const OWNER = 'riya@patangcrm.example';
const EDITOR = 'kunal@patangcrm.example';
const ANALYST = 'asha@patangcrm.example';
const DETAILS = '/business/listings/patang-crm/details';
const SEND = '/business/listings/patang-crm/logo';
const REVIEWS = '/products/patang-crm/reviews';

let env: TestEnv;
let owner: Browser;
let editor: Browser;
let analyst: Browser;
let desk: Browser;

const listing = async () => (await env.deps.db.select().from(listings).where(eq(listings.slug, 'patang-crm')))[0]!;
const row = async (status: 'waiting' | 'live' | 'refused' | 'taken_down') => (await env.deps.db.select().from(listingLogos).where(eq(listingLogos.status, status)))[0]!;
const idOf = async (email: string) => (await env.deps.db.select({ id: users.id }).from(users).where(eq(users.emailHash, await env.deps.keys.hash('email', email))))[0]!.id;
const g13 = () => env.mailer.sent.filter((m) => m.kind === 'G13');
const drain = () => createEventBus().drainAll(env.deps, 3);
const picture = (b: Uint8Array<ArrayBuffer>, name = 'logo.png') => new File([b], name, { type: 'image/png' });
const send = (who: Browser, file?: File) => who.postForm(SEND, {}, file, 'logo');
const visitor = () => new Browser(env);

beforeAll(async () => {
  env = await makeEnv();
  [owner, editor, analyst] = [new Browser(env), new Browser(env), new Browser(env)];
  await owner.signIn(OWNER, 'business', 'Riya Kapoor');
  await editor.signIn(EDITOR, 'business', 'Kunal Shah');
  await analyst.signIn(ANALYST, 'business', 'Asha Menon');
  const vendorId = (await listing()).vendorId!;
  await env.deps.db.insert(vendorMembers).values([
    { vendorId, userId: await idOf(EDITOR), role: 'editor', status: 'active' },
    { vendorId, userId: await idOf(ANALYST), role: 'analyst', status: 'active' },
  ]);
  desk = await deskBrowser(env, 'farah', 'Farah Khan', 'trust_lead');
});
afterAll(() => env.close());

describe('a listing’s logo', () => {
  it('has no sample logo, so the sample pages cost what they did', async () => {
    expect((await env.deps.db.select().from(listings)).every((l) => l.logo === null)).toBe(true);
  });

  it('is sent by people who edit the listing only, and refused with what to change', async () => {
    expect((await send(analyst, picture(PNG))).status).toBe(404);
    expect((await visitor().postForm('/business/listings/saral-sales/logo', {}, picture(PNG), 'logo')).status).toBe(303);
    expect((await owner.postForm('/business/listings/saral-sales/logo', {}, picture(PNG), 'logo')).status).toBe(404);
    expect((await owner.post(SEND, {}, { csrf: 'wrong' })).status).toBe(403);
    const none = await send(owner);
    expect(none.status).toBe(422);
    expect(await none.text()).toContain('Choose a picture first.');
    const svg = await send(owner, picture(new Uint8Array(Buffer.from('<svg onload="alert(1)"/>'))));
    expect(svg.status).toBe(422);
    const html = await svg.text();
    expect(html).toContain('SVG included, aren’t accepted.');
    expect(html).toContain('href="#f-logo"');
    expect(await (await send(owner, picture(new Uint8Array(LOGO.maxBytes + 1)))).text()).toContain('over 512 KB');
    expect((await send(owner, picture(new Uint8Array(600 * 1024)))).status).toBe(413);
    expect(env.files.kept.size).toBe(0);
  });

  it('waits for the desk: the team sees it, buyers don’t, and a second one replaces it', async () => {
    const before = env.files.kept.size;
    const note = 'taken at home, 12.97 N';
    const res = await send(editor, picture(new Uint8Array(Buffer.concat([JPEG, Buffer.from(note)])), 'me.jpg'));
    expect({ status: res.status, at: res.headers.get('location') }).toEqual({ status: 303, at: `${DETAILS}?done=logo#logo` });
    const first = await row('waiting');
    expect(env.files.kept.size).toBe(before + 1);
    // In the store it is encrypted, like every file there.
    expect(Buffer.from(env.files.kept.get(first.storeKey!)!).includes(Buffer.from([0xff, 0xd8, 0xff]))).toBe(false);

    expect((await send(editor, picture(PNG))).status).toBe(303);
    const x = await row('waiting');
    expect(x.id).not.toBe(first.id);
    expect(env.files.kept.has(first.storeKey!)).toBe(false);
    expect(mustRun('listing.logo_dropped')).toBeTruthy();
    expect(await env.deps.db.select().from(outbox).where(eq(outbox.topic, 'listing.logo_dropped'))).toHaveLength(1);

    const page = await (await owner.get(DETAILS)).text();
    expect(page).toContain('Our team checks it before buyers see it');
    const seen = await owner.get(`${SEND}/waiting`);
    expect(seen.headers.get('content-type')).toBe('image/png');
    expect(seen.headers.get('cache-control')).toBe('private, no-store');
    expect((await visitor().get(`${SEND}/waiting`)).status).toBe(303);
    expect((await visitor().get(`/logos/${x.file}`)).status).toBe(404);
    expect(await (await visitor().get(REVIEWS)).text()).not.toContain('/logos/');
    expect((await listing()).logo).toBeNull();
  });

  it('goes live when the desk approves, on every list, with its own address, size and words', async () => {
    const x = await row('waiting');
    const mod = await deskBrowser(env, 'moin', 'Moin Akhtar', 'moderator');
    expect((await mod.get(`/listing-logos/${x.id}`)).status).toBe(403);
    expect((await mod.get(`/listing-logos/${x.id}/picture`)).status).toBe(403);
    expect(await (await desk.get('/listing-changes')).text()).toContain(`href="/listing-logos/${x.id}"`);
    const page = await (await desk.get(`/listing-logos/${x.id}`)).text();
    expect(page).toContain('It couldn’t be taken for another brand’s logo.');
    expect((await desk.get(`/listing-logos/${x.id}/picture`)).headers.get('content-type')).toBe('image/png');

    env.edge.purged.length = 0;
    expect((await desk.post(`/listing-logos/${x.id}/approve`, {})).headers.get('location')).toBe('/listing-changes?done=approved');
    expect((await desk.post(`/listing-logos/${x.id}/approve`, {})).status).toBe(404);
    expect(env.edge.purged.flat()).toContain(EDGE_TAG.listing((await listing()).id));
    const src = `/logos/${x.file}`;
    const img = `<img class="tile tile-lg" src="${src}" width="74" height="74" alt="Patang CRM logo"/>`;
    expect(await (await visitor().get(REVIEWS)).text()).toContain(img);
    for (const path of ['/categories/crm', '/search?q=patang', '/compare/patang-crm-vs-saral-sales', '/products/saral-sales/alternatives']) {
      expect(await (await visitor().get(path)).text(), path).toMatch(new RegExp(`src="${src.replace('.', '\\.')}" width="\\d\\d" height="\\d\\d" alt="Patang CRM logo" loading="lazy"`));
    }
    const file = await visitor().get(src);
    expect(file.status).toBe(200);
    expect(file.headers.get('content-type')).toBe('image/png');
    expect(file.headers.get('x-content-type-options')).toBe('nosniff');
    expect(file.headers.get('cache-control')).toBe('public, max-age=31536000, immutable');
    expect(file.headers.get('cross-origin-resource-policy')).toBe('same-origin');
    expect(file.headers.getSetCookie()).toEqual([]);
    const digest = Buffer.from(await crypto.subtle.digest('SHA-256', await file.arrayBuffer())).toString('hex');
    expect(x.file).toBe(`${digest.slice(0, 32)}.png`);
    expect(g13()).toHaveLength(1);
    expect(g13()[0]!.to).toBe(EDITOR);
    expect(g13()[0]!.text).toContain('we changed the logo of Patang CRM from your initials to the one you sent');
  });

  it('keeps the live one when a new one is refused, and says why', async () => {
    await send(owner, picture(WEBP));
    const x = await row('waiting');
    expect(await (await desk.post(`/listing-logos/${x.id}/refuse`, { answer: 'no' })).text()).toContain('Say why in 10 to 300 characters.');
    expect((await desk.post(`/listing-logos/${x.id}/refuse`, { answer: 'it looks like another company’s mark.' })).status).toBe(303);
    expect((await listing()).logo).toBe((await row('live')).file);
    expect(env.files.kept.has(x.storeKey!)).toBe(false);
    expect((await row('refused')).storeKey).toBeNull();
    expect(await (await owner.get(DETAILS)).text()).toContain('We didn’t use the logo you sent, because it looks like another company’s mark.');
    expect(g13()[1]!.text).toContain('from the old one to the one you sent, because it looks like another company’s mark.');
  });

  it('goes back to the initials at once when the business removes it, and the file goes', async () => {
    const live = await row('live');
    expect((await analyst.post(`${SEND}/remove`, {})).status).toBe(404);
    expect((await owner.post(`${SEND}/remove`, {})).headers.get('location')).toBe(`${DETAILS}?done=logo-gone#logo`);
    expect((await listing()).logo).toBeNull();
    expect((await visitor().get(`/logos/${live.file}`)).status).toBe(404);
    expect(env.files.kept.has(live.storeKey!)).toBe(false);
    expect(await (await visitor().get(REVIEWS)).text()).toContain('<span class="tile tile-indigo tile-lg" aria-hidden="true">PC</span>');
  });

  it('comes down on the desk with a reason, which the business reads', async () => {
    await send(owner, picture(JPEG));
    await desk.post(`/listing-logos/${(await row('waiting')).id}/approve`, {});
    const x = await row('live');
    expect(await (await desk.get('/listings/patang-crm')).text()).toContain(`href="/listing-logos/${x.id}"`);
    expect((await desk.post(`/listing-logos/${x.id}/refuse`, { answer: 'the brand it copies wrote to us' })).status).toBe(404);
    expect((await desk.post(`/listing-logos/${x.id}/take-down`, { answer: 'the brand it copies wrote to us' })).headers.get('location')).toBe('/listings/patang-crm');
    expect((await listing()).logo).toBeNull();
    expect(env.files.kept.has(x.storeKey!)).toBe(false);
    expect(await (await owner.get(DETAILS)).text()).toContain('We took your logo down, because the brand it copies wrote to us.');
    expect(await (await desk.get('/listings/patang-crm')).text()).toContain('Logo taken down by Farah Khan: the brand it copies wrote to us');
    expect(g13().at(-1)!.subject).toBe('We took down the logo of Patang CRM');
  });

  it('can’t go live for a business that no longer runs the listing', async () => {
    await send(owner, picture(PNG));
    const x = await row('waiting');
    const { vendorId } = await listing();
    await env.deps.db.update(listings).set({ vendorId: crypto.randomUUID() }).where(eq(listings.slug, 'patang-crm'));
    expect(await (await desk.get(`/listing-logos/${x.id}`)).text()).toContain('Another business runs this listing now');
    expect((await desk.post(`/listing-logos/${x.id}/approve`, {})).status).toBe(404);
    await env.deps.db.update(listings).set({ vendorId }).where(eq(listings.slug, 'patang-crm'));
    expect((await listing()).logo).toBeNull();
  });

  it('logs each step, limits a day’s tries, forgets who sent it and deletes old answers', async () => {
    await drain();
    const actions = (await env.deps.db.select({ a: auditLog.action }).from(auditLog)).map((x) => x.a);
    for (const a of ['listing.logo_asked', 'listing.logo_decided', 'listing.logo_removed', 'listing.logo_taken_down']) expect(actions, a).toContain(a);
    let last = 303;
    for (let i = 0; i < LOGO.perDay && last === 303; i++) last = (await send(owner, picture(PNG))).status;
    expect(last).toBe(422);
    expect(await forgetLogoAsker(env.deps.db, await idOf(OWNER))).toBeGreaterThan(0);
    expect(await env.deps.db.select().from(listingLogos).where(and(eq(listingLogos.askedBy, await idOf(OWNER))))).toEqual([]);
    env.clock.advance((LOGO.keepAnswerDays + 1) * 86_400_000);
    await runHousekeeping(env.deps);
    expect((await env.deps.db.select().from(listingLogos)).map((x) => x.status)).toEqual(['waiting']);
  });
});
