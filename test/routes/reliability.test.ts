/** Reliability (Q05): queues without what they hold, one careful retry, scheduled jobs, and server errors that cost little to count. */
import { desc, eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { CRONS, createEventBus, runHousekeeping, runScheduled } from '../../src/app';
import { uuidv7 } from '../../src/platform/crypto';
import { recordRun } from '../../src/platform/cron-log';
import { auditLog, cronJobs, cronRuns, errorHours, errorRefs, outbox } from '../../src/platform/db/tables';
import { MailUnsure } from '../../src/platform/deps';
import { EventBus } from '../../src/platform/events';
import { mustRun, queueState } from '../../src/platform/queue';
import { recordServerError, SERVER_ERRORS } from '../../src/platform/server-errors';
import { deskBrowser } from '../desk';
import { Browser, makeEnv, type TestEnv } from '../helpers';

const MIN = 60_000;
const DAY = 86_400_000;
let env: TestEnv;
let admin: Browser;
let lead: Browser;

beforeAll(async () => {
  env = await makeEnv();
  admin = await deskBrowser(env, 'relia', 'Relia Admin', 'admin');
  lead = await deskBrowser(env, 'lead', 'Lead Person', 'trust_lead');
});
afterAll(() => env.close());
beforeEach(async () => {
  for (const t of [outbox, cronJobs, cronRuns, errorHours, errorRefs]) await env.deps.db.delete(t);
});

const page = async (path = '/reliability', b = admin) => (await b.get(path)).text();
const auditOf = async (action: string) => env.deps.db.select().from(auditLog).where(eq(auditLog.action, action)).orderBy(desc(auditLog.seq));

async function stop(topic: string, o: { mailSent?: number | null; lastError?: string; payload?: Record<string, unknown>; handled?: number } = {}) {
  const id = uuidv7();
  await env.deps.db.insert(outbox).values({ id, topic, payload: o.payload ?? {}, createdAt: env.clock.now, attempts: 8, handled: o.handled ?? 0, mailSent: o.mailSent === undefined ? 0 : o.mailSent, lastError: o.lastError ?? 'boom' });
  return id;
}
const row = async (id: string) => (await env.deps.db.select().from(outbox).where(eq(outbox.id, id)))[0];

describe('who sees it', () => {
  it('is for admins only', async () => {
    const id = await stop('test.role');
    expect((await admin.get('/reliability')).status).toBe(200);
    const refused = await lead.get('/reliability');
    expect(refused.status).toBeGreaterThanOrEqual(400);
    for (const path of ['/reliability/lookup', '/reliability/events/test.role/retry', `/reliability/events/test.role/${id}/retry`, `/reliability/events/test.role/${id}/drop`]) {
      expect((await lead.post(path, { note: 'long enough note' })).status, path).toBe(refused.status);
      expect((await admin.post(path, { note: 'long enough note' }, { csrf: null })).status, path).toBe(403);
    }
    expect((await row(id))!.attempts).toBe(8);
    expect(await page('/', lead)).not.toContain('href="/reliability"');
  });
});

describe('queues', () => {
  it('counts by topic and never shows what an event holds', async () => {
    await stop('test.private', { payload: { body: 'Secret words', to: 'asha@riverbend.example' }, lastError: 'No inbox for asha@riverbend.example "Asha Rao"' });
    await env.deps.db.insert(outbox).values({ id: uuidv7(), topic: 'test.waits', payload: {}, createdAt: env.clock.now, attempts: 2, lastError: 'Failed query: insert\nparams: Asha Rao' });
    const q = await queueState(env.deps.db);
    expect(q).toMatchObject({ waiting: 1, retrying: 1, stopped: 1 });
    for (const html of [await page(), await page('/reliability/events/test.private')]) {
      expect(html).toContain('No inbox for [email] [value]');
      expect(html).not.toMatch(/Secret words|riverbend|Asha Rao/);
    }
    expect(await page()).toContain('Last error: Database error');
  });

  it('notes the emails a failed step had sent, and forgets them once it moves on', async () => {
    let fail: Error | null = new MailUnsure('No answer');
    const mail = { to: 'a@riverbend.example', from: 'x', subject: 's', text: 't', html: 'h', kind: 'T1' };
    const deps = { ...env.deps, mailer: { send: async () => void (fail && (() => { throw fail; })()) } };
    let second = false;
    const bus = new EventBus()
      .on('test.mail', async (d) => d.mailer.send(mail))
      .on('test.mail', async () => {
        if (!second) throw new Error('second step');
      });
    const id = uuidv7();
    await env.deps.db.insert(outbox).values({ id, topic: 'test.mail', payload: {}, createdAt: env.clock.now });
    await bus.drain(deps);
    expect(await row(id)).toMatchObject({ handled: 0, mailSent: 1 });
    // A clean refusal now doesn't undo that the first try may have gone.
    fail = new Error('refused');
    await bus.drain(deps);
    expect(await row(id)).toMatchObject({ handled: 0, mailSent: 1 });
    fail = null;
    await bus.drain(deps);
    expect(await row(id)).toMatchObject({ handled: 1, mailSent: 0 });
    second = true;
    await bus.drain(deps);
    expect((await row(id))!.sentAt).not.toBeNull();
  });

  it('tries one event once more, and asks first when an email may repeat', async () => {
    const safe = await stop('test.none');
    const risky = await stop('test.none', { mailSent: 2 });
    const unknown = await stop('test.none', { mailSent: null });
    const html = await page('/reliability/events/test.none');
    expect(html).toContain('2 events may send an email twice');
    expect(html.match(/May email twice/g)).toHaveLength(2);

    expect((await admin.post(`/reliability/events/test.none/${risky}/retry`, {})).headers.get('location')).toContain('done=repeat');
    expect((await row(risky))!.attempts).toBe(8);
    expect((await admin.post(`/reliability/events/test.none/${safe}/retry`, {})).headers.get('location')).toContain('done=tried&n=1');
    expect((await row(safe))!.sentAt).not.toBeNull();
    expect((await admin.post(`/reliability/events/test.none/${safe}/retry`, {})).headers.get('location')).toContain('done=gone');
    expect((await auditOf('reliability.event_retried'))[0]).toMatchObject({ target: `event:${safe}`, detail: { topic: 'test.none', mayRepeat: false } });

    // The whole topic: without the tick, those that may repeat stay.
    expect((await admin.post('/reliability/events/test.none/retry', {})).headers.get('location')).toContain('n=0');
    expect((await admin.post('/reliability/events/test.none/retry', { repeat: 'yes' })).headers.get('location')).toContain('n=2');
    expect((await row(unknown))!.sentAt).not.toBeNull();
    expect((await auditOf('reliability.topic_retried'))[0]!.detail).toEqual({ events: 2, mayRepeat: 2 });
  });

  it('gives a retry one try, not eight', async () => {
    const id = await stop('test.breaks');
    await env.deps.db.update(outbox).set({ attempts: 7 }).where(eq(outbox.id, id));
    let runs = 0;
    const bus = new EventBus().on('test.breaks', async () => {
      runs++;
      throw new Error('still down');
    });
    await bus.drainAll(env.deps);
    await bus.drainAll(env.deps);
    expect(runs).toBe(1);
    expect(await row(id)).toMatchObject({ attempts: 8, lastError: 'still down' });
  });

  it('doesn’t warn about the news, whose handler never emails anyone twice', async () => {
    const id = await stop('news.due', { mailSent: 1, payload: { ref: 'NW-NONE', to: uuidv7() } });
    expect(await page('/reliability/events/news.due')).not.toContain('email twice');
    expect((await admin.post(`/reliability/events/news.due/${id}/retry`, {})).headers.get('location')).toContain('done=tried');
  });

  it('drops one with a note, but never an event that deletes a file', async () => {
    const id = await stop('test.drop', { payload: { body: 'Secret words' } });
    const path = `/reliability/events/test.drop/${id}/drop`;
    for (const note of ['short', 'write to asha@riverbend.example']) expect((await admin.post(path, { note })).status).toBe(422);
    expect(await row(id)).toBeDefined();
    expect((await admin.post(path, { note: 'The business has closed' })).headers.get('location')).toContain('done=dropped');
    expect(await row(id)).toBeUndefined();
    const [entry] = await auditOf('reliability.event_dropped');
    expect(entry!.detail).toEqual({ topic: 'test.drop', from: env.clock.now.toISOString(), note: 'The business has closed' });

    const file = await stop('proof.dropped', { payload: { storeKey: 'k' } });
    expect(await page('/reliability/events/proof.dropped')).toContain('It deletes a private file.');
    expect((await admin.post(`/reliability/events/proof.dropped/${file}/drop`, { note: 'The business has closed' })).status).toBe(404);
    expect(await row(file)).toBeDefined();
  });

  it('answers 404 for a topic with nothing stopped', async () => {
    expect((await admin.get('/reliability/events/test.nothing')).status).toBe(404);
    expect((await admin.get('/reliability/events/%3Cb%3E')).status).toBe(404);
  });
});

describe('scheduled jobs', () => {
  it('records both jobs through the same function the Worker and Node call', async () => {
    await env.deps.db.insert(outbox).values({ id: uuidv7(), topic: 'test.event', payload: {}, createdAt: env.clock.now });
    await runScheduled(env.deps, CRONS.deliver);
    await runScheduled(env.deps, CRONS.housekeeping);
    const jobs = await env.deps.db.select().from(cronJobs).orderBy(cronJobs.job);
    expect(jobs.map((j) => [j.job, !!j.okAt, j.failedAt])).toEqual([['deliver', true, null], ['housekeeping', true, null]]);
    expect(jobs[0]!.note).toBe('Events delivered: 1');
    expect(await page()).toContain('2 of 2');
    expect(await page('/my-work')).not.toContain('Scheduled job');
  });

  it('keeps the last failure without what it quoted, and still throws', async () => {
    await expect(recordRun(env.deps, 'housekeeping', async () => { throw new Error('No inbox for asha@riverbend.example'); })).rejects.toThrow();
    const [job] = await env.deps.db.select().from(cronJobs);
    expect(job).toMatchObject({ lastError: 'No inbox for [email]', okAt: null });
    expect(await page('/my-work')).toContain('Scheduled job failed: Housekeeping');
    env.clock.advance(1000);
    await recordRun(env.deps, 'housekeeping', async () => ({ note: 'fine' }));
    expect(await page('/my-work')).not.toContain('Scheduled job failed');
    expect(await page()).toContain('No inbox for [email]');
  });

  it('marks a run that never finished', async () => {
    await env.deps.db.insert(cronJobs).values({ job: 'deliver', firstAt: env.clock.now, startedAt: env.clock.now });
    env.clock.advance(5 * MIN);
    await recordRun(env.deps, 'deliver', async () => ({ note: 'fine' }));
    expect((await env.deps.db.select().from(cronJobs))[0]!.lastError).toBe('Started but never finished');
  });

  it('warns when a job is late, also one that never ran', async () => {
    await runScheduled(env.deps, CRONS.deliver);
    expect(await page('/my-work')).not.toContain('Scheduled job late');
    env.clock.advance(16 * MIN);
    expect(await page('/my-work')).toContain('Scheduled job late: Deliver events and email');
    // Set back rather than waited for: staff are signed out after a quiet half hour.
    await env.deps.db.update(cronJobs).set({ firstAt: new Date(env.clock.now.getTime() - 130 * MIN) });
    await runScheduled(env.deps, CRONS.deliver);
    const html = await page('/my-work');
    expect(html).toContain('Scheduled job late: Housekeeping');
    expect(html).not.toContain('Scheduled job late: Deliver');
  });

  it('runs even when it can’t be recorded', async () => {
    let ran = false;
    const broken = new Proxy(env.deps.db, { get: (t, k) => (k === 'insert' || k === 'update' ? () => { throw new Error('down'); } : Reflect.get(t, k)) });
    await recordRun({ ...env.deps, db: broken }, 'deliver', async () => {
      ran = true;
      return { note: 'fine' };
    });
    expect(ran).toBe(true);
  });
});

describe('server errors', () => {
  /** Breaks one page the way a bad release would. */
  async function broken<T>(work: () => Promise<T>): Promise<T> {
    await env.deps.db.execute(sql`alter table catalog.listings rename to listings_away`);
    try {
      return await work();
    } finally {
      await env.deps.db.execute(sql`alter table catalog.listings_away rename to listings`);
    }
  }

  it('counts by route pattern and finds the reference people see', async () => {
    env.logs.length = 0;
    const res = await broken(() => new Browser(env).get('/products/asha-rao-secret/reviews'));
    expect(res.status).toBe(500);
    const ref = /NV-[\w-]+/.exec(await res.text())![0];
    const [hour] = await env.deps.db.select().from(errorHours);
    expect(hour).toMatchObject({ site: 'site', route: 'GET /products/:slug/reviews', count: 1, lastError: 'Database error 42P01' });
    expect(JSON.stringify(env.logs)).not.toContain('asha-rao-secret');

    const found = await (await admin.post('/reliability/lookup', { ref })).text();
    expect(found).toContain('Website: GET /products/:slug/reviews');
    expect((await auditOf('reliability.looked_up'))[0]).toMatchObject({ target: `error:${ref.slice(3)}`, detail: { found: true } });
    expect(await (await admin.post('/reliability/lookup', { ref: 'NV-0000000000zz' })).text()).toContain('No server error has that reference');
    expect((await admin.post('/reliability/lookup', { ref: '<b>' })).status).toBe(422);
  });

  it('writes a handful of times in a flood, and loses no count', async () => {
    env.clock.advance(MIN);
    let writes = 0;
    const db = new Proxy(env.deps.db, { get: (t, k) => { if (k === 'insert') writes++; return Reflect.get(t, k); } });
    const deps = { ...env.deps, db };
    const fail = (i: number) => recordServerError(deps, { ref: `flood${i}xxxx`, site: 'site', route: 'GET /flood', err: new Error('x') });
    for (let i = 0; i < 1000; i++) await fail(i);
    expect(writes).toBeLessThanOrEqual(2 * SERVER_ERRORS.writesPerRoute);
    env.clock.advance(MIN);
    await fail(1000);
    const [hour] = await env.deps.db.select().from(errorHours).where(eq(errorHours.route, 'GET /flood'));
    expect(hour!.count).toBe(1001);
    expect((await env.deps.db.select().from(errorRefs)).length).toBeLessThanOrEqual(SERVER_ERRORS.refsAnHour);
    expect(await page('/my-work')).toContain('1,001 server errors in the last 2 hours');
  });

  it('never fails the request when it can’t be recorded', async () => {
    env.clock.advance(MIN);
    await env.deps.db.execute(sql`alter table platform.error_hours rename to error_hours_away`);
    const res = await broken(() => new Browser(env).get('/products/patang-crm/reviews'));
    await env.deps.db.execute(sql`alter table platform.error_hours_away rename to error_hours`);
    expect(res.status).toBe(500);
    expect(await res.text()).toContain('Something went wrong on our side');
  });
});

it('housekeeping forgets errors after 30 days and job runs after 7', async () => {
  const at = (days: number) => new Date(env.clock.now.getTime() - days * DAY);
  for (const days of [29, 31]) {
    await env.deps.db.insert(errorRefs).values({ ref: `old-ref-${days}`, site: 'site', route: 'GET /', error: 'x', at: at(days) });
    await env.deps.db.insert(errorHours).values({ hour: at(days), site: 'site', route: 'GET /', count: 1, lastError: 'x', firstAt: at(days), lastAt: at(days) });
  }
  for (const days of [6, 8]) await env.deps.db.insert(cronRuns).values({ id: uuidv7(), job: 'deliver', startedAt: at(days), ms: 1, ok: true, note: '' });
  expect(await runHousekeeping(env.deps)).toMatchObject({ jobRuns: 1, serverErrors: 2 });
  expect((await env.deps.db.select().from(errorRefs)).map((r) => r.ref)).toEqual(['old-ref-29']);
});

it('keeps every file deletion in the queue',  () => {
  // By name: every topic that only deletes a file ends in "dropped".
  const topics = [...(createEventBus() as unknown as { handlers: Map<string, unknown> }).handlers.keys()];
  const drops = topics.filter((t) => /(^|[._])dropped$/.test(t));
  expect(drops.length).toBeGreaterThanOrEqual(5);
  expect(drops.filter((t) => !mustRun(t))).toEqual([]);
});
