/**
 * Automations: who may set them up, what sets them off, the three actions, retries and limits, the webhook and its
 * secret, orders from a business's own system, and what is deleted when.
 */
import { createHmac } from 'node:crypto';
import { and, desc, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createEventBus, runHousekeeping, runScheduled, CRONS } from '../../src/app';
import { runAutomations } from '../../src/modules/automations';
import { AUTO } from '../../src/modules/automations/domain';
import { limitsFor } from '../../src/modules/billing/domain';

import { automationsExport, forgetFromAutomations } from '../../src/modules/automations/service';
import { asked, automations, hooks, orderKeys, orders, runs, steps } from '../../src/modules/automations/tables';
import { listings } from '../../src/modules/catalog/tables';
import { ARTICLES } from '../../src/modules/help/domain';
import { users } from '../../src/modules/identity/tables';
import { fromBase32, hotp, stepAt } from '../../src/modules/identity/two-step-domain';
import { inviteStops, reviewLinks } from '../../src/modules/invites/tables';
import { reviews, vendorReplies } from '../../src/modules/reviews/tables';
import { vendorMembers } from '../../src/modules/vendors/tables';
import { auditLog } from '../../src/platform/db/tables';
import { emit } from '../../src/platform/store';
import { MemoryHooks } from '../../src/platform/webhooks';
import { Browser, failFirst, makeEnv, type TestEnv } from '../helpers';

/** Every business's limits while plans can't be bought. */
const FREE = limitsFor('free', null, new Date());

const PAGE = '/business/listings/patang-crm/automations';
const OWNER = 'riya@patangcrm.example';
const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const HOOK = 'https://hooks.patangcrm.example/naiview?key=abc';

let env: TestEnv;
let owner: Browser;
let analyst: Browser;
let rival: Browser;
let ownerId: string;
let listing: typeof listings.$inferSelect;
let reviewId: string;
let orderKey = '';
let secret = '';
let app: Uint8Array<ArrayBuffer>;

const code = () => hotp(app, stepAt(env.clock.now.getTime()));

const userId = async (email: string) => (await env.deps.db.select({ id: users.id }).from(users).where(eq(users.emailHash, await env.deps.keys.hash('email', email))))[0]!.id;
const tick = async () => {
  const n = await runAutomations(env.deps);
  await createEventBus().drainAll(env.deps);
  return n;
};
const publish = async (id = reviewId) => {
  await emit(env.deps.db, 'review.published', { reviewId: id, listingId: listing.id }, env.clock.now);
  await createEventBus().drainAll(env.deps);
};
const lastRun = async (name: string) => (await env.deps.db.select().from(runs).where(eq(runs.name, name)).orderBy(desc(runs.id)).limit(1))[0]!;
const stepsOf = (runId: string) => env.deps.db.select().from(steps).where(eq(steps.runId, runId)).orderBy(steps.n);
const byName = async (name: string) => (await env.deps.db.select().from(automations).where(eq(automations.name, name)))[0]!;
const audits = (action: string) => env.deps.db.select().from(auditLog).where(eq(auditLog.action, action));

type Pairs = [string, string][];
const make = (when: string, name: string, rest: Pairs) => owner.post(`${PAGE}/new`, [['when', when], ['name', name], ...rest]);
const CONFIRMED: Pairs = [['everyone', 'yes'], ['permission', 'yes'], ['no_reward', 'yes']];
const remove = async (name: string) => owner.post(`${PAGE}/${(await byName(name)).id}/delete`, {});

let orderN = 0;
const order = (o: Record<string, unknown> = {}, email = `customer${++orderN}@buyers.example`) => ({ event: 'order.delivered', order_id: `A-${++orderN}`, consent: true, customer: { first_name: 'Meera', email }, ...o });
const send = (body: unknown, key = orderKey, ip = '198.51.7.9') =>
  env.app.request('http://localhost/hooks/orders', { method: 'POST', body: typeof body === 'string' ? body : JSON.stringify(body), headers: { 'content-type': 'application/json', 'cf-connecting-ip': ip, ...(key ? { authorization: `Bearer ${key}` } : {}) } });

beforeAll(async () => {
  env = await makeEnv();
  owner = new Browser(env);
  await owner.signIn(OWNER, 'business', 'Riya Kapoor');
  owner.cookies.set('nv_tz', 'Asia/Kolkata');
  rival = new Browser(env);
  await rival.signIn('arvind@meghdoot.example', 'business');
  analyst = new Browser(env);
  await analyst.signIn('kiran@patangcrm.example', 'business', 'Kiran Rao');
  [listing] = (await env.deps.db.select().from(listings).where(eq(listings.slug, 'patang-crm'))) as [typeof listing];
  await env.deps.db.insert(vendorMembers).values({ vendorId: listing.vendorId!, userId: await userId('kiran@patangcrm.example'), role: 'analyst', status: 'active' });
  ownerId = await userId(OWNER);
  const [r] = await env.deps.db.select().from(reviews).where(and(eq(reviews.listingId, listing.id), eq(reviews.status, 'published'))).limit(1);
  reviewId = r!.id;
});
afterAll(() => env.close());

describe('who sees and changes them', () => {
  it('shows the team the pages, and lets only owners and admins change anything', async () => {
    const res = await owner.get(PAGE);
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('private, no-store');
    expect(await res.text()).toContain('No automations yet');
    expect(await (await analyst.get(PAGE)).text()).toContain('Your role can see automations but not change them');
    expect((await analyst.get(`${PAGE}/log`)).status).toBe(200);
    for (const path of ['/recipes', '/new?when=review', '/webhooks']) expect((await analyst.get(PAGE + path)).status).toBe(404);
    expect((await analyst.post(`${PAGE}/new`, { when: 'review' })).status).toBe(404);
    for (const p of ['/webhooks', '/webhooks/secret', '/webhooks/test', '/webhooks/key', '/webhooks/key/stop', '/webhooks/remove']) expect((await analyst.post(PAGE + p, { url: HOOK })).status).toBe(404);
  });

  it('is a 404 for another company, and a sign-in for a stranger', async () => {
    for (const path of ['', '/recipes', '/log', '/webhooks', '/new?when=review']) expect((await rival.get(PAGE + path)).status).toBe(404);
    expect((await rival.post(`${PAGE}/new`, { when: 'review' })).status).toBe(404);
    expect((await new Browser(env).get(PAGE)).headers.get('location')).toMatch(/^\/signin/);
  });

  it('refuses a form without its token', async () => {
    expect((await owner.post(`${PAGE}/new`, { when: 'review' }, { csrf: null })).status).toBe(403);
  });
});

describe('the form', () => {
  it('fills in every recipe', async () => {
    const page = await (await owner.get(`${PAGE}/recipes`)).text();
    for (const key of ['ask', 'low', 'reply', 'decided', 'earned', 'request', 'weekly']) {
      expect(page).toContain(`recipe=${key}`);
      expect((await owner.get(`${PAGE}/new?recipe=${key}`)).status).toBe(200);
    }
    expect((await owner.get(`${PAGE}/new?when=mood`)).headers.get('location')).toBe(`${PAGE}/recipes`);
  });

  it('won’t let stars reach anyone but the team', async () => {
    for (const action of ['webhook', 'invite']) {
      const res = await make('review', 'Happy ones', [['stars', '5'], ['actions', action], ['to', ownerId], ...CONFIRMED]);
      expect(res.status).toBe(422);
      expect(await res.text()).toContain('can only email your team');
    }
    expect(await env.deps.db.select().from(automations)).toEqual([]);
  });

  it('has the same rules in the database', async () => {
    const row = { listingId: listing.id, vendorId: listing.vendorId!, name: 'x', checks: {}, waitHours: 0, enabled: true, zone: 'UTC', createdAt: env.clock.now, updatedAt: env.clock.now };
    const id = '0193e4a0-0000-7000-8000-000000000001';
    await expect(env.deps.db.insert(automations).values({ ...row, id, trigger: 'review', setting: {}, actions: [{ kind: 'invite' }] })).rejects.toThrow();
    await expect(env.deps.db.insert(automations).values({ ...row, id, trigger: 'review', setting: { stars: [5] }, actions: [{ kind: 'webhook' }] })).rejects.toThrow();
  });
});

describe('telling the team', () => {
  it('emails the chosen people once when a review with those stars goes live', async () => {
    const [r] = await env.deps.db.select().from(reviews).where(eq(reviews.id, reviewId));
    const stars = [r!.rating, r!.rating === 1 ? 2 : r!.rating - 1];
    expect((await make('review', 'Low ratings', [...stars.map((s): [string, string] => ['stars', String(s)]), ['actions', 'email'], ['to', ownerId]])).headers.get('location')).toBe(`${PAGE}?done=created`);
    const other = [1, 2, 3, 4, 5].find((s) => !stars.includes(s))!;
    await make('review', 'Other ratings', [['stars', String(other)], ['actions', 'email'], ['to', ownerId]]);
    await publish();
    await publish();
    await tick();
    const mails = env.mailer.sent.filter((m) => m.kind === 'G27');
    expect(mails).toHaveLength(1);
    expect(mails[0]!.to).toBe(OWNER);
    expect(mails[0]!.text).toContain(`${r!.rating} of 5`);
    const run = await lastRun('Low ratings');
    expect(run.state).toBe('done');
    const html = await (await owner.get(`${PAGE}/log/${run.id}`)).text();
    expect(html).toContain('Emailed 1 person.');
    expect((await rival.get(`/business/listings/meghdoot-crm/automations/log/${run.id}`)).status).toBe(404);
    expect(await env.deps.db.select().from(runs).where(eq(runs.name, 'Other ratings'))).toEqual([]);
    await remove('Low ratings');
    await remove('Other ratings');
  });

  it('tries a failed email again without repeating the ones that went', async () => {
    const second = await userId('kiran@patangcrm.example');
    await make('review', 'Everyone', [['actions', 'email'], ['to', ownerId], ['to', second]]);
    await publish();
    const before = env.mailer.sent.filter((m) => m.kind === 'G27').length;
    await runAutomations(failFirst(env.deps, 'G27'));
    let run = await lastRun('Everyone');
    expect(run.state).toBe('waiting');
    expect(env.mailer.sent.filter((m) => m.kind === 'G27')).toHaveLength(before + 1);
    env.clock.advance(6 * MIN);
    await tick();
    run = await lastRun('Everyone');
    expect(run.state).toBe('done');
    expect(env.mailer.sent.filter((m) => m.kind === 'G27').slice(before).map((m) => m.to).sort()).toEqual(['kiran@patangcrm.example', OWNER]);
    await remove('Everyone');
  });

  it('says a review waits, unless it has a reply by then', async () => {
    await make('waiting', 'No reply', [['days', '2'], ['actions', 'email'], ['to', ownerId]]);
    const live = await env.deps.db.select().from(reviews).where(and(eq(reviews.listingId, listing.id), eq(reviews.status, 'published')));
    const replied = new Set((await env.deps.db.select({ id: vendorReplies.reviewId }).from(vendorReplies)).map((x) => x.id));
    const [a, b] = live.filter((x) => !replied.has(x.id));
    // One becomes due after the automation was turned on, one was long overdue already.
    await env.deps.db.update(reviews).set({ publishedAt: new Date(env.clock.now.getTime() - 2 * DAY + HOUR) }).where(eq(reviews.id, a!.id));
    await env.deps.db.update(reviews).set({ publishedAt: new Date(env.clock.now.getTime() - 9 * DAY) }).where(eq(reviews.id, b!.id));
    await tick();
    expect(await env.deps.db.select().from(runs).where(eq(runs.name, 'No reply'))).toEqual([]);
    env.clock.advance(2 * HOUR);
    await tick();
    await tick();
    const rows = await env.deps.db.select().from(runs).where(eq(runs.name, 'No reply'));
    expect(rows.map((x) => [x.subject.reviewId, x.state])).toEqual([[a!.id, 'done']]);
    expect(env.mailer.lastTo(OWNER, 'G27')!.subject).toContain('waited 2 days for a reply');
    await remove('No reply');
  });

  it('sends the week’s numbers on the hour chosen, in the zone of whoever set it up', async () => {
    await make('weekly', 'Mondays', [['weekday', '1'], ['hour', '9'], ['actions', 'email'], ['to', ownerId]]);
    const a = await byName('Mondays');
    expect(a.zone).toBe('Asia/Kolkata');
    expect(a.nextAt!.toISOString()).toBe('2026-12-28T03:30:00.000Z');
    await tick();
    expect(await env.deps.db.select().from(runs).where(eq(runs.name, 'Mondays'))).toEqual([]);
    env.clock.now = new Date('2026-12-28T03:35:00.000Z');
    await tick();
    await tick();
    expect(await env.deps.db.select().from(runs).where(eq(runs.name, 'Mondays'))).toHaveLength(1);
    expect(env.mailer.lastTo(OWNER, 'G27')!.subject).toBe('The week for Patang CRM');
    expect((await byName('Mondays')).nextAt!.toISOString()).toBe('2027-01-04T03:30:00.000Z');
    await remove('Mondays');
  });
});

describe('the webhook', () => {
  it('needs two-step sign-in before an address, a secret or a key', async () => {
    for (const p of ['/webhooks', '/webhooks/key']) expect((await owner.post(PAGE + p, { url: HOOK })).headers.get('location')).toBe('/account/two-step?need=business');
    expect(await env.deps.db.select().from(hooks)).toEqual([]);
    await owner.post('/account/two-step/start', { method: 'app' });
    const html = await (await owner.get('/account/two-step/app')).text();
    app = fromBase32(/<code>([A-Z2-7 ]{39})<\/code>/.exec(html)![1]!.replace(/ /g, ''));
    await owner.post('/account/two-step/app', { code: await code() });
    expect((await owner.post('/account/two-step/on', { saved: 'yes' })).headers.get('location')).toBe('/account/two-step?done=on');
  });

  it('refuses addresses that aren’t public https hosts', async () => {
    for (const url of ['http://hooks.patangcrm.example/', 'https://169.254.169.254/', 'https://localhost/', 'https://10.0.0.1/', 'https://hooks.patangcrm.example:8080/', 'https://vault.internal/']) {
      const res = await owner.post(`${PAGE}/webhooks`, { url });
      expect(res.status, url).toBe(422);
    }
    expect(await env.deps.db.select().from(hooks)).toEqual([]);
  });

  it('shows the secret once and keeps address and secret encrypted', async () => {
    const res = await owner.post(`${PAGE}/webhooks`, { url: HOOK });
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('private, no-store');
    secret = /nvwh_[A-Za-z0-9_-]+/.exec(await res.text())![0];
    expect(await (await owner.get(`${PAGE}/webhooks`)).text()).not.toContain(secret);
    const [row] = await env.deps.db.select().from(hooks);
    expect(JSON.stringify(row)).not.toContain(secret);
    expect(JSON.stringify(row)).not.toContain('key=abc');
    expect(JSON.stringify(await audits('automation.webhook_added'))).not.toMatch(/nvwh_|key=abc/);
  });

  it('sends a signed call with public facts only', async () => {
    await make('review', 'To our system', [['actions', 'webhook']]);
    await publish();
    await tick();
    const call = env.hooks.sent.at(-1)!;
    expect(call.url).toBe(HOOK);
    const [, t, v1] = /^t=(\d+),v1=([0-9a-f]{64})$/.exec(call.headers['NaiView-Signature']!)!;
    expect(v1).toBe(createHmac('sha256', secret).update(`${t}.${call.body}`).digest('hex'));
    const body = JSON.parse(call.body) as { id: string; type: string; data: { review: Record<string, unknown> } };
    expect(body.type).toBe('review.published');
    const sample = JSON.parse(ARTICLES.find((a) => a.slug === 'webhooks')!.code![1]!.text.split('\n\n')[0]!) as typeof body;
    expect(Object.keys(sample)).toEqual(Object.keys(body));
    expect(Object.keys(sample.data.review)).toEqual(Object.keys(body.data.review));
    expect(Object.keys(body.data.review).sort()).toEqual(['by', 'excerpt', 'id', 'stars', 'title']);
    const [r] = await env.deps.db.select().from(reviews).where(eq(reviews.id, reviewId));
    const [author] = await env.deps.db.select().from(users).where(eq(users.id, r!.authorId!));
    expect(call.body).not.toContain(await env.deps.keys.decrypt(author!.emailEnc));
    expect(call.body).not.toContain(r!.authorId!);
    expect(call.body).not.toContain(reviewId);
    expect((await stepsOf((await lastRun('To our system')).id))[0]).toMatchObject({ id: body.id, state: 'done', code: 200 });
  });

  it('signs with both secrets for 24 hours after a replacement', async () => {
    const html = await (await owner.post(`${PAGE}/webhooks/secret`, {})).text();
    const fresh = /nvwh_[A-Za-z0-9_-]+/.exec(html)![0];
    expect(fresh).not.toBe(secret);
    const signedWith = async () => {
      await owner.post(`${PAGE}/webhooks/test`, {});
      const { headers, body } = env.hooks.sent.at(-1)!;
      const [t, ...macs] = headers['NaiView-Signature']!.split(',').map((x) => x.split('=')[1]!);
      return [fresh, secret].map((s) => macs.includes(createHmac('sha256', s).update(`${t}.${body}`).digest('hex')));
    };
    expect(await signedWith()).toEqual([true, true]);
    env.clock.advance(25 * HOUR);
    // The second step is over 12 hours old by now, but a test isn't a change.
    expect(await signedWith()).toEqual([true, false]);
    secret = fresh;
  });

  it('asks for the second step again once it’s old', async () => {
    const res = await owner.post(`${PAGE}/webhooks`, { url: 'https://other.patangcrm.example/' });
    expect(res.headers.get('location')).toContain('/account/two-step/check?do=recent&next=');
    expect((await env.deps.db.select().from(hooks))[0]!.host).toBe('hooks.patangcrm.example');
  });

  it('gives a test’s status code and nothing else, 10 times an hour', async () => {
    env.hooks.answer = { kind: 'answered', status: 302 };
    expect(await (await owner.post(`${PAGE}/webhooks/test`, {})).text()).toContain('a redirect. We don’t follow them');
    env.hooks.answer = { kind: 'answered', status: 200 };
    let last = 200;
    for (let i = 0; i < AUTO.testsPerHour; i++) last = (await owner.post(`${PAGE}/webhooks/test`, {})).status;
    expect(last).toBe(429);
  });

  it('tries 6 times over 24 hours, then pauses the address and emails the owner', async () => {
    env.hooks.answer = { kind: 'answered', status: 503 };
    const [other] = await env.deps.db.select().from(reviews).where(and(eq(reviews.listingId, listing.id), eq(reviews.status, 'published'))).orderBy(desc(reviews.id)).limit(1);
    expect(other!.id).not.toBe(reviewId);
    await publish(other!.id);
    const start = env.clock.now.getTime();
    const from = env.hooks.sent.length;
    for (const min of AUTO.hookAfterMin) {
      env.clock.now = new Date(start + min * MIN);
      await tick();
      await tick();
    }
    const calls = env.hooks.sent.slice(from);
    expect(calls).toHaveLength(6);
    expect(new Set(calls.map((x) => (JSON.parse(x.body) as { id: string }).id)).size).toBe(1);
    const run = await lastRun('To our system');
    expect(run.state).toBe('failed');
    expect((await env.deps.db.select().from(hooks))[0]!.pausedAt).not.toBeNull();
    const mail = env.mailer.lastTo(OWNER, 'G23')!;
    expect(mail.text).toContain('Your system answered 503.');
    expect(mail.text).not.toContain('key=abc');
    expect(env.mailer.lastTo(OWNER, 'G24')).toBeUndefined();
    const page = await (await owner.get(`${PAGE}/log/${run.id}`)).text();
    expect(page).toContain('Fix:');
    expect(page).toContain('6 tries');
  });

  it('can be resumed, and the failed step tried again', async () => {
    env.hooks.answer = { kind: 'answered', status: 204 };
    expect((await owner.post(`${PAGE}/webhooks/resume`, {})).status).toBe(303);
    const run = await lastRun('To our system');
    expect((await analyst.post(`${PAGE}/log/${run.id}/retry`, {})).status).toBe(404);
    expect((await owner.post(`${PAGE}/log/${run.id}/retry`, {})).status).toBe(303);
    await tick();
    expect((await lastRun('To our system')).state).toBe('done');
    expect((await owner.post(`${PAGE}/log/${run.id}/retry`, {})).status).toBe(404);
    await remove('To our system');
  });
});

describe('orders from the business’s own system', () => {
  beforeAll(async () => {
    env.clock.now = new Date('2027-01-05T06:00:00.000Z');
    const asked = (await owner.post(`${PAGE}/webhooks/key`, {})).headers.get('location');
    expect(asked).toContain('/account/two-step/check?do=recent');
    const given = await owner.post('/account/two-step/check', { do: 'recent', next: `${PAGE}/webhooks`, code: await code() });
    expect(given.headers.get('location'), await given.text()).toBe(`${PAGE}/webhooks`);
    const made = await owner.post(`${PAGE}/webhooks/key`, {});
    expect(made.status, JSON.stringify([made.headers.get('location'), env.logs.filter((l) => l.level === 'error')])).toBe(200);
    orderKey = /nvin_[A-Za-z0-9_-]+/.exec(await made.text())![0];
  });

  it('keeps only the key’s hash', async () => {
    const [row] = await env.deps.db.select().from(orderKeys);
    expect(JSON.stringify(row)).not.toContain(orderKey);
    expect(await (await owner.get(`${PAGE}/webhooks`)).text()).not.toContain(orderKey);
  });

  it('gives one answer for every wrong key, and never blocks the right one', async () => {
    const answers = await Promise.all(['', 'x', `nvin_${'a'.repeat(43)}`, orderKey.slice(0, -1), `${orderKey}x`].map(async (k) => {
      const res = await send(order(), k);
      return `${res.status} ${await res.text()}`;
    }));
    expect(new Set(answers)).toEqual(new Set(['401 {"error":{"message":"The key is missing or wrong."}}']));
    expect((await env.app.request(`http://localhost/hooks/orders?key=${orderKey}`, { method: 'POST', body: '{}' })).status).toBe(401);
    let last = 401;
    for (let i = 0; i < AUTO.wrongKeysPer15Min; i++) last = (await send(order(), 'nope')).status;
    expect(last).toBe(429);
    expect((await send(order())).status).toBe(409);
  });

  it('keeps nothing while no automation wants orders', async () => {
    const res = await send(order());
    expect(res.status).toBe(409);
    expect(await res.text()).toContain('nothing was kept');
    expect(await env.deps.db.select().from(orders)).toEqual([]);
  });

  it('asks the customer 3 days later, once, by the invite rules', async () => {
    expect((await make('order', 'Ask', [['wait', '3'], ['wait_unit', 'days'], ['actions', 'invite'], ...CONFIRMED])).status).toBe(303);
    const o = order({}, 'meera@buyers.example');
    expect((await send(o)).status).toBe(202);
    expect((await send(o)).status).toBe(202);
    const [row] = await env.deps.db.select().from(orders);
    expect(JSON.stringify(row)).not.toMatch(/meera/i);
    expect(JSON.stringify(row)).not.toContain(o.order_id);
    const log = JSON.stringify(await audits('automation.order_received'));
    expect(log).not.toMatch(/meera/i);
    expect(log).not.toContain(o.order_id);
    await tick();
    expect(env.mailer.lastTo('meera@buyers.example', 'E01')).toBeUndefined();
    env.clock.advance(3 * DAY);
    await tick();
    await tick();
    expect(env.mailer.sent.filter((m) => m.to === 'meera@buyers.example' && m.kind === 'E01')).toHaveLength(1);
    const run = await lastRun('Ask');
    const [step] = await stepsOf(run.id);
    expect(step).toMatchObject({ state: 'done' });
    expect((await env.deps.db.select().from(reviewLinks).where(eq(reviewLinks.id, step!.id)))).toHaveLength(1);
    // The details went as soon as nobody waited for them.
    expect((await env.deps.db.select().from(orders))[0]).toMatchObject({ customerEnc: null, emailHash: null });
    const sent = (await audits('invites.sent')).at(-1)!;
    expect(sent).toMatchObject({ actorKind: 'system', actorId: null });
    expect(await (await owner.get(`${PAGE}/log/${run.id}`)).text()).toContain(o.order_id);
    expect(await (await analyst.get(`${PAGE}/log/${run.id}`)).text()).not.toContain(o.order_id);
  });

  it('doesn’t ask about the same product twice in 90 days, or anyone who said stop', async () => {
    await env.deps.db.update(reviewLinks).set({ status: 'ended' });
    await env.deps.db.insert(inviteStops).values({ emailHash: await env.deps.keys.hash('email', 'stopped@buyers.example'), at: env.clock.now });
    await send(order({}, 'meera@buyers.example'));
    await send(order({}, 'stopped@buyers.example'));
    env.clock.advance(3 * DAY);
    await tick();
    const rows = (await env.deps.db.select().from(runs).where(eq(runs.name, 'Ask'))).filter((r) => r.state === 'skipped');
    const notes = (await Promise.all(rows.map((r) => stepsOf(r.id)))).flat().map((s) => s.note);
    expect(notes).toHaveLength(2);
    expect(notes.some((n) => n?.includes('in the last 90 days'))).toBe(true);
    expect(env.mailer.lastTo('stopped@buyers.example', 'E01')).toBeUndefined();
  });

  it('waits for daytime', async () => {
    await send(order({}, 'night@buyers.example'));
    env.clock.now = new Date(Date.parse('2027-01-14T20:00:00.000Z'));
    await tick();
    const run = await lastRun('Ask');
    expect(run.state).toBe('waiting');
    // 10:00 in India.
    expect(run.nextAt!.toISOString()).toBe('2027-01-15T04:30:00.000Z');
    env.clock.now = new Date('2027-01-15T04:31:00.000Z');
    await tick();
    expect(env.mailer.lastTo('night@buyers.example', 'E01')).toBeDefined();
  });

  it('says why an order that doesn’t match was skipped, and keeps no customer for it', async () => {
    await remove('Ask');
    await make('order', 'Big orders', [['min_value', '100'], ['currency', 'USD'], ['actions', 'invite'], ...CONFIRMED]);
    await send(order({ order: { value: 40, currency: 'USD' } }));
    const run = await lastRun('Big orders');
    expect(run).toMatchObject({ state: 'skipped', note: 'The order isn’t worth USD 100 or more.' });
    expect((await env.deps.db.select().from(orders).where(eq(orders.id, run.orderId!)))[0]).toMatchObject({ customerEnc: null, emailHash: null });
  });

  it('needs consent, refuses fields it doesn’t know, large bodies and bad JSON', async () => {
    expect(await (await send(order({ consent: false }))).json()).toMatchObject({ error: { field: 'consent' } });
    expect(await (await send(order({ rating: 5 }))).json()).toMatchObject({ error: { field: 'rating' } });
    expect((await send('{')).status).toBe(422);
    expect((await send(order({ note: 'x'.repeat(5000) }))).status).toBe(413);
  });

  it('cancels what waits, and drops the customer, when it’s turned off', async () => {
    await remove('Big orders');
    await make('order', 'Later', [['wait', '9'], ['wait_unit', 'days'], ['actions', 'invite'], ...CONFIRMED]);
    await send(order({}, 'later@buyers.example'));
    await owner.post(`${PAGE}/${(await byName('Later')).id}/off`, {});
    expect((await lastRun('Later')).state).toBe('skipped');
    await runHousekeeping(env.deps);
    expect(await env.deps.db.select().from(orders).where(eq(orders.emailHash, await env.deps.keys.hash('email', 'later@buyers.example')))).toEqual([]);
  });

  it('is gone from a copy of the person’s data and from here once they’re erased', async () => {
    await owner.post(`${PAGE}/${(await byName('Later')).id}/on`, {});
    const email = 'kiran@patangcrm.example';
    const id = await userId(email);
    const hash = await env.deps.keys.hash('email', email);
    // Kiran's own company address can't be asked, so the row is put there directly.
    await send(order({}, 'someone@buyers.example'));
    const run = await lastRun('Later');
    await env.deps.db.update(orders).set({ emailHash: hash }).where(eq(orders.id, run.orderId!));
    await env.deps.db.insert(asked).values({ listingId: listing.id, emailHash: hash, at: env.clock.now });
    await make('review', 'Tell Kiran', [['actions', 'email'], ['to', id], ['to', ownerId]]);
    const copy = await automationsExport(env.deps, id);
    expect(copy.ordersWaitingToAskYou).toEqual([{ product: 'Patang CRM', receivedAt: env.clock.now }]);
    expect(copy.automations).toMatchObject([{ name: 'Tell Kiran', emailsYou: true, setUpByYou: false }]);
    await env.deps.db.transaction((tx) => forgetFromAutomations(tx, id, hash, env.clock.now));
    expect(await automationsExport(env.deps, id)).toEqual({ automations: [], ordersWaitingToAskYou: [] });
    expect(await env.deps.db.select().from(asked).where(eq(asked.emailHash, hash))).toEqual([]);
    expect((await byName('Tell Kiran')).actions).toEqual([{ kind: 'email', to: [ownerId] }]);
    await remove('Tell Kiran');
    await remove('Later');
  });
});

describe('limits and failures', () => {
  it('emails the owners about a failure once a day at most', async () => {
    await make('review', 'Nobody left', [['actions', 'email'], ['to', ownerId]]);
    const a = await byName('Nobody left');
    await env.deps.db.update(automations).set({ actions: [{ kind: 'email', to: ['0193e4a0-0000-7000-8000-00000000dead'] }] }).where(eq(automations.id, a.id));
    const live = (await env.deps.db.select().from(reviews).where(and(eq(reviews.listingId, listing.id), eq(reviews.status, 'published')))).slice(0, 3);
    await publish(live[0]!.id);
    await tick();
    await publish(live[1]!.id);
    await tick();
    expect(env.mailer.sent.filter((m) => m.kind === 'G24')).toHaveLength(1);
    expect(env.mailer.lastTo(OWNER, 'G24')!.text).toContain('Nobody it emails is on your team now.');
    env.clock.advance(DAY + MIN);
    await publish(live[2]!.id);
    await tick();
    expect(env.mailer.sent.filter((m) => m.kind === 'G24')).toHaveLength(2);
    await remove('Nobody left');
  });

  it('stops a saved automation that breaks the rules before it does anything', async () => {
    await make('order', 'Tampered', [['actions', 'invite'], ...CONFIRMED]);
    await env.deps.db.update(automations).set({ checks: { product: 'happy customers' } }).where(eq(automations.name, 'Tampered'));
    await send(order({ order: { product: 'happy customers' } }, 'tampered@buyers.example'));
    await tick();
    expect((await lastRun('Tampered')).note).toContain('guess how a customer feels');
    expect((await byName('Tampered')).enabled).toBe(false);
    expect(env.mailer.lastTo('tampered@buyers.example', 'E01')).toBeUndefined();
    expect((await owner.post(`${PAGE}/${(await byName('Tampered')).id}/on`, {})).status).toBe(422);
    await remove('Tampered');
  });

  it('holds runs over the month’s limit until the next month', async () => {
    await make('review', 'One more', [['actions', 'email'], ['to', ownerId]]);
    const a = await byName('One more');
    const base = { automationId: a.id, listingId: listing.id, vendorId: listing.vendorId!, name: 'Old', spec: { trigger: 'review' as const, setting: {}, checks: {}, waitHours: 0, actions: a.actions }, zone: 'UTC', subject: {}, state: 'done' as const, createdAt: env.clock.now, startedAt: env.clock.now, finishedAt: env.clock.now };
    await env.deps.db.insert(runs).values(Array.from({ length: FREE.runsPerMonth }, (_, i) => ({ ...base, id: crypto.randomUUID(), runKey: `fill:${i}` })));
    await publish();
    await tick();
    const run = await lastRun('One more');
    expect(run).toMatchObject({ state: 'waiting', startedAt: null });
    expect(run.nextAt!.toISOString()).toBe('2027-02-01T00:00:00.000Z');
    env.clock.now = new Date('2027-02-01T00:01:00.000Z');
    await tick();
    expect((await lastRun('One more')).state).toBe('done');
    await remove('One more');
  });

  it('allows 10 a business', async () => {
    for (let i = 0; i < FREE.automations; i++) expect((await make('review', `Number ${i}`, [['actions', 'email'], ['to', ownerId]])).status).toBe(303);
    const res = await make('review', 'Too many', [['actions', 'email'], ['to', ownerId]]);
    expect(res.status).toBe(422);
    expect(await res.text()).toContain('the most your plan allows');
    expect(await (await owner.get(PAGE)).text()).not.toContain('New automation');
  });

  it('waits when webhooks can’t go out, and goes on past a run that throws', async () => {
    await remove('Number 0');
    await make('review', 'Hook later', [['actions', 'webhook']]);
    await publish();
    const { hooks: _none, ...without } = env.deps;
    await runAutomations(without);
    const run = await lastRun('Hook later');
    expect(run.state).toBe('waiting');
    expect((await stepsOf(run.id))[0]).toMatchObject({ tries: 0, state: 'waiting' });
    class Broken extends MemoryHooks {
      override post(): never {
        throw new Error('boom');
      }
    }
    env.clock.advance(2 * HOUR);
    await runScheduled({ ...env.deps, hooks: new Broken() }, CRONS.deliver);
    expect((await lastRun('Hook later')).state).toBe('waiting');
    expect(env.logs.some((l) => l.msg === 'automation run failed')).toBe(true);
    env.hooks.answer = { kind: 'answered', status: 200 };
    env.clock.advance(6 * MIN);
    await tick();
    expect((await lastRun('Hook later')).state).toBe('done');
  });
});

describe('housekeeping', () => {
  it('deletes runs and orders after 90 days', async () => {
    expect((await env.deps.db.select().from(runs)).length).toBeGreaterThan(0);
    env.clock.advance(91 * DAY);
    const counts = await runHousekeeping(env.deps);
    expect(counts.automationRuns).toBeGreaterThan(0);
    expect(await env.deps.db.select().from(runs)).toEqual([]);
    expect(await env.deps.db.select().from(orders)).toEqual([]);
    expect(await env.deps.db.select().from(asked)).toEqual([]);
  });

  it('leaves nothing of the old team on a page that moves, and the old key stops at once', async () => {
    const [other] = await env.deps.db.select().from(listings).where(eq(listings.slug, 'meghdoot-crm'));
    const to = other?.vendorId ?? crypto.randomUUID();
    await env.deps.db.update(listings).set({ vendorId: to }).where(eq(listings.id, listing.id));
    expect((await send(order(), orderKey, '198.51.9.9')).status).toBe(401);
    await runHousekeeping(env.deps);
    expect(await env.deps.db.select().from(automations)).toEqual([]);
    expect(await env.deps.db.select().from(hooks)).toEqual([]);
    expect(await env.deps.db.select().from(orderKeys)).toEqual([]);
  });
});
