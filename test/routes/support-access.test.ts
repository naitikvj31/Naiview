/** Support access (Y05): support asks, an owner lets them look for a set time, support views only, and the owners see every page. */
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createEventBus, runHousekeeping } from '../../src/app';
import { listings } from '../../src/modules/catalog/tables';
import { users } from '../../src/modules/identity/tables';
import { access, accessLog } from '../../src/modules/support/tables';
import { vendorMembers } from '../../src/modules/vendors/tables';
import { verifyAuditChain } from '../../src/platform/store';
import { deskBrowser } from '../desk';
import { Browser, makeEnv, type TestEnv } from '../helpers';

const HOUR = 3_600_000;
const RIYA = 'riya@patangcrm.example';
let env: TestEnv;
let riya: Browser;
let kiran: Browser;
let sana: Browser;
let vendorId = '';
let page = '';
let ref = '';

const deliver = () => createEventBus().drainAll(env.deps);

beforeAll(async () => {
  env = await makeEnv();
  riya = new Browser(env);
  await riya.signIn(RIYA, 'business', 'Riya Kapoor');
  vendorId = (await env.deps.db.select({ v: listings.vendorId }).from(listings).where(eq(listings.slug, 'patang-crm')))[0]!.v!;
  page = `/business/support-access/${vendorId}`;
  kiran = new Browser(env);
  await kiran.signIn('kiran@patangcrm.example', 'business', 'Kiran Rao');
  const [u] = await env.deps.db.select({ id: users.id }).from(users).where(eq(users.emailHash, await env.deps.keys.hash('email', 'kiran@patangcrm.example')));
  await env.deps.db
    .insert(vendorMembers)
    .values({ vendorId, userId: u!.id, role: 'analyst', status: 'active' })
    .onConflictDoUpdate({ target: [vendorMembers.vendorId, vendorMembers.userId], set: { role: 'analyst', status: 'active' } });
  sana = await deskBrowser(env, 'sana', 'Sana Khan', 'support');
});
afterAll(() => env.close());

describe('support access (Y05)', () => {
  it('is only for the business’s team, and only owners give it', async () => {
    const outsider = new Browser(env);
    await outsider.signIn('meera@saralsales.example', 'business', 'Meera Shah');
    expect((await outsider.get(page)).status).toBe(404);
    expect((await riya.get('/business/support-access/not-an-id')).status).toBe(404);
    expect((await new Browser(env).get(page)).status).toBe(303);
    const owner = await riya.get(page);
    expect(owner.headers.get('cache-control')).toBe('private, no-store');
    const html = await owner.text();
    expect(html).toContain('Nobody from NaiView can see your account right now.');
    expect(html).toContain('Access is for an open support case');
    // As the design has it, the page leads to the company's other security settings.
    expect(html).toContain(`href="/business/security/${vendorId}"`);
    expect(await (await kiran.get(page)).text()).toContain('Only an owner can give access. Ask Riya Kapoor.');
    expect(await (await riya.get('/business/support-access')).headers.get('location')).toBe(page);
    expect(await (await riya.get(`/business/team/${vendorId}`)).text()).toContain(`href="${page}"`);
  });

  it('lets support ask from the case, as a reply the owners also see', async () => {
    const form = await (await riya.get('/support/new')).text();
    const productId = /<option value="([0-9a-f-]{36})"[^>]*>Patang CRM<\/option>/.exec(form)![1]!;
    const res = await riya.post('/support/new', { as: 'business', b: vendorId, topic: 'widgets', product: productId, subject: 'Widget not on our pricing page', body: 'The widget code is on our pricing page but nothing shows there since this morning.', urgent: '' });
    ref = /C-\d{6}/.exec(res.headers.get('location')!)![0];

    const desk = await (await sana.get(`/support/cases/${ref}`)).text();
    expect(desk).toContain('Their account');
    expect(desk).toContain('Ask the owners');
    expect((await sana.post(`/support/cases/${ref}/access`, { area: 'everything' })).status).toBe(422);
    const asked = await sana.post(`/support/cases/${ref}/access`, { area: 'widgets' });
    expect(asked.headers.get('location')).toBe(`/support/cases/${ref}?done=asked`);
    await deliver();
    const mail = env.mailer.lastTo(RIYA, 'J03')!;
    expect(mail.text).toContain(`/business/support-access/${vendorId}`);
    expect(mail.text).toContain('We can only look, not change anything');
    expect(await (await sana.get(`/support/cases/${ref}`)).text()).toContain('No owner has allowed it yet.');

    const html = await (await riya.get(page)).text();
    expect(html).toContain('Sana from NaiView support asked to look');
    expect(html).toContain(`<option value="${ref}" selected="">`);
    expect(html).toMatch(/value="widgets" checked=""/);
  });

  it('starts when an owner gives it, emails the owners, and lets support look', async () => {
    expect((await kiran.post(`${page}/give`, { case: ref, area: 'widgets', hours: '1' })).status).toBe(403);
    const bad = await riya.post(`${page}/give`, { case: ref, area: '', hours: '5' });
    expect(bad.status).toBe(422);
    expect(await bad.text()).toContain('Choose what support can see.');
    expect((await riya.post(`${page}/give`, { case: 'C-000000', area: 'widgets', hours: '1' })).status).toBe(422);

    const given = await riya.post(`${page}/give`, { case: ref, area: 'widgets', hours: '1' });
    expect(given.headers.get('location')).toBe(`${page}?done=given`);
    expect((await riya.post(`${page}/give`, { case: ref, area: 'dashboard', hours: '24' })).status).toBe(409);
    await deliver();
    const started = env.mailer.lastTo(RIYA, 'F15')!;
    expect(started.subject).toMatch(/^NaiView Support can see Patang Labs until /);
    expect(started.text).toContain(`/business/support-access/${vendorId}`);
    expect(await (await riya.get(page)).text()).toContain('Support can see widgets and badges for case');

    const desk = await (await sana.get(`/support/cases/${ref}`)).text();
    const href = /href="(\/support\/access\/[0-9a-f-]{36})"/.exec(desk)![1]!;
    const view = await (await sana.get(href)).text();
    expect(view).toContain('Viewing Patang Labs with permission');
    expect(view).toContain('data-naiview-product=&quot;patang-crm&quot;');
    expect(view).not.toContain('Published reviews');
    expect((await sana.get(`${href}?page=team`)).status).toBe(403);
    expect(await (await riya.get(page)).text()).toContain('Sana from support opened Products');
  });

  it('ends by itself when the time is up', async () => {
    const [row] = await env.deps.db.select().from(access).where(eq(access.status, 'active'));
    env.clock.advance(HOUR + 60_000);
    sana = await deskBrowser(env, 'sana2', 'Sana Two', 'support');
    expect((await sana.get(`/support/access/${row!.id}`)).status).toBe(403);
    expect((await runHousekeeping(env.deps)).accessEnded).toBe(1);
    await deliver();
    expect(env.mailer.lastTo(RIYA, 'F16')!.text).toContain('The time ran out');
    expect(await (await riya.get(page)).text()).toContain('Access ended when its time was up');
  });

  it('shows the whole account without addresses, and an owner can end it at once', async () => {
    await riya.post(`${page}/give`, { case: ref, area: 'dashboard', hours: '24' });
    const [row] = await env.deps.db.select().from(access).where(eq(access.status, 'active'));
    const products = await (await sana.get(`/support/access/${row!.id}`)).text();
    expect(products).toContain('Published reviews');
    const team = await (await sana.get(`/support/access/${row!.id}?page=team`)).text();
    expect(team).toContain('Riya Kapoor');
    expect(team).toContain('Analyst');
    expect(team).not.toContain('patangcrm.example');
    expect(await env.deps.db.select().from(accessLog).where(eq(accessLog.accessId, row!.id))).toHaveLength(2);

    expect((await kiran.post(`${page}/end`, {})).status).toBe(403);
    expect((await riya.post(`${page}/end`, {})).headers.get('location')).toBe(`${page}?done=ended`);
    await deliver();
    expect(env.mailer.lastTo(RIYA, 'F16')!.text).toContain('Riya Kapoor ended it');
    expect((await sana.get(`/support/access/${row!.id}`)).status).toBe(403);
  });

  it('never asks about a reviewer, and forgets access after a year', async () => {
    const reviewer = new Browser(env);
    await reviewer.signIn('kavya@ankurtextiles.example', 'member', 'Kavya Nair');
    const res = await reviewer.post('/support/new', { as: 'reviewer', topic: 'my_review', subject: 'My review is still waiting', body: 'The review I wrote two days ago still says it is being checked.', urgent: '' });
    const mine = /C-\d{6}/.exec(res.headers.get('location')!)![0];
    expect(await (await sana.get(`/support/cases/${mine}`)).text()).not.toContain('Their account');
    expect((await sana.post(`/support/cases/${mine}/access`, { area: 'widgets' })).status).toBe(404);

    env.clock.advance(366 * 24 * HOUR);
    const swept = await runHousekeeping(env.deps);
    expect(swept.accessDeleted).toBe(2);
    expect(await env.deps.db.select().from(access)).toEqual([]);
    expect(await verifyAuditChain(env.deps.db)).toBeNull();
  });
});
