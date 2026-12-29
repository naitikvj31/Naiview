/**
 * The public API: who may make a key and what ends it, what each call gives and refuses, repeats, limits, and the
 * OpenAPI file and developer page that describe it.
 */
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { and, desc, eq, inArray } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { runHousekeeping } from '../../src/app';
import { ENDPOINTS, type Endpoint, problemsOf } from '../../src/modules/api/contract';
import { API, IDEMPOTENCY_KEY, PROBLEMS } from '../../src/modules/api/domain';
import { apiKeysExport } from '../../src/modules/api/keys';
import { apiRoutes } from '../../src/modules/api/routes';
import { openApi } from '../../src/modules/api/openapi';
import { apiKeys, apiRequests, SCOPES } from '../../src/modules/api/tables';
import { asked } from '../../src/modules/automations/tables';
import { listings } from '../../src/modules/catalog/tables';
import { CONVERSION } from '../../src/modules/commerce/domain';
import { clicks, conversions, leads } from '../../src/modules/commerce/tables';
import { users } from '../../src/modules/identity/tables';
import { fromBase32, hotp, stepAt } from '../../src/modules/identity/two-step-domain';
import { INVITE } from '../../src/modules/invites/domain';
import { inviteStops, reviewLinks } from '../../src/modules/invites/tables';
import { reviews } from '../../src/modules/reviews/tables';
import { ownershipDisputes, sanctions, vendorMembers } from '../../src/modules/vendors/tables';
import { uuidv7 } from '../../src/platform/crypto';
import { auditLog } from '../../src/platform/db/tables';
import { MemoryHooks, signHook } from '../../src/platform/webhooks';
import { Browser, makeEnv, metaOf, ORIGIN, type TestEnv } from '../helpers';

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

let env: TestEnv;
let owner: Browser;
let analyst: Browser;
let rival: Browser;
let app: Uint8Array<ArrayBuffer>;
let own: typeof listings.$inferSelect;
let other: typeof listings.$inferSelect;
let page: string;
let ownerId: string;
/** A key with every scope. */
let key = '';

const db = () => env.deps.db;
const userId = async (email: string) => (await db().select({ id: users.id }).from(users).where(eq(users.emailHash, await env.deps.keys.hash('email', email))))[0]!.id;
const code = () => hotp(app, stepAt(env.clock.now.getTime()));
const audits = (action: string) => db().select().from(auditLog).where(eq(auditLog.action, action));
const keyIn = (html: string) => /nvsk_[A-Za-z0-9_-]{43}/.exec(html)?.[0] ?? '';
const rows = () => db().select().from(apiKeys);

interface Sent {
  key?: string | null;
  ip?: string;
  idem?: string | null;
  headers?: Record<string, string>;
  method?: string;
}
async function call(path: string, body?: unknown, o: Sent = {}) {
  const res = await env.app.request(ORIGIN + path, {
    method: o.method ?? (body === undefined ? 'GET' : 'POST'),
    body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
    headers: {
      'cf-connecting-ip': o.ip ?? '203.0.113.5',
      ...(o.key === null ? {} : { authorization: `Bearer ${o.key ?? key}` }),
      ...(body === undefined ? {} : { 'content-type': 'application/json', ...(o.idem === null ? {} : { 'idempotency-key': o.idem ?? uuidv7() }) }),
      ...o.headers,
    },
  });
  // True of every answer the API gives, good or bad.
  expect(res.headers.get('cache-control'), path).toBe('private, no-store');
  expect(res.headers.get('set-cookie'), path).toBeNull();
  const text = await res.text();
  return { status: res.status, headers: res.headers, json: (text ? JSON.parse(text) : null) as any };
}
/** A good answer, which must hold exactly what the contract says and nothing more. */
async function good(name: keyof typeof ENDPOINTS, path: string, body?: unknown, o?: Sent) {
  const res = await call(path, body, o);
  expect(res.status, JSON.stringify(res.json)).toBe(ENDPOINTS[name].status);
  expect(ENDPOINTS[name].answer.parse(res.json)).toEqual(res.json);
  return res.json;
}
async function refused(problem: keyof typeof PROBLEMS, path: string, body?: unknown, o?: Sent) {
  const res = await call(path, body, o);
  expect([res.status, res.json.code], JSON.stringify(res.json)).toEqual([PROBLEMS[problem].status, problem]);
  expect(res.headers.get('content-type')).toBe('application/problem+json');
  expect(res.json).toMatchObject({ type: `${ORIGIN}/developers#${problem.replace(/_/g, '-')}`, status: PROBLEMS[problem].status, title: PROBLEMS[problem].title });
  expect(res.json.request_id).toBe(res.headers.get('x-request-id'));
  return res;
}
const makeKey = async (scopes: readonly string[], name = 'CRM', by = owner) => by.post(page, [['name', name], ...scopes.map((s): [string, string] => ['scopes', s])]);
const secondStep = async () => {
  const given = await owner.post('/account/two-step/check', { do: 'recent', next: page, code: await code() });
  expect(given.headers.get('location')).toBe(page);
};
const LETTERS = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
let clickN = 0;
async function click(listingId = own.id, at = env.clock.now) {
  const n = ++clickN;
  const clickId = `c_${LETTERS[Math.floor(n / 32)]}${LETTERS[n % 32]}QXWVTR`;
  await db().insert(clicks).values({ id: uuidv7(), clickId, linkId: 'lnk_PATNG1', listingId, fromPage: 'listing', counted: true, tracked: true, deviceClass: 'desktop', createdAt: at });
  return clickId;
}

beforeAll(async () => {
  env = await makeEnv();
  [owner, analyst, rival] = [new Browser(env), new Browser(env), new Browser(env)];
  await owner.signIn('riya@patangcrm.example', 'business', 'Riya Kapoor');
  await analyst.signIn('kiran@patangcrm.example', 'business', 'Kiran Rao');
  await rival.signIn('arvind@meghdoot.example', 'business');
  [own] = (await db().select().from(listings).where(eq(listings.slug, 'patang-crm'))) as [typeof own];
  [other] = (await db().select().from(listings).where(and(eq(listings.state, 'claimed'), eq(listings.websiteDomain, 'meghdoot.example')))) as [typeof other];
  await db().insert(vendorMembers).values({ vendorId: own.vendorId!, userId: await userId('kiran@patangcrm.example'), role: 'analyst', status: 'active' });
  ownerId = await userId('riya@patangcrm.example');
  page = `/business/api/${own.vendorId}`;
});
afterAll(() => env.close());
// A new minute for each test, so none runs into another's request limit.
beforeEach(() => env.clock.advance(MIN));

describe('making a key', () => {
  it('is for owners and admins, and a 404 for everyone else', async () => {
    expect((await owner.get('/business/api')).headers.get('location')).toBe(page);
    const res = await owner.get(page);
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('private, no-store');
    expect(await res.text()).toContain(own.id);
    for (const b of [analyst, rival]) {
      expect((await b.get(page)).status).toBe(404);
      expect((await makeKey(['reviews:read'], 'x', b)).status).toBe(404);
    }
    expect((await owner.get('/business/api/nope')).status).toBe(404);
    expect((await new Browser(env).get(page)).headers.get('location')).toMatch(/^\/signin/);
    expect(await (await owner.get('/business/listings/patang-crm')).text()).toContain(`href="${page}"`);
    expect(await (await analyst.get('/business/listings/patang-crm')).text()).not.toContain('/business/api/');
  });

  it('needs two-step sign-in and the form’s token', async () => {
    expect((await makeKey(['reviews:read'])).headers.get('location')).toBe('/account/two-step?need=business');
    await owner.post('/account/two-step/start', { method: 'app' });
    app = fromBase32(/<code>([A-Z2-7 ]{39})<\/code>/.exec(await (await owner.get('/account/two-step/app')).text())![1]!.replace(/ /g, ''));
    await owner.post('/account/two-step/app', { code: await code() });
    expect((await owner.post('/account/two-step/on', { saved: 'yes' })).headers.get('location')).toBe('/account/two-step?done=on');
    expect((await owner.post(page, { name: 'CRM', scopes: 'reviews:read' }, { csrf: null })).status).toBe(403);
    expect(await rows()).toEqual([]);
  });

  it('asks for a name and at least one scope it knows', async () => {
    const res = await makeKey(['everything'], ' ');
    expect(res.status).toBe(422);
    const html = await res.text();
    expect(html).toContain('Name the system');
    expect(html).toContain('Choose at least one thing');
    expect((await makeKey(['reviews:read'], `nvsk_${'a'.repeat(30)}`)).status).toBe(422);
    expect(await rows()).toEqual([]);
  });

  it('shows it once, and keeps only a hash', async () => {
    const res = await makeKey(SCOPES, 'Everything');
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('private, no-store');
    key = keyIn(await res.text());
    expect(key).not.toBe('');
    const again = await (await owner.get(page)).text();
    expect(again).not.toContain(key);
    expect(again).toContain(`Ends in <code>${key.slice(-4)}</code>`);
    const [row] = await rows();
    expect(JSON.stringify(row)).not.toContain(key);
    expect(row!.scopes).toEqual([...SCOPES]);
    const [note] = await audits('api_key.made');
    expect(note).toMatchObject({ actorId: ownerId, target: `vendor:${own.vendorId}` });
    expect(JSON.stringify(note)).not.toMatch(/nvsk_/);
    expect(JSON.stringify(await apiKeysExport(db(), ownerId))).not.toMatch(/nvsk_|hash/i);
    // The form sent again, or a second key of the same name, makes nothing.
    const twice = await makeKey(SCOPES, 'everything');
    expect(twice.status).toBe(422);
    expect(await twice.text()).toContain('You have a key named everything.');
    expect(await rows()).toHaveLength(1);
  });

  it('stops at the most a business can have, even when two are made at once', async () => {
    const all = await Promise.all(Array.from({ length: API.keysPerBusiness + 1 }, (_, i) => makeKey(['listings:read'], `Spare ${i}`)));
    expect(all.filter((r) => r.status === 200)).toHaveLength(API.keysPerBusiness - 1);
    expect(await rows()).toHaveLength(API.keysPerBusiness);
    for (const k of await rows()) if (k.name.startsWith('Spare')) await owner.post(`${page}/keys/${k.id}/stop`, {});
    expect(await rows()).toHaveLength(1);
  });

  it('notes when it was last used', async () => {
    await good('get_listing', `/v1/listings/${own.id}`);
    expect((await rows())[0]!.usedAt).toEqual(env.clock.now);
  });
});

describe('replacing and stopping a key', () => {
  it('lets the old one work for 24 hours more', async () => {
    const first = keyIn(await (await makeKey(['listings:read'], 'Shop')).text());
    const id = (await rows()).find((k) => k.name === 'Shop')!.id;
    expect((await rival.post(`${page}/keys/${id}/replace`, {})).status).toBe(404);
    const res = await owner.post(`${page}/keys/${id}/replace`, {});
    const second = keyIn(await res.text());
    expect(second).not.toBe(first);
    const path = `/v1/listings/${own.id}`;
    for (const k of [first, second]) await good('get_listing', path, undefined, { key: k });
    env.clock.advance(API.overlapHours * HOUR - MIN);
    await good('get_listing', path, undefined, { key: first });
    env.clock.advance(2 * MIN);
    await refused('invalid_key', path, undefined, { key: first });
    await good('get_listing', path, undefined, { key: second });
    await runHousekeeping(env.deps);
    expect((await rows()).find((k) => k.id === id)!.prevKeyHash).toBeNull();
    expect(await audits('api_key.replaced')).toHaveLength(1);

    // The second step is a day old now, so it is asked for again; stopping never waits for it.
    expect((await owner.post(`${page}/keys/${id}/replace`, {})).headers.get('location')).toContain('/account/two-step/check?do=recent');
    expect((await makeKey(['reviews:read'])).headers.get('location')).toContain('/account/two-step/check?do=recent');
    expect((await analyst.post(`${page}/keys/${id}/stop`, {})).status).toBe(404);
    expect((await owner.post(`${page}/keys/${id}/stop`, {})).headers.get('location')).toBe(`${page}?done=stopped`);
    await refused('invalid_key', path, undefined, { key: second });
    expect(await audits('api_key.stopped')).toHaveLength(API.keysPerBusiness);
    await secondStep();
  });
});

describe('who gets in', () => {
  it('needs a key: being signed in gives nothing', async () => {
    const cookie = [...owner.cookies].map(([k, v]) => `${k}=${v}`).join('; ');
    expect(cookie).toMatch(/nv_s|session/i);
    expect((await owner.get(page)).status).toBe(200);
    const paths = [`/v1/listings/${own.id}`, `/v1/listings/${own.id}/reviews`, '/v1/leads', '/v1/reviews/R-04EZJAZR', `/v1/invites/${uuidv7()}`];
    for (const path of paths) {
      const res = await refused('missing_key', path, undefined, { key: null, headers: { cookie } });
      expect(res.headers.get('www-authenticate')).toBe('Bearer');
    }
    const body = { listing_id: own.id, first_name: 'Riya', email: 'cookie@buyers.example', consent: true };
    await refused('missing_key', '/v1/invites', body, { key: null, headers: { cookie, origin: ORIGIN, 'x-csrf-token': owner.cookies.get('nv_csrf')! } });
    expect(await db().select().from(reviewLinks).where(eq(reviewLinks.listingId, own.id))).toHaveLength(0);
  });

  it('works from another site’s server with no form token, and lets no web page read it', async () => {
    const res = await call(`/v1/listings/${own.id}`, undefined, { headers: { origin: 'https://shop.example' } });
    expect(res.status).toBe(200);
    expect(res.headers.get('access-control-allow-origin')).toBeNull();
  });

  it('holds each key to its scopes', async () => {
    const narrow = keyIn(await (await makeKey(['listings:read'], 'Narrow')).text());
    await good('get_listing', `/v1/listings/${own.id}`, undefined, { key: narrow });
    for (const [path, body] of [[`/v1/listings/${own.id}/reviews`], ['/v1/leads'], [`/v1/invites/${uuidv7()}`], ['/v1/invites', {}], ['/v1/conversions', {}]] as [string, unknown?][]) {
      const res = await refused('missing_scope', path, body, { key: narrow });
      expect(res.json.detail).toMatch(/^This needs the scope [a-z]+:[a-z]+\.$/);
    }
    await owner.post(`${page}/keys/${(await rows()).find((k) => k.name === 'Narrow')!.id}/stop`, {});
  });

  it('answers 404 for anything that isn’t the business’s', async () => {
    const [theirs] = await db().select().from(reviews).where(and(eq(reviews.listingId, other.id), eq(reviews.status, 'published'))).limit(1);
    for (const path of [`/v1/listings/${other.id}`, `/v1/listings/${uuidv7()}`, '/v1/listings/patang-crm', `/v1/listings/${other.id}/reviews`, `/v1/leads?listing_id=${other.id}`, `/v1/reviews/${theirs!.publicId}`, `/v1/invites/${uuidv7()}`, '/v1', '/v1/nothing', '/v1/listings', '/v2']) {
      if (path === '/v2') expect((await env.app.request(ORIGIN + path)).status).toBe(404);
      else await refused('not_found', path);
    }
    await refused('not_found', '/v1/invites', { listing_id: other.id, first_name: 'Riya', email: 'riya@buyers.example', consent: true });
    const res = await refused('method_not_allowed', '/v1/leads', {});
    expect(res.headers.get('allow')).toBe('GET, HEAD');
  });

  it('turns wrong keys away after 20 in a minute from one network, and never the right one', async () => {
    const ip = '198.51.100.20';
    const path = `/v1/listings/${own.id}`;
    for (let i = 0; i < API.badKeysPerMinute; i++) await refused('invalid_key', path, undefined, { key: i % 2 ? 'guess' : `nvsk_${'a'.repeat(43)}`, ip });
    const res = await refused('too_many_bad_keys', path, undefined, { key: 'guess', ip });
    expect(Number(res.headers.get('retry-after'))).toBeGreaterThan(API.slowdownSec - 60);
    await good('get_listing', path, undefined, { ip });
    await refused('invalid_key', path, undefined, { key: 'guess', ip: '192.0.2.77' });
    env.clock.advance((API.slowdownSec + 60) * 1000);
    await refused('invalid_key', path, undefined, { key: 'guess', ip });
  });

  it('allows 60 requests a minute per key, and says where you are', async () => {
    env.clock.now = new Date(Math.ceil(env.clock.now.getTime() / MIN) * MIN);
    const path = `/v1/listings/${own.id}`;
    const first = await call(path);
    expect([first.headers.get('ratelimit-limit'), first.headers.get('ratelimit-remaining')]).toEqual([String(API.perMinute), String(API.perMinute - 1)]);
    expect(Number(first.headers.get('ratelimit-reset'))).toBeGreaterThan(0);
    for (let i = 2; i <= API.perMinute; i++) expect((await call(path)).status).toBe(200);
    const res = await refused('rate_limited', path);
    expect(res.headers.get('ratelimit-remaining')).toBe('0');
    expect(Number(res.headers.get('retry-after'))).toBeLessThanOrEqual(60);
    env.clock.advance(MIN);
    await good('get_listing', path);
  });
});

describe('listings and reviews', () => {
  it('gives the listing with the rating its page shows', async () => {
    const l = await good('get_listing', `/v1/listings/${own.id}`);
    expect(l).toMatchObject({ id: own.id, name: 'Patang CRM', url: `${ORIGIN}/products/patang-crm` });
    const live = await db().select().from(reviews).where(and(eq(reviews.listingId, own.id), eq(reviews.status, 'published')));
    expect(l.overall.count).toBe(live.length);
  });

  it('gives every published review once, page by page, and no others', async () => {
    const live = await db().select().from(reviews).where(and(eq(reviews.listingId, own.id), eq(reviews.status, 'published')));
    const seen: string[] = [];
    let cursor = '';
    do {
      const res = await good('list_reviews', `/v1/listings/${own.id}/reviews?limit=4${cursor && `&cursor=${cursor}`}`);
      seen.push(...res.reviews.map((r: { id: string }) => r.id));
      cursor = res.next_cursor ?? '';
    } while (cursor);
    expect(seen).toHaveLength(live.length);
    expect(new Set(seen)).toEqual(new Set(live.map((r) => `R-${r.publicId.toUpperCase()}`)));
  });

  it('always sends the overall rating and the filter with a filtered list', async () => {
    const all = await good('list_reviews', `/v1/listings/${own.id}/reviews?limit=50`);
    for (const stars of [1, 5]) {
      const res = await good('list_reviews', `/v1/listings/${own.id}/reviews?stars=${stars}&limit=50`);
      expect(res.reviews).toEqual(all.reviews.filter((r: { stars: number }) => r.stars === stars));
      expect(res.overall).toEqual(all.overall);
      expect(res.filter.label).toBe(`Showing ${stars}-star reviews. Overall ${all.overall.average.toFixed(1)} of 5 from all ${all.overall.count} reviews on NaiView.`);
    }
    const day = all.reviews[2].published_at.slice(0, 10);
    const on = await good('list_reviews', `/v1/listings/${own.id}/reviews?from=${day}&to=${day}&limit=50`);
    expect(on.reviews).toEqual(all.reviews.filter((r: { published_at: string }) => r.published_at.startsWith(day)));
    expect(on.reviews.length).toBeGreaterThan(0);
    expect(on.overall).toEqual(all.overall);
  });

  it('refuses a filter it doesn’t know or can’t read, all at once', async () => {
    const res = await refused('invalid_fields', `/v1/listings/${own.id}/reviews?stars=6&from=2026-02-30&limit=51&star=5`);
    expect(res.json.errors.map((e: { field: string }) => e.field).sort()).toEqual(['from', 'limit', 'star', 'stars']);
    await refused('invalid_fields', `/v1/listings/${own.id}/reviews?stars=1&stars=5`);
    await refused('invalid_fields', `/v1/listings/${own.id}/reviews?cursor=abc`);
    await refused('invalid_fields', `/v1/listings/${own.id}/reviews?from=2026-12-02&to=2026-12-01`);
  });

  it('gives one review by its id, and 404 once it isn’t live', async () => {
    const [r] = await db().select().from(reviews).where(and(eq(reviews.listingId, own.id), eq(reviews.status, 'published'))).orderBy(desc(reviews.id)).limit(1);
    const path = `/v1/reviews/R-${r!.publicId.toUpperCase()}`;
    const res = await good('get_review', path);
    expect(res.review).toMatchObject({ stars: r!.rating, title: r!.title, listing_id: own.id });
    expect(res.overall.count).toBeGreaterThan(0);
    // Nothing that leads to the person: not the account, not the invite.
    expect(JSON.stringify(res)).not.toContain(r!.authorId ?? 'no-author');
    await db().update(reviews).set({ status: 'removed' }).where(eq(reviews.id, r!.id));
    await refused('not_found', path);
    expect(JSON.stringify((await call(`/v1/listings/${own.id}/reviews?limit=50`)).json)).not.toContain(r!.publicId.toUpperCase());
    await db().update(reviews).set({ status: 'published' }).where(eq(reviews.id, r!.id));
  });

  it('leaves out a review where a government order hides it, as the page does', async () => {
    const [r] = await db().select().from(reviews).where(and(eq(reviews.listingId, own.id), eq(reviews.status, 'published'))).limit(1);
    await db().update(reviews).set({ withheldIn: 'IN' }).where(eq(reviews.id, r!.id));
    const path = `/v1/reviews/${r!.publicId}`;
    expect((await good('get_review', path)).review.hidden_in).toBe('IN');
    await refused('not_found', path, undefined, { headers: { 'x-test-country': 'IN' } });
    await db().update(reviews).set({ withheldIn: null }).where(eq(reviews.id, r!.id));
  });
});

describe('leads', () => {
  let publicId = '';
  it('gives a buyer’s details while the business may see them', async () => {
    const buyer = new Browser(env);
    await buyer.signIn('meera@buyers.example', 'member', 'Meera Nair');
    const sent = await buyer.post('/products/patang-crm/demo', { kind: 'demo', company: 'Clay & Co', phone: '', message: 'Can it handle two shops?', size: '', language: '', consent: 'yes' });
    expect(sent.status, await sent.text()).toBe(303);
    const [row] = await db().select().from(leads).where(eq(leads.listingId, own.id));
    publicId = row!.publicId;
    const res = await good('list_leads', `/v1/leads?listing_id=${own.id}`);
    expect(res.leads).toHaveLength(1);
    expect(res.leads[0]).toMatchObject({ id: `L-${publicId.toUpperCase()}`, kind: 'demo', status: 'new', buyer: { name: 'Meera Nair', email: 'meera@buyers.example', company: 'Clay & Co', phone: null } });
    expect((await good('list_leads', '/v1/leads?status=won')).leads).toEqual([]);
    await refused('invalid_fields', '/v1/leads?status=lovely');
  });

  it('gives none of them once the buyer takes the request back', async () => {
    const buyer = new Browser(env);
    await buyer.signIn('meera@buyers.example');
    const back = await buyer.post(`/account/requests/${publicId}/withdraw`, {});
    expect(back.status).toBe(303);
    const res = await good('list_leads', '/v1/leads');
    expect(res.leads[0]).toMatchObject({ status: 'withdrawn', buyer: null });
    expect(JSON.stringify(res)).not.toMatch(/Meera|buyers\.example/);
  });
});

describe('review invites', () => {
  const invite = (email: string, more = {}) => ({ listing_id: own.id, first_name: 'Asha', email, consent: true, ...more });

  it('sends the invites page’s own email, once', async () => {
    const res = await good('send_invite', '/v1/invites', invite('asha@buyers.example'));
    expect(res).toMatchObject({ listing_id: own.id, status: 'sent' });
    const mail = env.mailer.sent.filter((m) => m.to === 'asha@buyers.example');
    expect(mail).toHaveLength(1);
    expect(mail[0]!.text).toContain('Patang CRM');
    const [row] = await db().select().from(reviewLinks).where(eq(reviewLinks.id, res.id));
    expect(row!.listingId).toBe(own.id);
    expect(JSON.stringify(row)).not.toContain('asha@buyers.example');
    expect((await db().select().from(auditLog).orderBy(desc(auditLog.seq)).limit(5)).some((a) => JSON.stringify(a.detail).includes('apiKeyId'))).toBe(true);
    expect(JSON.stringify(await db().select().from(apiRequests))).not.toMatch(/asha@|Asha/);

    await refused('invite_already_open', '/v1/invites', invite('asha@buyers.example'));
    expect((await good('get_invite', `/v1/invites/${res.id}`)).status).toBe('sent');
  });

  it('asks for consent and a real customer, naming every field', async () => {
    const res = await refused('invalid_fields', '/v1/invites', { listing_id: own.id, first_name: 'Asha', email: 'x', consent: false, note: 'hi' });
    expect(res.json.errors.map((e: { field: string }) => e.field)).toEqual(expect.arrayContaining(['consent', 'note']));
    for (const email of ['not-an-email', 'someone@patangcrm.example', 'someone@naiview.com']) await refused('invalid_fields', '/v1/invites', invite(email));
    await refused('invalid_fields', '/v1/invites', invite('days@buyers.example', { days: INVITE.daysMax + 1 }));
    // A score with the request would be asking only the happy ones.
    await refused('invalid_fields', '/v1/invites', invite('happy@buyers.example', { rating: 5 }));
  });

  it('asks one person about one product once in 90 days, however they were asked', async () => {
    const [row] = await db().select().from(reviewLinks).where(eq(reviewLinks.listingId, own.id));
    await db().update(reviewLinks).set({ status: 'cancelled' }).where(eq(reviewLinks.id, row!.id));
    await refused('asked_recently', '/v1/invites', invite('asha@buyers.example'));
    const emailHash = await env.deps.keys.hash('email', 'order@buyers.example');
    await db().insert(asked).values({ listingId: own.id, emailHash, at: env.clock.now });
    await refused('asked_recently', '/v1/invites', invite('order@buyers.example'));
  });

  it('never writes to someone who stopped invites', async () => {
    await db().insert(inviteStops).values({ emailHash: await env.deps.keys.hash('email', 'stopped@buyers.example'), at: env.clock.now });
    await refused('opted_out', '/v1/invites', invite('stopped@buyers.example'));
    expect(env.mailer.sent.filter((m) => m.to === 'stopped@buyers.example')).toEqual([]);
  });

  it('tells how far an invite got, never whether it became a review', async () => {
    const { id } = await good('send_invite', '/v1/invites', invite('status@buyers.example'));
    await db().update(reviewLinks).set({ openedAt: env.clock.now }).where(eq(reviewLinks.id, id));
    expect((await good('get_invite', `/v1/invites/${id}`)).status).toBe('opened');
    const ends = [];
    for (const status of ['used', 'cancelled'] as const) {
      await db().update(reviewLinks).set({ status, ...(status === 'used' ? { usedAt: env.clock.now } : {}) }).where(eq(reviewLinks.id, id));
      ends.push(await good('get_invite', `/v1/invites/${id}`));
    }
    expect(ends[0].status).toBe('closed');
    expect(ends[1]).toEqual(ends[0]);
  });
});

describe('sending a request twice', () => {
  const body = (email: string) => ({ listing_id: own.id, first_name: 'Dev', email, consent: true });

  it('needs an Idempotency-Key and JSON', async () => {
    await refused('idempotency_key_required', '/v1/invites', body('dev1@buyers.example'), { idem: null });
    await refused('idempotency_key_required', '/v1/invites', body('dev1@buyers.example'), { idem: 'short' });
    await refused('invalid_json', '/v1/invites', '{"a":');
    await refused('invalid_json', '/v1/invites', '[1]');
    await refused('unsupported_media_type', '/v1/invites', 'a=1', { headers: { 'content-type': 'application/x-www-form-urlencoded' } });
    await refused('body_too_large', '/v1/invites', JSON.stringify({ x: 'a'.repeat(API.bodyBytes) }));
  });

  it('gives the first answer again for 24 hours, and does nothing twice', async () => {
    const idem = uuidv7();
    const first = await call('/v1/invites', body('dev@buyers.example'), { idem });
    expect(first.status).toBe(201);
    expect(first.headers.get('idempotent-replayed')).toBeNull();
    const second = await call('/v1/invites', body('dev@buyers.example'), { idem });
    expect([second.status, second.json, second.headers.get('idempotent-replayed')]).toEqual([201, first.json, 'true']);
    expect(env.mailer.sent.filter((m) => m.to === 'dev@buyers.example')).toHaveLength(1);
    await refused('idempotency_key_reused', '/v1/invites', body('dev2@buyers.example'), { idem });
    await refused('idempotency_key_reused', '/v1/conversions', body('dev@buyers.example'), { idem });
    env.clock.advance(API.replayHours * HOUR + MIN);
    await refused('invite_already_open', '/v1/invites', body('dev@buyers.example'), { idem });
    await runHousekeeping(env.deps);
    expect(await db().select().from(apiRequests)).toEqual([]);
  });

  it('runs once when both arrive together', async () => {
    const idem = uuidv7();
    const both = await Promise.all([1, 2].map(() => call('/v1/invites', body('twins@buyers.example'), { idem })));
    expect(both.map((r) => r.status).sort()).not.toEqual([409, 409]);
    expect(both.some((r) => r.status === 201)).toBe(true);
    expect(env.mailer.sent.filter((m) => m.to === 'twins@buyers.example')).toHaveLength(1);
  });

  it('lets a refused request be fixed and sent with the same key', async () => {
    const idem = uuidv7();
    await refused('invalid_fields', '/v1/invites', { ...body('fixed@buyers.example'), first_name: '123' }, { idem });
    expect((await call('/v1/invites', body('fixed@buyers.example'), { idem })).status).toBe(201);
  });

  it('finishes one that was cut off, under its first id', async () => {
    const idem = uuidv7();
    const first = await call('/v1/invites', body('cut@buyers.example'), { idem });
    // As if the server stopped after sending and before keeping the answer.
    await db().update(apiRequests).set({ status: null, answer: null }).where(eq(apiRequests.id, first.json.id));
    const busy = await refused('request_in_progress', '/v1/invites', body('cut@buyers.example'), { idem });
    expect(busy.headers.get('retry-after')).toBe('5');
    env.clock.advance((API.stuckSec + 1) * 1000);
    const again = await call('/v1/invites', body('cut@buyers.example'), { idem });
    expect([again.status, again.json.id]).toEqual([201, first.json.id]);
    expect(env.mailer.sent.filter((m) => m.to === 'cut@buyers.example')).toHaveLength(1);
  });
});

describe('conversions', () => {
  const report = (click_id: string, more = {}) => ({ click_id, event: 'paid', value_usd: 200, occurred_at: env.clock.now.toISOString(), ...more });

  it('counts a click and an event once', async () => {
    const id = await click();
    const first = await good('post_conversion', '/v1/conversions', report(id));
    expect(first).toMatchObject({ listing_id: own.id, event: 'paid', counted: true });
    const again = await good('post_conversion', '/v1/conversions', report(id, { value_usd: 900 }));
    expect(again).toEqual({ ...first, counted: false });
    await good('post_conversion', '/v1/conversions', report(id, { event: 'trial_started', value_usd: undefined }));
    const kept = await db().select().from(conversions).where(eq(conversions.clickId, id));
    expect(kept.map((r) => [r.event, r.valueCents]).sort()).toEqual([['paid', 20_000], ['trial_started', null]]);
    expect((await audits('conversion.reported')).length).toBe(2);
  });

  it('refuses anything about a person and never repeats it', async () => {
    const id = await click();
    const before = (await db().select().from(conversions)).length;
    for (const more of [{ email: 'meera@buyers.example' }, { customer_name: 'Meera' }, { phone: '+91 98765 43210' }, { note: 'meera@buyers.example' }, { meta: { who: { mail: 'meera@buyers.example' } } }, { click_id: 'meera@buyers.example' }, { note: 'call 98765 43210' }]) {
      const res = await refused('personal_data_not_allowed', '/v1/conversions', report(id, more));
      expect(JSON.stringify(res.json)).not.toMatch(/meera|98765/i);
    }
    expect(await db().select().from(conversions)).toHaveLength(before);
    await good('post_conversion', '/v1/conversions', report(id));
  });

  it('takes a click for 30 days, and only one of the business’s own', async () => {
    const at = env.clock.now;
    const old = new Date(at.getTime() - CONVERSION.clickDays * DAY);
    await good('post_conversion', '/v1/conversions', report(await click(own.id, new Date(old.getTime() + MIN))));
    await refused('click_expired', '/v1/conversions', report(await click(own.id, new Date(old.getTime() - MIN))));
    await refused('not_found', '/v1/conversions', report(await click(other.id)));
    await refused('not_found', '/v1/conversions', report('c_ZZZZZZZZ'));
  });

  it('refuses a time before the click or in the future, and a value that isn’t dollars and cents', async () => {
    const id = await click();
    const time = (ms: number) => ({ occurred_at: new Date(env.clock.now.getTime() + ms).toISOString() });
    for (const more of [time(-HOUR), time(HOUR), { occurred_at: '2026-12-21' }, { value_usd: -1 }, { value_usd: 1.005 }, { value_usd: '200' }, { event: 'refund' }]) await refused('invalid_fields', '/v1/conversions', report(id, more));
  });

  it('shows the counts on the Visits report', async () => {
    const html = await (await owner.get('/business/listings/patang-crm/visits')).text();
    const led = /id="led"[\s\S]*?<\/section>|id="led"[\s\S]*$/.exec(html)![0].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
    expect(led).toMatch(/Trials started 1 /);
    expect(led).toMatch(/Paid 3 /);
    expect(led).toContain('Worth $600');
    expect(await (await owner.get('/business/listings/patang-crm/visits.csv')).text()).toMatch(/Paid,3/);
  });

  it('takes them as a CSV file, from people who can edit the listing', async () => {
    const URL_ = '/business/listings/patang-crm/visits/conversions';
    const file = (text: string, name = 'conversions.csv') => new File([text], name, { type: 'text/csv' });
    const send = (text: string, b = owner, name?: string) => b.postForm(URL_, {}, file(text, name), 'file');
    const [a, b2, late] = [await click(), await click(), await click(own.id, new Date(env.clock.now.getTime() - 31 * DAY))];
    const day = env.clock.now.toISOString().slice(0, 10);
    const csv = `click_id,event,occurred_at,value_usd\n${a},demo_booked,${day},\n${b2},paid,${env.clock.now.toISOString()},49.50\n${late},paid,${day},10\nnope,paid,${day},10\n`;
    const html = await (await send(csv)).text();
    expect(html).toContain('2 conversions added.');
    expect(html).toContain('2 rows not added.');
    expect(html).toContain('Row 5:');
    const twice = await (await send(csv)).text();
    expect(twice).toContain('0 conversions added. 2 already counted.');
    expect(await audits('conversion.uploaded')).toHaveLength(1);

    const count = (await db().select().from(conversions)).length;
    const person = await send(`click_id,event,occurred_at,email\n${a},paid,${day},meera@buyers.example\n`);
    expect(person.status).toBe(422);
    expect(await person.text()).toContain('Leave out names, emails and phone numbers. The click ID is all we need.');
    expect((await send('a,b\n1,2\n')).status).toBe(422);
    expect((await send(csv, owner, 'conversions.xlsx')).status).toBe(422);
    expect((await owner.postForm(URL_, {})).status).toBe(422);
    for (const b of [analyst, rival]) expect((await send(csv, b)).status).toBe(404);
    expect(await db().select().from(conversions)).toHaveLength(count);
    expect(await (await analyst.get('/business/listings/patang-crm/visits')).text()).not.toContain('Upload file');
    expect((await owner.get(URL_)).headers.get('location')).toBe('/business/listings/patang-crm/visits');
  });

  it('deletes them a year after they were reported', async () => {
    const [row] = await db().select().from(conversions).limit(1);
    await db().update(conversions).set({ reportedAt: new Date(env.clock.now.getTime() - (CONVERSION.keepDays + 1) * DAY) }).where(eq(conversions.id, row!.id));
    const before = (await db().select().from(conversions)).length;
    await runHousekeeping(env.deps);
    expect(await db().select().from(conversions)).toHaveLength(before - 1);
  });
});

describe('what ends a key', () => {
  const path = () => `/v1/listings/${own.id}`;
  const works = () => good('get_listing', path());

  it('a closed or paused review collection stops invites and nothing else', async () => {
    const at = env.clock.now;
    const id = uuidv7();
    await db().insert(sanctions).values({ id, caseId: 'S-TEST', vendorId: own.vendorId!, listingId: own.id, step: 'closed', finding: 'reviews were bought', status: 'active', until: new Date(at.getTime() + 30 * DAY), openedBy: uuidv7(), openedAt: at, approvedBy: uuidv7(), approvedAt: at });
    const res = await refused('collection_closed', '/v1/invites', { listing_id: own.id, first_name: 'Asha', email: 'closed@buyers.example', consent: true });
    expect(res.json.detail).toMatch(/until|20\d\d/);
    await works();
    await good('list_leads', '/v1/leads');
    await db().delete(sanctions).where(eq(sanctions.id, id));
  });

  it('a suspended listing answers 404', async () => {
    await db().update(listings).set({ state: 'suspended' }).where(eq(listings.id, own.id));
    await refused('not_found', path());
    await db().update(listings).set({ state: 'claimed' }).where(eq(listings.id, own.id));
    await works();
  });

  it('the last owner’s account being locked, banned or erased stops it at once', async () => {
    for (const state of ['suspended', 'banned'] as const) {
      await db().update(users).set({ state }).where(eq(users.id, ownerId));
      await refused('invalid_key', path());
    }
    await db().update(users).set({ state: 'active' }).where(eq(users.id, ownerId));
    await works();
    // Erasing an account takes it off every team before the account goes.
    const mine = and(eq(vendorMembers.vendorId, own.vendorId!), eq(vendorMembers.userId, ownerId));
    const [member] = await db().select().from(vendorMembers).where(mine);
    await db().delete(vendorMembers).where(mine);
    await refused('invalid_key', path());
    await db().insert(vendorMembers).values(member!);
    await works();
  });

  it('losing the listing stops it, and housekeeping deletes it', async () => {
    const mine = await db().select({ id: listings.id }).from(listings).where(eq(listings.vendorId, own.vendorId!));
    const ids = mine.map((l) => l.id);
    const row = (await rows())[0]!;
    await db().update(listings).set({ vendorId: null }).where(inArray(listings.id, ids));
    await refused('invalid_key', path());
    await runHousekeeping(env.deps);
    expect(await rows()).toEqual([]);
    expect(await audits('api_key.removed_with_team')).toHaveLength(1);
    await db().update(listings).set({ vendorId: own.vendorId }).where(inArray(listings.id, ids));
    await refused('invalid_key', path());
    await db().insert(apiKeys).values(row);
    await works();
  });

  it('an ownership decision that brings a new team stops the old team’s, not one made after', async () => {
    const at = env.clock.now;
    const row = (await rows())[0]!;
    await db().insert(ownershipDisputes).values({ id: uuidv7(), ref: 'CL-TEST01', vendorId: own.vendorId!, listingId: own.id, claimantId: uuidv7(), reason: 'x'.repeat(40), status: 'moved', createdAt: at, docsDueAt: at, endedAt: at, decidedBy: uuidv7(), note: 'moved' });
    await refused('invalid_key', path());
    expect(await (await owner.get(page)).text()).not.toContain(`k-${row.id}`);
    expect((await owner.post(`${page}/keys/${row.id}/replace`, {})).status).not.toBe(200);
    await db().update(apiKeys).set({ createdAt: new Date(at.getTime() + 1000) }).where(eq(apiKeys.id, row.id));
    await works();
    await db().update(apiKeys).set({ createdAt: row.createdAt }).where(eq(apiKeys.id, row.id));
    await runHousekeeping(env.deps);
    expect(await rows()).toEqual([]);
  });
});

describe('a crash', () => {
  it('is a problem with an id to quote, is logged, and says nothing about the inside', async () => {
    env.clock.advance(DAY / 2 + HOUR);
    await secondStep();
    await db().delete(ownershipDisputes);
    key = keyIn(await (await makeKey(SCOPES)).text());
    const real = env.deps.db;
    const broken = new Proxy(real, { get: (t, p, r) => (p === 'insert' ? () => { throw new Error('secret table name'); } : Reflect.get(t, p, r)) });
    env.deps.db = broken;
    const before = env.logs.length;
    const res = await call('/v1/invites', { listing_id: own.id, first_name: 'Asha', email: 'crash@buyers.example', consent: true });
    env.deps.db = real;
    expect([res.status, res.json.code]).toEqual([500, 'server_error']);
    expect(JSON.stringify(res.json)).not.toContain('secret table');
    expect(env.logs.slice(before).some((l) => l.level === 'error' && l.fields?.requestId === res.json.request_id)).toBe(true);
  });
});

describe('the OpenAPI file', () => {
  const sha = (s: string) => createHash('sha256').update(s).digest('hex');

  it('is the one the routes’ definitions make (run npm run api:spec)', async () => {
    const file = readFileSync('docs/openapi.json', 'utf8');
    expect(sha(file)).toBe(sha(`${JSON.stringify(openApi('https://naiview.com'), null, 2)}\n`));
    const served = await new Browser(env).get('/developers/openapi.json');
    expect(served.headers.get('content-type')).toContain('application/json');
    expect(await served.json()).toEqual(openApi(ORIGIN));
  });

  it('lists the addresses that answer, with every error each can give', async () => {
    const doc = JSON.parse(readFileSync('docs/openapi.json', 'utf8')) as { openapi: string; paths: Record<string, Record<string, { operationId: string; responses: Record<string, unknown> }>> };
    expect(doc.openapi).toBe('3.1.0');
    const routed = apiRoutes({ failed: async () => {} }).routes.filter((r) => r.path.startsWith('/v1/') && r.method !== 'ALL').map((r) => `${r.method} ${r.path.replace(/:(\w+)/g, '{$1}')}`);
    const written = Object.entries(doc.paths).flatMap(([p, ops]) => Object.keys(ops).map((m) => `${m.toUpperCase()} ${p}`));
    expect(new Set(routed)).toEqual(new Set(written));
    for (const [name, e] of Object.entries(ENDPOINTS) as [string, Endpoint][]) {
      const op = doc.paths[e.path]![e.method]!;
      expect(op.operationId).toBe(name);
      expect(new Set(Object.keys(op.responses))).toEqual(new Set([String(e.status), ...problemsOf(e).map((p) => String(PROBLEMS[p].status))]));
    }
  });

  it('has examples that pass the same checks', () => {
    for (const e of Object.values(ENDPOINTS) as Endpoint[]) {
      expect(e.answer.parse(e.example.answer)).toEqual(e.example.answer);
      if (e.body) expect(e.body.safeParse(e.example.body).success, e.title).toBe(true);
      e.query.parse(Object.fromEntries(new URLSearchParams(e.example.path.split('?')[1] ?? '')));
    }
  });
});

describe('the developer page', () => {
  const text = (html: string) => html.replace(/<[^>]+>/g, '').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
  const codes = (html: string) => [...html.matchAll(/<pre><code>([\s\S]*?)<\/code><\/pre>/g)].map((m) => text(m[1]!));
  let html = '';

  it('is public, in the sitemap, and names every endpoint, scope and error', async () => {
    const res = await new Browser(env).get('/developers');
    expect(res.headers.get('cache-control')).toMatch(/public/);
    html = await res.text();
    expect(metaOf(html)).toMatchObject({ canonical: `${ORIGIN}/developers`, robots: 'index, follow' });
    for (const code of [...SCOPES, ...Object.keys(PROBLEMS)]) expect(html).toContain(`<code>${code}</code>`);
    for (const e of Object.values(ENDPOINTS)) expect(html).toContain(`${e.method.toUpperCase()} ${e.path}`);
    for (const [, id] of html.matchAll(/href="#([^"]+)"/g)) expect(html, id).toContain(`id="${id}"`);
    expect(new Set([...html.matchAll(/ id="([^"]+)"/g)].map((m) => m[1])).size).toBe([...html.matchAll(/ id="([^"]+)"/g)].length);
    expect(html).not.toMatch(/sandbox|\bsdk\b|oauth|publishable/i);
    expect(await (await new Browser(env).get('/sitemap.xml')).text()).toBeTruthy();
  });

  it('has calls that reach a route when run as written', async () => {
    const calls = codes(html).filter((t) => t.startsWith('curl'));
    expect(calls).toHaveLength(Object.keys(ENDPOINTS).length);
    const example = Object.values(ENDPOINTS)[0]!.example.path.split('/').at(-1)!;
    for (const t of calls) {
      // The shell itself reads the command: quoting mistakes would show here.
      const run = spawnSync('bash', ['-c', `uuidgen() { echo 7f8e2c1a-0000-4000-8000-000000000001; }; curl() { printf '%s\\0' "$@"; }; ${t}`], { env: { PATH: process.env.PATH ?? '', NAIVIEW_KEY: key }, encoding: 'utf8' });
      expect(run.status, run.stderr).toBe(0);
      const args = run.stdout.split('\0').slice(0, -1);
      const url = args.find((a) => a.startsWith(ORIGIN))!.replace(example, own.id);
      const headers = Object.fromEntries(args.flatMap((a, i) => (a === '-H' ? [args[i + 1]!.split(': ') as [string, string]] : [])));
      const data = args.includes('-d') ? args[args.indexOf('-d') + 1]!.replace(example, own.id) : undefined;
      if (data) expect(headers['Idempotency-Key']).toMatch(IDEMPOTENCY_KEY);
      const res = await env.app.request(url, { method: data ? 'POST' : 'GET', headers: { ...headers, ...(data ? { 'Idempotency-Key': uuidv7() } : {}) }, body: data });
      const body = (await res.json()) as { code?: string };
      // The made-up ids aren't in the test data, but everything before that must be right.
      expect([undefined, 'not_found'], `${url} ${JSON.stringify(body)}`).toContain(body.code);
    }
  });

  it('has a signature check that knows a real call from a forged one', async () => {
    const js = codes(html).find((t) => t.includes('createHmac'))!.split('createServer(async')[0]!;
    const body = JSON.stringify({ id: '1', type: 'review.published' });
    const now = new Date();
    const cases: [string, string][] = [
      [await signHook(['new', 'old'], now, body), body],
      [await signHook(['other'], now, body), body],
      [await signHook(['old'], now, body), `${body} `],
      [await signHook(['old'], new Date(now.getTime() - 10 * MIN), body), body],
      ['', body],
    ];
    const run = spawnSync('node', ['--input-type=module', '-e', `${js}\nconsole.log(JSON.stringify(${JSON.stringify(cases)}.map(([h, b]) => isFromNaiView(h, b, 'old'))))`], { encoding: 'utf8' });
    expect(run.stdout.trim(), run.stderr).toBe('[true,false,false,false,false]');
    expect(env.hooks).toBeInstanceOf(MemoryHooks);
  });
});
