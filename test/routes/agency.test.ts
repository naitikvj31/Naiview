/** Agencies (C05, J05): asking, an owner's yes task by task, what stays shut, the client's log, conflicts of interest, and every way access ends. */
import { and, count, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createEventBus, createSite, runHousekeeping } from '../../src/app';
import { listings } from '../../src/modules/catalog/tables';
import { clicks, leads } from '../../src/modules/commerce/tables';
import { lockAccount, unlockAccount } from '../../src/modules/identity';
import { users } from '../../src/modules/identity/tables';
import { fromBase32, hotp, stepAt } from '../../src/modules/identity/two-step-domain';
import { reviews } from '../../src/modules/reviews/tables';
import { sweepAgencies } from '../../src/modules/vendors';
import { AGENCY_ROUTES, type Task, TASKS } from '../../src/modules/vendors/agency-domain';
import { leaveAllTeams } from '../../src/modules/vendors/service';
import { agencies, agencyAccess, agencyMembers, vendorMembers } from '../../src/modules/vendors/tables';
import { uuidv7 } from '../../src/platform/crypto';
import { auditLog, rateLimits } from '../../src/platform/db/tables';
import { verifyAuditChain } from '../../src/platform/store';
import { deskBrowser } from '../desk';
import { Browser, makeEnv, type TestEnv } from '../helpers';

const DAY = 86_400_000;
const BASE = '/business/listings/patang-crm';
const HOME = '/business/agency';
const WHY = 'We send the emails for Patang CRM customers and want to invite them to review it.';
const OWNER = 'riya@patangcrm.example';
const ANKIT = 'ankit@growthwala.example';
const NISHA = 'nisha@growthwala.example';

let env: TestEnv;
let owner: Browser;
let ankit: Browser;
let nisha: Browser;
let vendorId = '';
let listingId = '';
let reviewId = '';
let agencyId = '';

const db = () => env.deps.db;
const deliver = () => createEventBus().drainAll(env.deps);
const text = async (r: Response | Promise<Response>) => (await r).text();
const idOf = async (email: string) => (await db().select({ id: users.id }).from(users).where(eq(users.emailHash, await env.deps.keys.hash('email', email))))[0]!.id;

async function twoStepOn(b: Browser) {
  await b.post('/account/two-step/start', { method: 'app' });
  const secret = fromBase32(/<code>([A-Z2-7 ]{39})<\/code>/.exec(await text(b.get('/account/two-step/app')))![1]!.replace(/ /g, ''));
  await b.post('/account/two-step/app', { code: await hotp(secret, stepAt(env.clock.now.getTime())) });
  await b.post('/account/two-step/on', { saved: 'yes' });
}

const ask = (b: Browser, tasks: Task[], reason = WHY, slug = 'patang-crm') => b.post(`${HOME}/ask/${slug}`, [...tasks.map((t): [string, string] => ['tasks', t]), ['reason', reason]]);
const decide = (id: string, act: string, tasks: Task[] = [], b = owner) => b.post(`/business/agencies/${vendorId}/${id}/${act}`, tasks.map((t): [string, string] => ['tasks', t]));
const accessRow = async (id: string) => (await db().select().from(agencyAccess).where(eq(agencyAccess.id, id)))[0]!;
const clientOf = (res: Response) => /\/clients\/([0-9a-f-]{36})/.exec(res.headers.get('location') ?? '')?.[1] ?? '';

/** Access with these tasks, however the last one ended. */
async function giveAccess(tasks: Task[]): Promise<string> {
  await db().delete(agencyAccess);
  // An agency asks 10 times a day at most, and these tests ask far more.
  await db().delete(rateLimits);
  const id = clientOf(await ask(ankit, [...TASKS]));
  expect((await decide(id, 'approve', tasks)).headers.get('location')).toBe(`/business/agencies/${vendorId}?done=approve`);
  return id;
}

beforeAll(async () => {
  env = await makeEnv();
  const [l] = await db().select().from(listings).where(eq(listings.slug, 'patang-crm'));
  vendorId = l!.vendorId!;
  listingId = l!.id;
  reviewId = (await db().select({ id: reviews.publicId }).from(reviews).where(and(eq(reviews.listingId, listingId), eq(reviews.status, 'published'))).limit(1))[0]!.id;
  owner = new Browser(env);
  await owner.signIn(OWNER, 'business', 'Riya Kapoor');
  await twoStepOn(owner);
  ankit = new Browser(env);
  await ankit.signIn(ANKIT, 'business', 'Ankit Jain');
  nisha = new Browser(env);
  await nisha.signIn(NISHA, 'business', 'Nisha Rao');
});
afterAll(() => env.close());

describe('signing up', () => {
  it('needs two-step sign-in on, and a work email at the agency’s own website', async () => {
    const form = { name: 'Growthwala Digital', website: 'growthwala.example' };
    expect((await ankit.post(HOME, form)).headers.get('location')).toBe('/account/two-step?need=business');
    await twoStepOn(ankit);
    for (const [f, says] of [
      [{ ...form, website: 'patangcrm.example' }, 'Your email is at growthwala.example, not patangcrm.example.'],
      [{ ...form, name: 'NaiView Partners' }, 'Leave NaiView out of the name.'],
      [{ ...form, name: 'x' }, 'Enter your agency’s name'],
    ] as const) {
      const res = await ankit.post(HOME, f);
      expect(res.status).toBe(422);
      expect(await text(res)).toContain(says);
    }
    const free = new Browser(env);
    await free.signIn('someone@gmail.com', 'member', 'Asha Pillai');
    await twoStepOn(free);
    const refused = await free.post(HOME, { ...form, website: 'gmail.com' });
    expect([403, 422, 303]).toContain(refused.status);
    // A parent domain such as co.in would put everyone under it at the agency.
    const shared = new Browser(env);
    await shared.signIn('meera@brightdesk.co.in', 'business', 'Meera Iyer');
    await twoStepOn(shared);
    const parent = await shared.post(HOME, { ...form, website: 'co.in' });
    expect(parent.status).toBe(422);
    expect(await text(parent)).toContain('Enter brightdesk.co.in, the domain of your email.');
    expect(await db().select().from(agencies)).toHaveLength(0);

    expect((await ankit.post(HOME, form)).headers.get('location')).toBe(`${HOME}?done=made`);
    const [a] = await db().select().from(agencies);
    agencyId = a!.id;
    expect(await text(ankit.get(HOME))).toContain('Growthwala Digital');
  });

  it('lets a colleague in only after an owner says yes', async () => {
    await twoStepOn(nisha);
    expect((await nisha.post(HOME, { name: 'Copycat', website: 'growthwala.example' })).status).toBe(422);
    expect((await nisha.post(`${HOME}/join`, {})).headers.get('location')).toBe(`${HOME}?done=asked`);
    expect((await nisha.get(`${HOME}/ask`)).headers.get('location')).toBe(HOME);
    const id = await idOf(NISHA);
    expect((await nisha.post(`${HOME}/people/${id}/approve`, {})).status).toBe(404);
    expect((await ankit.post(`${HOME}/people/${id}/approve`, {})).headers.get('location')).toBe(`${HOME}?done=approve`);
    expect((await nisha.get(`${HOME}/ask`)).status).toBe(200);
    expect((await nisha.post(`${HOME}/close`, {})).status).toBe(404);
  });
});

describe('asking a business', () => {
  it('needs a listed, claimed business, a task and a reason of 20 to 300 characters', async () => {
    for (const [tasks, reason, says] of [
      [[], WHY, 'Choose at least one task.'],
      [['invites'], 'Too short', 'Write 20 to 300 characters. You have 9.'],
      [['invites'], 'x'.repeat(301), 'You have 301.'],
      [['invites'], 'Read more about our work at https://growthwala.example', 'Leave out links, emails and phone numbers.'],
    ] as [Task[], string, string][]) {
      const res = await ask(ankit, tasks, reason);
      expect(res.status).toBe(422);
      expect(await text(res)).toContain(says);
    }
    const [open] = await db().select().from(listings).where(eq(listings.state, 'unclaimed')).limit(1);
    const unclaimed = await ask(ankit, ['invites'], WHY, open!.slug);
    expect(unclaimed.status).toBe(409);
    expect(await text(unclaimed)).toContain('no owner to ask');
    expect((await ask(ankit, ['invites'], WHY, 'no-such-product')).status).toBe(404);
    expect(await db().select().from(agencyAccess)).toHaveLength(0);
  });

  it('waits for an owner, once at a time, and tells every owner', async () => {
    const id = clientOf(await ask(ankit, ['invites', 'reports']));
    expect((await ask(nisha, ['replies'])).status).toBe(409);
    const mail = env.mailer.lastTo(OWNER, 'F23')!;
    expect(mail.subject).toBe('Growthwala Digital asks to work on Patang Labs’s page');
    expect(mail.text).toContain(WHY);
    expect(await text(owner.get('/business'))).toContain('Growthwala Digital');
    // Nothing opens while it waits.
    expect((await ankit.get(`${BASE}/invites`)).status).toBe(404);
    expect((await accessRow(id)).answerBy.getTime() - env.clock.now.getTime()).toBe(14 * DAY);
  });
});

describe('an owner’s answer', () => {
  it('is only an owner’s, needs a second step, and gives only what was asked', async () => {
    const { id } = (await db().select().from(agencyAccess))[0]!;
    expect((await decide(id, 'approve', ['invites'], ankit)).status).toBe(404);
    const kiran = new Browser(env);
    await kiran.signIn('kiran@patangcrm.example', 'business', 'Kiran Rao');
    await db().insert(vendorMembers).values({ vendorId, userId: await idOf('kiran@patangcrm.example'), role: 'admin', status: 'active' }).onConflictDoUpdate({ target: [vendorMembers.vendorId, vendorMembers.userId], set: { role: 'admin', status: 'active' } });
    expect((await decide(id, 'approve', ['invites'], kiran)).status).toBe(403);
    await db().update(vendorMembers).set({ role: 'owner' }).where(eq(vendorMembers.userId, await idOf('kiran@patangcrm.example')));
    expect((await decide(id, 'approve', ['invites'], kiran)).headers.get('location')).toBe('/account/two-step?need=business');
    await db().delete(vendorMembers).where(eq(vendorMembers.userId, await idOf('kiran@patangcrm.example')));

    expect((await decide(id, 'approve')).status).toBe(422);
    expect((await decide(id, 'approve', ['widgets'])).status).toBe(422);
    expect((await decide(id, 'approve', ['invites', 'widgets'])).status).toBe(303);
    const a = await accessRow(id);
    expect(a.tasks).toEqual(['invites']);
    expect(a.endsAt!.getTime() - env.clock.now.getTime()).toBe(90 * DAY);
    expect(env.mailer.lastTo(OWNER, 'F24')!.text).toContain('Send review invites');
    expect(env.mailer.lastTo(ANKIT, 'F25')!.subject).toBe('You can work on Patang Labs’s page now');
    expect((await ask(ankit, ['reports'])).status).toBe(409);
  });

  it('can be no, and then the agency waits 30 days', async () => {
    await db().delete(agencyAccess);
    const id = clientOf(await ask(ankit, ['invites']));
    expect((await decide(id, 'decline')).status).toBe(303);
    expect(env.mailer.lastTo(ANKIT, 'F25')!.subject).toBe('Patang Labs turned your request down');
    expect((await ankit.get(`${BASE}/invites`)).status).toBe(404);
    expect(await text(await ask(ankit, ['invites']))).toContain('You can ask again from');
  });

  it('isn’t a team place', async () => {
    const places = async () => (await db().select({ n: count() }).from(vendorMembers).where(eq(vendorMembers.vendorId, vendorId)))[0]!.n;
    const before = await places();
    const used = /(\d+) of \d+ /.exec(await text(owner.get(`/business/team/${vendorId}`)))?.[0];
    await giveAccess([...TASKS]);
    expect(await places()).toBe(before);
    expect(/(\d+) of \d+ /.exec(await text(owner.get(`/business/team/${vendorId}`)))?.[0]).toBe(used);
    expect((await ankit.get(`/business/team/${vendorId}`)).status).toBe(404);
  });
});

/** Pages any signed-in person may open. None of them shows one business's own things to someone outside its team. */
const FOR_ANYONE = [
  'GET /business',
  'GET /business/new',
  'POST /business/new',
  'GET /business/claim',
  'GET /business/claim/:slug',
  'POST /business/claim/:slug',
  'GET /business/claim/:slug/dispute',
  'POST /business/claim/:slug/dispute',
  'GET /business/my-day',
  'GET /business/team',
  'GET /business/security',
  'GET /business/support-access',
  'GET /business/agencies',
  'GET /business/api',
  'GET /business/billing',
  // The link's own token decides, and it is for one email address.
  'GET /business/handover/:token',
  'POST /business/handover/:token',
  'GET /business/join/:token',
  'POST /business/join/:token',
];
const DASHBOARD = 'GET /business/listings/:slug';

describe('every business page', () => {
  const routes = () => [...new Set(createSite(env.deps, {}, createEventBus()).routes.filter((r) => r.method !== 'ALL' && /^\/business(\/|$)/.test(r.path)).map((r) => `${r.method} ${r.path}`))].filter((r) => !r.includes(` ${HOME}`));
  let leadId = '';

  const fill = (path: string) =>
    path
      .replace(':slug', 'patang-crm')
      .replace(/:vendorId(?:\{[^/]*\})?/, vendorId)
      .replace(':publicId', reviewId)
      .replace('/leads/:id', `/leads/${leadId}`)
      .replace(/:\w+\{\[0-9a-f\][^/]*/g, uuidv7())
      .replace(/:\w+\{([a-z]+)[^}]*\}/g, '$1')
      .replace(/:(userId|id|inviteId)/g, uuidv7())
      .replace(/:\w+/g, 'x');

  beforeAll(async () => {
    leadId = 'AGENCYLEAD';
    const at = env.clock.now;
    await db().insert(leads).values({ id: uuidv7(), publicId: leadId, listingId, vendorId, kind: 'demo', detailsEnc: await env.deps.keys.encrypt(JSON.stringify({ name: 'Leela Menon', email: 'leela@buyer.example', company: 'Leela Foods', phone: '', message: 'Please show us the reports.' })), status: 'new', createdAt: at, updatedAt: at });
  });

  const send = async (b: Browser, route: string) => {
    const [method, path] = route.split(' ') as [string, string];
    return method === 'GET' ? b.get(fill(path)) : b.post(fill(path), {});
  };

  it('is either for anyone, or refuses an agency unless it is named for a task they hold', async () => {
    const all = routes();
    expect(all.length).toBeGreaterThan(80);
    // A name left behind after a page moved would open nothing, or worse, something new at that address.
    for (const named of [...Object.keys(AGENCY_ROUTES), ...FOR_ANYONE, DASHBOARD]) expect(all, named).toContain(named);

    const wrong: string[] = [];
    for (const held of [[...TASKS], ...TASKS.map((t) => [t])] as Task[][]) {
      const id = await giveAccess(held);
      for (const route of all) {
        if (FOR_ANYONE.includes(route)) continue;
        const res = await send(ankit, route);
        const task = AGENCY_ROUTES[route];
        if (route === DASHBOARD) {
          if (res.headers.get('location') !== `${HOME}/clients/${id}`) wrong.push(`${route} ${res.status}`);
        } else if (task && held.includes(task)) {
          // An id we made up is missing for everyone, so only addresses made from real ones must open. A CSV needs the
          // signed link from its page, and the reply form lives on the reviews page, as they do for the owner.
          const opened = res.status === 200 || (route.endsWith('.csv') && res.status === 410) || (res.status === 303 && (res.headers.get('location') ?? '').startsWith(BASE));
          if (route.startsWith('GET ') && !/:id/.test(route) && !opened) wrong.push(`[${held}] ${route} should open, got ${res.status}`);
        } else if (res.status !== 404) wrong.push(`[${held}] ${route} should refuse, got ${res.status} ${res.headers.get('location') ?? ''}`);
      }
    }
    expect(wrong).toEqual([]);
  });

  it('opens to the owner at the same addresses, so a refusal above is about the agency', async () => {
    const wrong: string[] = [];
    for (const route of routes()) {
      if (!route.startsWith('GET ') || FOR_ANYONE.includes(route) || /:(id|ref|userId|token|number)/.test(route.replace('/leads/:id', ''))) continue;
      const res = await send(owner, route);
      // A logo waiting needs one sent first, and a plan change needs the plan in its address.
      if (res.status === 404 && !/logo\/waiting|\/(checkout|upgrade|change)$/.test(route)) wrong.push(`${route} ${res.status}`);
    }
    expect(wrong).toEqual([]);
  });

  it('shows an agency no buyer’s details and no link to a page it can’t open', async () => {
    await giveAccess([...TASKS]);
    const open = Object.keys(AGENCY_ROUTES).filter((r) => r.startsWith('GET ') && !r.includes(':id') && !r.endsWith('.csv'));
    const wrong: string[] = [];
    for (const from of [...open.map((r) => fill(r.slice(4))), '/business', HOME]) {
      const html = await text(ankit.get(from));
      if (/Leela|leela@buyer/.test(html)) wrong.push(`${from} shows a buyer`);
      // Links keep their query, which may carry a signature; forms that only filter the page are links too.
      for (const [, to] of html.matchAll(/href="(\/business\/listings\/[^"#]+)/g)) {
        const path = to!.replaceAll('&amp;', '&');
        if ((await ankit.get(path)).status >= 400) wrong.push(`${from} links to ${path}`);
      }
      for (const [, to] of html.matchAll(/(?:<form method="post"[^>]* action|formaction)="(\/business\/listings\/[^"?#]+)/g)) {
        if ((await ankit.post(to!, {})).status === 404) wrong.push(`${from} posts to ${to}`);
      }
    }
    expect(wrong).toEqual([]);
  });

  it('refuses an agency person without two-step sign-in', async () => {
    const tarun = new Browser(env);
    await tarun.signIn('tarun@growthwala.example', 'business', 'Tarun Das');
    await db().insert(agencyMembers).values({ agencyId, userId: await idOf('tarun@growthwala.example'), role: 'member', status: 'active', createdAt: env.clock.now });
    expect((await tarun.get(`${BASE}/invites`)).headers.get('location')).toBe('/account/two-step?need=business');
    expect((await tarun.post(`${BASE}/invites`, { first_name: 'Asha', email: 'asha@shop.example', days: '30', consent: 'yes' })).headers.get('location')).toBe('/account/two-step?need=business');
    await db().delete(agencyMembers).where(eq(agencyMembers.userId, await idOf('tarun@growthwala.example')));
  });
});

describe('the client’s log', () => {
  it('names the agency and the person for each thing done', async () => {
    await giveAccess([...TASKS]);
    const [waiting] = await db().select({ id: reviews.publicId }).from(reviews).where(and(eq(reviews.listingId, listingId), eq(reviews.status, 'published'))).limit(1);
    expect((await ankit.post(`${BASE}/invites`, { first_name: 'Asha', email: 'asha@shop.example', days: '30', consent: 'yes' })).status).toBe(303);
    expect((await nisha.post(`${BASE}/reviews/${waiting!.id}/reply`, { reply: 'Thank you for the kind words. We passed them to the team.', show: 'all' })).status).toBe(303);
    const csv = /href="([^"]+insights\.csv[^"]*)"/.exec(await text(ankit.get(`${BASE}/insights`)))![1]!.replaceAll('&amp;', '&');
    expect((await ankit.get(csv)).status).toBe(200);
    expect((await ankit.get(`${BASE}/visits.csv`)).status).toBe(200);
    const log = (await text(owner.get(`/business/agencies/${vendorId}`))).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
    for (const line of ['Growthwala Digital · Ankit Jain Sent a review invite', 'Growthwala Digital · Nisha Rao', 'Replied to a review', 'Downloaded review insights', 'Downloaded the visits report']) expect(log).toContain(line);
    // The reply shows the business's name to readers, never the agency's.
    expect(await text(new Browser(env).get('/products/patang-crm/reviews'))).not.toContain('Growthwala');
    expect(await verifyAuditChain(db())).toBeNull();
  });

  it('has an entry for every change an agency can make', async () => {
    const entries = async () => (await db().select({ d: auditLog.detail }).from(auditLog)).filter((r) => (r.d as Record<string, unknown> | null)?.agencyListing).length;
    const sent = await db().execute(`select id from invites.review_links where listing_id = '${listingId}' and status = 'open' and not test order by created_at desc limit 1`);
    const inviteId = ((sent as unknown as { rows: { id: string }[] }).rows ?? (sent as unknown as { id: string }[]))[0]!.id;
    const before = await entries();
    expect((await ankit.post(`${BASE}/invites/test`, {})).status).toBeLessThan(400);
    expect((await ankit.post(`${BASE}/invites/${inviteId}/cancel`, {})).status).toBe(303);
    expect(await entries()).toBe(before + 2);
  });
});

describe('conflicts of interest', () => {
  const page = '/products/patang-crm/write';

  it('stop an agency reviewing a client, voting on its reviews or reporting them, for a year after', async () => {
    const id = await giveAccess(['reports']);
    const colleague = new Browser(env);
    // Not signed up at the agency here: the email address alone says where they work.
    await colleague.signIn('omar@growthwala.example', 'member', 'Omar Sheikh');
    for (const b of [ankit, colleague]) {
      expect((await b.get(page)).status).toBe(403);
      expect((await b.post(`/reviews/${reviewId}/helpful`, { vote: 'yes' })).status).toBe(403);
      expect((await b.get(`/reviews/${reviewId}/report`)).status).toBe(403);
      expect((await b.post(`/reviews/${reviewId}/report`, { reason: 'fake', details: 'This does not look like a real customer to me.' })).status).toBe(403);
      expect((await b.get('/products/saral-books/write')).status).toBe(200);
    }
    expect(await text(ankit.get(page))).toContain('Patang Labs');
    await decide(id, 'end');
    expect((await ankit.get(page)).status).toBe(403);
    await db().update(agencyAccess).set({ endedAt: new Date(env.clock.now.getTime() - 366 * DAY) }).where(eq(agencyAccess.id, id));
    expect((await ankit.get(page)).status).toBe(200);
  });

  it('count a colleague who never signed up only once the business says yes', async () => {
    await db().delete(agencyAccess);
    await db().delete(rateLimits);
    const id = clientOf(await ask(ankit, ['reports']));
    const colleague = new Browser(env);
    await colleague.signIn('zoya@growthwala.example', 'member', 'Zoya Khan');
    expect((await ankit.get(page)).status).toBe(403);
    expect((await colleague.get(page)).status).toBe(200);
    await decide(id, 'approve', ['reports']);
    expect((await colleague.get(page)).status).toBe(403);
    // Reports are for reading: the upload stays the business's own.
    await db().insert(clicks).values({ id: uuidv7(), clickId: 'c_AGENCY01', linkId: 'lnk_PATNG1', listingId, fromPage: 'listing', counted: true, tracked: true, deviceClass: 'desktop', createdAt: env.clock.now });
    expect(await text(ankit.get(`${BASE}/visits`))).not.toContain('Upload conversions');
    expect(await text(owner.get(`${BASE}/visits`))).toContain('Upload conversions (CSV)');
  });
});

describe('access ends', () => {
  const works = async (b = ankit) => (await b.get(`${BASE}/insights`)).status;

  it('at once when an owner ends it, with an email to both sides', async () => {
    const id = await giveAccess(['reports']);
    expect(await works()).toBe(200);
    expect((await decide(id, 'tasks', ['widgets'])).status).toBe(303);
    expect(await works()).toBe(404);
    await decide(id, 'tasks', ['reports']);
    expect(await works()).toBe(200);
    expect((await decide(id, 'end')).status).toBe(303);
    expect(await works()).toBe(404);
    expect(env.mailer.lastTo(OWNER, 'F27')!.text).toContain('Riya Kapoor ended it');
    expect(env.mailer.lastTo(ANKIT, 'F27')!.subject).toBe('Growthwala Digital no longer works on Patang Labs’s page');
    expect((await decide(id, 'renew')).status).toBe(409);
  });

  it('in the middle of a change: nothing is saved', async () => {
    const id = await giveAccess(['invites']);
    const { deps } = env;
    const real = deps.db.transaction.bind(deps.db);
    let ended = false;
    // The owner ends access after the gate let the request in and before the change is written.
    deps.db.transaction = (async (fn: never, o: never) => {
      if (!ended) {
        ended = true;
        await deps.db.update(agencyAccess).set({ status: 'ended', endedAt: env.clock.now, endedHow: 'owner' }).where(eq(agencyAccess.id, id));
      }
      return real(fn, o);
    }) as typeof deps.db.transaction;
    const n = async () => Number(((await db().execute('select count(*)::int as n from invites.review_links')) as unknown as { rows: { n: number }[] }).rows[0]!.n);
    const before = await n();
    const res = await ankit.post(`${BASE}/invites`, { first_name: 'Dev', email: 'dev@shop.example', days: '30', consent: 'yes' });
    deps.db.transaction = real as typeof deps.db.transaction;
    expect(res.status).toBe(403);
    expect(await n()).toBe(before);
  });

  it('when the person leaves the agency, is locked, banned or erased', async () => {
    await giveAccess(['reports']);
    const id = await idOf(NISHA);
    expect(await works(nisha)).toBe(200);
    await db().update(agencyMembers).set({ status: 'removed', leftAt: env.clock.now }).where(eq(agencyMembers.userId, id));
    expect(await works(nisha)).toBe(404);
    await db().update(agencyMembers).set({ status: 'active', leftAt: null }).where(eq(agencyMembers.userId, id));
    expect(await works(nisha)).toBe(200);

    expect(await lockAccount(env.deps, { userId: id, by: uuidv7(), reason: 'Signs of a shared account' })).toBe(true);
    expect(await works(nisha)).not.toBe(200);
    await unlockAccount(env.deps, { userId: id, by: uuidv7(), reason: 'Checked, all fine' });
    await db().update(users).set({ state: 'banned' }).where(eq(users.id, id));
    expect(await works(nisha)).not.toBe(200);
    await db().update(users).set({ state: 'active' }).where(eq(users.id, id));

    await db().transaction((tx) => leaveAllTeams(tx, id, env.clock.now));
    expect(await db().select().from(agencyMembers).where(eq(agencyMembers.userId, id))).toHaveLength(0);
    expect(await works(nisha)).not.toBe(200);
    // The client keeps its agency: an owner is still there.
    expect(await works()).toBe(200);
  });

  it('after 90 days unless renewed, with an email 7 days before; a request after 14', async () => {
    const id = await giveAccess(['reports']);
    const soon = new Date(env.clock.now.getTime() + 6 * DAY);
    await db().update(agencyAccess).set({ endsAt: soon }).where(eq(agencyAccess.id, id));
    expect((await sweepAgencies(env.deps)).agencyReminders).toBe(1);
    expect((await sweepAgencies(env.deps)).agencyReminders).toBe(0);
    await deliver();
    expect(env.mailer.lastTo(OWNER, 'F26')).toBeTruthy();
    expect((await decide(id, 'renew')).status).toBe(303);
    expect((await accessRow(id)).endsAt!.getTime()).toBe(env.clock.now.getTime() + 90 * DAY);

    // Over the moment the time comes, before any job runs.
    await db().update(agencyAccess).set({ endsAt: env.clock.now }).where(eq(agencyAccess.id, id));
    expect(await works()).toBe(404);
    expect((await runHousekeeping(env.deps)).agencyAccessEnded).toBe(1);
    expect(await accessRow(id)).toMatchObject({ status: 'ended', endedHow: 'time' });

    const asked = clientOf(await ask(ankit, ['reports']));
    await db().update(agencyAccess).set({ answerBy: env.clock.now }).where(eq(agencyAccess.id, asked));
    expect((await decide(asked, 'approve', ['reports'])).status).toBe(409);
    expect((await sweepAgencies(env.deps)).agencyAsksEnded).toBe(1);
    expect((await accessRow(asked)).status).toBe('expired');
  });

  it('when the desk removes the agency, and every client gets an email', async () => {
    const id = await giveAccess(['reports']);
    const lead = await deskBrowser(env, 'agencylead', 'Farah Ali', 'trust_lead');
    const agent = await deskBrowser(env, 'agencysupport', 'Gita Sen', 'support');
    const reason = 'It offered gift cards to customers in return for good reviews.';
    expect((await agent.get('/agencies')).status).toBe(403);
    expect((await agent.post(`/agencies/${agencyId}/remove`, { reason })).status).toBe(403);
    expect(await text(lead.get('/agencies'))).toContain('Growthwala Digital');
    expect((await lead.post(`/agencies/${agencyId}/remove`, { reason: 'Bad' })).status).toBe(422);
    expect(await works()).toBe(200);
    expect((await lead.post(`/agencies/${agencyId}/remove`, { reason })).headers.get('location')).toBe(`/agencies/${agencyId}?done=removed`);
    expect(await works()).toBe(404);
    await deliver();
    expect(env.mailer.lastTo(OWNER, 'F28')!.text).toContain(reason);
    expect(env.mailer.lastTo(ANKIT, 'F29')!.text).toContain(reason);
    expect(await accessRow(id)).toMatchObject({ status: 'ended', endedHow: 'removed' });
    expect(await text(ankit.get(HOME))).not.toContain('Ask a business');

    // Put back, it starts with no clients.
    expect((await lead.post(`/agencies/${agencyId}/restore`, {})).headers.get('location')).toBe(`/agencies/${agencyId}?done=restored`);
    expect(await works()).toBe(404);
    expect((await ankit.get(`${HOME}/ask`)).status).toBe(200);
    expect(await verifyAuditChain(db())).toBeNull();
  });

  it('when the agency’s last owner is erased, and the client hears', async () => {
    const id = await giveAccess(['reports']);
    const mine = await idOf(ANKIT);
    await db().transaction((tx) => leaveAllTeams(tx, mine, env.clock.now));
    await deliver();
    expect(await works()).toBe(404);
    expect(await accessRow(id)).toMatchObject({ status: 'ended', endedHow: 'closed' });
    expect(env.mailer.lastTo(OWNER, 'F27')!.text).toContain('Growthwala Digital closed its workspace');
  });
});
