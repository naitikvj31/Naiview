/** The newsletter (M01): written on the desk, approved by a second person, emailed in batches to members who turned on news. */
import { and, eq, inArray, isNull } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createEventBus, runHousekeeping } from '../../src/app';
import { NEWS_WORDING } from '../../src/modules/identity/domain';
import { users } from '../../src/modules/identity/tables';
import { accountExport, newsAddressOf, newsReaderCount, newsReadersAfter } from '../../src/modules/identity';
import { NEWS, newsHandlers, sendNews, sweepNews } from '../../src/modules/news';
import { issues, sends } from '../../src/modules/news/tables';
import { dataExports } from '../../src/modules/privacy/tables';
import { uuidv7 } from '../../src/platform/crypto';
import { MailUnsure } from '../../src/platform/deps';
import { auditLog, outbox } from '../../src/platform/db/tables';
import { deskBrowser } from '../desk';
import { Browser, makeEnv, ORIGIN, type TestEnv } from '../helpers';

const DAY = 86_400_000;
const ISSUE = {
  month: '2026-12',
  lead: 'Three things changed on NaiView this month.',
  items: 'Compare up to 4 tools side by side.\n\nRead how we check every review before it goes live.\nReviews in Hindi are coming next.',
  path: '/trust/how-we-check',
};

let env: TestEnv;
let vikram: Browser;
let ana: Browser;
let mod: Browser;
let ref = '';

const done = (res: Response) => new URL(res.headers.get('location')!, 'http://x').searchParams.get('done');
const refOf = (res: Response) => new URL(res.headers.get('location')!, 'http://x').hash.slice(1);
const rowOf = async (r: string) => (await env.deps.db.select().from(issues).where(eq(issues.ref, r)))[0]!;
const drain = async () => {
  while ((await createEventBus().drainAll(env.deps)) > 0);
};
const userOf = async (email: string) => (await env.deps.db.select().from(users).where(eq(users.emailHash, await env.deps.keys.hash('email', email))))[0]!;
const sendsOf = (userId: string) => env.deps.db.select().from(sends).where(eq(sends.userId, userId));

async function person(email: string, over: Partial<typeof users.$inferInsert> = {}) {
  const id = uuidv7();
  await env.deps.db.insert(users).values({
    id, emailHash: await env.deps.keys.hash('email', email), emailEnc: await env.deps.keys.encrypt(email), emailDomain: 'example.com', state: 'active', displayName: 'Reader Person', newsletter: true, newsWording: NEWS_WORDING, ...over,
  });
  return id;
}

/** The files in a stored (uncompressed) ZIP, by name. */
function unzip(bytes: Uint8Array): Map<string, Uint8Array> {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const out = new Map<string, Uint8Array>();
  let at = 0;
  while (v.getUint32(at, true) === 0x04034b50) {
    const size = v.getUint32(at + 18, true);
    const nameLen = v.getUint16(at + 26, true);
    const extra = v.getUint16(at + 28, true);
    const name = new TextDecoder().decode(bytes.subarray(at + 30, at + 30 + nameLen));
    const start = at + 30 + nameLen + extra;
    out.set(name, bytes.subarray(start, start + size));
    at = start + size;
  }
  return out;
}

async function codeFor(email: string): Promise<string> {
  return /\b(\d{6})\b/.exec(env.mailer.lastTo(email, 'A23')!.text)![1]!;
}

beforeAll(async () => {
  env = await makeEnv();
  vikram = await deskBrowser(env, 'vikram', 'Vikram Rao', 'trust_lead');
  ana = await deskBrowser(env, 'ana', 'Ana Roy', 'admin');
  mod = await deskBrowser(env, 'meera', 'Meera Iyer', 'moderator');
});
afterAll(() => env.close());

describe('the newsletter on the desk', () => {
  it('is for trust leads and admins, under Growth', async () => {
    expect((await mod.get('/newsletter')).status).toBe(403);
    expect((await mod.post('/newsletter', { ...ISSUE, go: 'ask' })).status).toBe(403);
    const html = await (await vikram.get('/newsletter')).text();
    expect(html).toContain('No issues yet.');
    expect(html).toContain('href="/newsletter"');
    // Last month, this month and next, India time.
    for (const m of ['November 2026', 'December 2026', 'January 2027']) expect(html).toContain(m);
  });

  it('checks the month, the lead line, 1 to 5 short items and a page on NaiView', async () => {
    const bad = await vikram.post('/newsletter', { month: '2026-09', lead: '', items: 'a\nb\nc\nd\ne\nf', path: 'https://elsewhere.example/page', go: 'ask' });
    expect(bad.status).toBe(422);
    const text = await bad.text();
    for (const m of ['Choose the month this issue is for.', 'Write the lead line.', 'Keep it to 5 items.', 'Use a NaiView page: start with /, like /trust/how-we-check, with no spaces.']) expect(text).toContain(m);
    const long = await (await vikram.post('/newsletter', { ...ISSUE, lead: 'x'.repeat(NEWS.leadChars + 1), items: 'y'.repeat(NEWS.itemChars + 1), go: 'ask' })).text();
    expect(long).toContain('Keep it to 110 characters, so the inbox preview shows all of it.');
    expect(long).toContain('Keep each item to 140 characters.');
    for (const path of ['//elsewhere.example', '/trust/how we check', '/go/lnk_SARAL1', '/./go/lnk_SARAL1', '/trust/../go/lnk_SARAL1', '/%67o/lnk_SARAL1']) expect((await vikram.post('/newsletter', { ...ISSUE, path, go: 'ask' })).status).toBe(422);
    expect(await env.deps.db.select().from(issues)).toHaveLength(0);
  });

  it('shows the email as readers get it, and saves nothing', async () => {
    const res = await vikram.post('/newsletter', { ...ISSUE, go: 'preview' });
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain('Subject: NaiView in December 2026');
    expect(html).toContain('WHAT’S NEW IN DECEMBER 2026');
    expect(html).toContain('Read more: http://localhost/trust/how-we-check');
    expect(html).toContain('Reviews in Hindi are coming next.');
    expect(html).toContain(`${ORIGIN}/trust/how-we-check`);
    expect(html).toContain('Unsubscribe');
    // The form keeps what was typed, so asking for approval is one more click.
    expect(html).toContain('value="Three things changed on NaiView this month."');
    expect(await env.deps.db.select().from(issues)).toHaveLength(0);
  });

  it('waits for a second person: never the one who wrote it, not even straight in the database', async () => {
    const res = await vikram.post('/newsletter', { ...ISSUE, go: 'ask' });
    expect(res.status).toBe(303);
    expect(done(res)).toBe('asked');
    ref = refOf(res);
    expect(ref).toMatch(/^NL-[0-9A-Z]{6}$/);
    expect(await rowOf(ref)).toMatchObject({ kind: 'newsletter', status: 'waiting', month: '2026-12', items: ISSUE.items.split('\n').filter(Boolean), path: '/trust/how-we-check', sent: 0 });

    expect(done(await vikram.post(`/newsletter/${ref}/approve`, {}))).toBe('same');
    const mine = await (await vikram.get('/newsletter')).text();
    expect(mine).not.toContain(`Approve ${ref}`);
    expect(mine).toContain(`aria-label="Withdraw ${ref}"`);
    expect(mine).toContain(`See the email for ${ref}`);
    // One issue a month: December is taken while this one waits.
    expect(mine).not.toContain('value="2026-12"');
    const twice = await vikram.post('/newsletter', { ...ISSUE, go: 'ask' });
    expect(twice.status).toBe(422);
    expect(await twice.text()).toContain('December 2026 already has an issue. Withdraw it first, or choose another month.');

    const row = await rowOf(ref);
    await expect(env.deps.db.update(issues).set({ status: 'approved', decidedBy: row.createdBy }).where(eq(issues.id, row.id))).rejects.toThrow();

    const list = await (await ana.get('/approvals')).text();
    expect(list).toContain('Newsletter');
    expect(list).toContain('NaiView in December 2026');
    expect(list).toContain(`href="/newsletter#${ref}"`);
    expect(list).toContain('Sending the newsletter, and publishing a transparency report');

    const ok = await ana.post(`/newsletter/${ref}/approve`, {});
    expect(done(ok)).toBe('approved');
    expect(await rowOf(ref)).toMatchObject({ status: 'approved', queuedAt: null, sent: 0 });
    expect(await (await ana.get('/newsletter?done=approved')).text()).toContain('Approved. The emails start within the hour.');
    expect(done(await vikram.post(`/newsletter/${ref}/withdraw`, {}))).toBe('gone');
    const actions = (await env.deps.db.select({ a: auditLog.action }).from(auditLog).where(eq(auditLog.target, `news:${ref}`))).map((r) => r.a);
    expect(actions).toEqual(['news.written', 'news.approved']);
  });

  it('makes room for another issue once one is withdrawn, and refuses an approval once the month has passed', async () => {
    const first = refOf(await vikram.post('/newsletter', { ...ISSUE, month: '2026-11', go: 'ask' }));
    expect(done(await vikram.post(`/newsletter/${first}/withdraw`, {}))).toBe('withdrawn');
    expect(await rowOf(first)).toMatchObject({ status: 'withdrawn', sent: 0 });
    const again = await vikram.post('/newsletter', { ...ISSUE, month: '2026-11', go: 'ask' });
    expect(done(again)).toBe('asked');
    const late = refOf(again);
    // As if it waited until its month was over.
    await env.deps.db.update(issues).set({ month: '2026-10' }).where(eq(issues.ref, late));
    expect(done(await ana.post(`/newsletter/${late}/approve`, {}))).toBe('late');
    expect(await (await ana.get('/newsletter?done=late')).text()).toContain('Its month has passed. Withdraw it and write one for this month.');
    expect(done(await ana.post(`/newsletter/${late}/withdraw`, {}))).toBe('withdrawn');
  });
});

describe('choosing NaiView news', () => {
  it('is off until a member turns it on in their account, and the choice is logged', async () => {
    const email = env.sample.reviewerEmails[0]!;
    const b = new Browser(env);
    await b.signIn(email);
    const page = await (await b.get('/account')).text();
    expect(page).toContain('Email me NaiView news: a monthly newsletter and our transparency report every six months');
    expect(page).not.toMatch(/id="f-news"[^>]*checked/);
    expect((await userOf(email)).newsletter).toBe(false);
    expect((await b.post('/account/emails', { news: 'yes', replies: 'yes', drafts: 'yes' })).headers.get('location')).toBe('/account#emails');
    const me = await userOf(email);
    expect(me).toMatchObject({ newsletter: true, newsWording: NEWS_WORDING });
    const logs = await env.deps.db.select({ detail: auditLog.detail }).from(auditLog).where(and(eq(auditLog.target, `user:${me.id}`), eq(auditLog.action, 'emails.started')));
    expect(logs.map((l) => l.detail)).toContainEqual({ topic: 'news', via: 'account', wording: NEWS_WORDING });
  });
});

describe('a yes to the old buyer’s guide', () => {
  const old = 'guide@example.com';

  it('isn’t a yes to news: the box starts empty, saving other choices adds no yes, and ticking it does', async () => {
    const id = await person(old, { newsletter: true, newsWording: null });
    const b = new Browser(env);
    await b.signIn(old);
    expect(await (await b.get('/account')).text()).not.toMatch(/id="f-news"[^>]*checked/);
    expect((await accountExport(env.deps, id))!.account.emailChoices.productNews).toBe(false);
    const readers = await newsReaderCount(env.deps.db);
    expect(await newsAddressOf(env.deps, id)).toBeNull();
    expect(await newsReadersAfter(env.deps.db, null, 1000)).not.toContain(id);

    await b.post('/account/emails', { news: 'yes', replies: 'yes' });
    expect(await (await b.get('/account')).text()).toMatch(/id="f-news"[^>]*checked/);
    expect(await newsAddressOf(env.deps, id)).toBe(old);
    expect(await newsReaderCount(env.deps.db)).toBe(readers + 1);
    await b.post('/account/emails', { replies: 'yes' });
    expect(await userOf(old)).toMatchObject({ newsletter: false, newsWording: null });
    // Back to the old yes, so the send below has one to leave out.
    await env.deps.db.update(users).set({ newsletter: true }).where(eq(users.id, id));
  });

  it('nor is an old sign-up form still open when the wording changed', async () => {
    const join = async (email: string, box: Record<string, string>) => {
      const id = await person(email, { newsletter: false, newsWording: null });
      const b = new Browser(env);
      await b.signIn(email);
      await env.deps.db.update(users).set({ state: 'pending_details' }).where(eq(users.id, id));
      expect((await b.post('/account/details', { as: 'member', name: 'Reader Person', display: 'first_initial', terms: 'yes', adult: 'yes', ...box })).status).toBe(303);
      const [log] = await env.deps.db.select({ detail: auditLog.detail }).from(auditLog).where(and(eq(auditLog.target, `user:${id}`), eq(auditLog.action, 'account.created')));
      return { user: await userOf(email), detail: log!.detail };
    };
    const stale = await join('stale-form@example.com', { newsletter: 'yes' });
    expect(stale.user).toMatchObject({ state: 'active', newsletter: false, newsWording: null });
    expect(stale.detail).toEqual({ newsletter: false });
    const fresh = await join('fresh-form@example.com', { news: 'yes' });
    expect(fresh.user).toMatchObject({ state: 'active', newsletter: true, newsWording: NEWS_WORDING });
    expect(fresh.detail).toEqual({ newsletter: true, wording: NEWS_WORDING });
    await env.deps.db.update(users).set({ newsletter: false, newsWording: null }).where(eq(users.id, fresh.user.id));
  });
});

describe('sending M01', () => {
  const left: string[] = [];
  let readers = 0;

  beforeAll(async () => {
    for (let i = 0; i < NEWS.batch + 20; i++) await person(`reader${i}@example.com`);
    left.push(
      (await userOf('guide@example.com')).id,
      await person('suspended@example.com', { state: 'suspended' }),
      await person('banned@example.com', { state: 'banned' }),
      await person('half@example.com', { state: 'pending_details' }),
      await person('leaving@example.com', { deleteAt: new Date(env.clock.now.getTime() + 60 * DAY) }),
      await person('quiet@example.com', { newsletter: false }),
      await person('staffer@example.com', { kind: 'staff' }),
    );
    // The member who turned news on in their account gets it too, and erasing a second one takes their records.
    const b = new Browser(env);
    await b.signIn(env.sample.reviewerEmails[3]!);
    await b.post('/account/emails', { news: 'yes' });
  });

  it('goes in batches to active members with news on, once each, and never to anyone else', async () => {
    const eligible = await env.deps.db
      .select({ id: users.id })
      .from(users)
      .where(and(eq(users.state, 'active'), eq(users.kind, 'member'), eq(users.newsletter, true), eq(users.newsWording, NEWS_WORDING), isNull(users.deleteAt)));
    readers = eligible.length;
    expect(readers).toBe(NEWS.batch + 22);
    expect(await (await vikram.get('/newsletter')).text()).toContain(`Sending, 0 so far`);

    expect((await sendNews(env.deps)).newsEmails).toBe(NEWS.batch);
    expect((await rowOf(ref)).queuedAt).toBeNull();
    expect((await sendNews(env.deps)).newsEmails).toBe(readers - NEWS.batch);
    expect(await rowOf(ref)).toMatchObject({ queued: readers });
    expect((await rowOf(ref)).queuedAt).not.toBeNull();
    expect((await sendNews(env.deps)).newsEmails).toBe(0);
    const queued = await env.deps.db.select({ p: outbox.payload }).from(outbox).where(eq(outbox.topic, 'news.due'));
    expect(queued).toHaveLength(readers);
    expect(new Set(queued.map((q) => (q.p as { to: string }).to))).toEqual(new Set(eligible.map((e) => e.id)));
    expect(queued.some((q) => left.includes((q.p as { to: string }).to))).toBe(false);

    // Someone who stops news, or asks to delete their account, after their batch was queued gets nothing.
    const quit = await userOf('reader0@example.com');
    const going = await userOf('reader1@example.com');
    await env.deps.db.update(users).set({ newsletter: false }).where(eq(users.id, quit.id));
    await env.deps.db.update(users).set({ deleteAt: new Date(env.clock.now.getTime() + 60 * DAY) }).where(eq(users.id, going.id));

    const before = env.mailer.sent.length;
    await drain();
    const m01 = env.mailer.sent.slice(before).filter((m) => m.kind === 'M01');
    expect(m01).toHaveLength(readers - 2);
    expect(new Set(m01.map((m) => m.to)).size).toBe(readers - 2);
    for (const to of ['reader0@example.com', 'reader1@example.com', 'suspended@example.com', 'banned@example.com', 'half@example.com', 'leaving@example.com', 'quiet@example.com', 'staffer@example.com', 'guide@example.com']) {
      expect(m01.some((m) => m.to === to), to).toBe(false);
    }
    const one = env.mailer.lastTo('reader7@example.com', 'M01')!;
    expect(one.subject).toBe('NaiView in December 2026');
    expect(one.text).toContain('Three things changed on NaiView this month.');
    expect(one.text).toContain('Compare up to 4 tools side by side.');
    expect(one.text).toContain(`${ORIGIN}/trust/how-we-check`);
    expect(one.text).toContain('You get this because you asked for NaiView news.');
    expect(one.unsubscribeUrl).toMatch(new RegExp(`^${ORIGIN}/emails/stop/[0-9a-f-]{36}\\.news\\.[0-9a-f]{32}$`));
    expect(env.mailer.lastTo('reader8@example.com', 'M01')!.unsubscribeUrl).not.toBe(one.unsubscribeUrl);

    expect((await rowOf(ref)).sent).toBe(readers - 2);
    expect(await env.deps.db.select().from(sends).where(eq(sends.issueId, (await rowOf(ref)).id))).toHaveLength(readers - 2);
    expect(await (await ana.get('/newsletter')).text()).toContain(`Emailed ${(readers - 2).toLocaleString('en-US')} people`);
  });

  it('sends nothing twice when the outbox runs an email again', async () => {
    const reader = await userOf('reader7@example.com');
    const before = env.mailer.sent.length;
    await newsHandlers['news.due']!(env.deps, { ref, to: reader.id });
    await newsHandlers['news.due']!(env.deps, { ref, to: reader.id });
    expect(env.mailer.sent.length).toBe(before);
    expect((await rowOf(ref)).sent).toBe(readers - 2);
  });

  it('saves the record first: a lost connection never sends twice, and a refusal is tried again', async () => {
    const real = env.deps.mailer;
    const due = (to: string) => newsHandlers['news.due']!(env.deps, { ref, to });
    const sent = (await rowOf(ref)).sent;
    const unsure = await person('unsure@example.com');
    const refused = await person('refused@example.com');
    const seen: number[] = [];
    try {
      // SES took it, but the answer never came.
      env.deps.mailer = {
        send: async (m) => {
          seen.push((await sendsOf(unsure)).length);
          await real.send(m);
          throw new MailUnsure('No answer');
        },
      };
      await due(unsure);
      await due(unsure);
      expect(seen).toEqual([1]);
      expect(await sendsOf(unsure)).toHaveLength(1);

      env.deps.mailer = { send: async () => Promise.reject(new Error('SES refused M01: 429 TooManyRequests')) };
      await expect(due(refused)).rejects.toThrow('SES refused');
      expect(await sendsOf(refused)).toHaveLength(0);
    } finally {
      env.deps.mailer = real;
    }
    await due(refused);
    await due(unsure);
    expect(env.mailer.sent.filter((m) => m.to === 'unsure@example.com')).toHaveLength(1);
    expect(env.mailer.sent.filter((m) => m.to === 'refused@example.com')).toHaveLength(1);
    expect((await rowOf(ref)).sent).toBe(sent + 1);
  });

  it('stops with one click from the email, without signing in', async () => {
    const stop = new URL(env.mailer.lastTo('reader9@example.com', 'M01')!.unsubscribeUrl!).pathname;
    const ask = await new Browser(env).get(stop);
    expect(ask.status).toBe(200);
    expect(await ask.text()).toContain('Stop NaiView news?');
    expect((await userOf('reader9@example.com')).newsletter).toBe(true);
    // A mail provider's one-click POST: no session, no Origin, no CSRF cookie.
    const res = await env.app.request(`${ORIGIN}${stop}`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: 'List-Unsubscribe=One-Click' });
    expect(res.status).toBe(200);
    expect(await res.text()).toContain('We won’t send you NaiView news.');
    expect((await userOf('reader9@example.com')).newsletter).toBe(false);
  });
});

describe('the records of who got it', () => {
  const email = () => env.sample.reviewerEmails[0]!;

  it('are in the data download, with the news choice', async () => {
    const b = new Browser(env);
    await b.signIn(email());
    const res = await b.post('/account/privacy/download', [['part', 'account']]);
    const confirm = res.headers.get('location')!;
    expect(confirm).toMatch(/^\/account\/privacy\/confirm\//);
    expect((await b.post(confirm, { code: await codeFor(email()) })).status).toBe(303);
    await drain();
    const me = await userOf(email());
    const [copy] = await env.deps.db.select().from(dataExports).where(eq(dataExports.userId, me.id));
    const files = unzip(new Uint8Array(await (await b.get(`/account/privacy/copies/${copy!.id}`)).arrayBuffer()));
    const text = (name: string) => new TextDecoder().decode(files.get(name));
    expect(JSON.parse(text('news-emails.json'))).toEqual([{ email: 'NaiView in December 2026', sentAt: expect.any(String) }]);
    expect(JSON.parse(text('account.json')).emailChoices.productNews).toBe(true);
    expect(text('README.txt')).toContain('news-emails.json: the NaiView news emails we sent you in the last 30 days');
  });

  it('go with the account, and the rest after 30 days', async () => {
    const leaver = env.sample.reviewerEmails[3]!;
    const b = new Browser(env);
    await b.signIn(leaver);
    const asked = await b.post('/account/privacy/delete', { keep: 'keep', word: 'DELETE' });
    await b.post(asked.headers.get('location')!, { code: await codeFor(leaver) });
    const gone = (await userOf(leaver)).id;
    const stays = (await userOf('reader7@example.com')).id;
    expect(await sendsOf(gone)).toHaveLength(1);
    const all = (await env.deps.db.select().from(sends)).length;

    expect((await sweepNews(env.deps)).newsSends).toBe(0);
    env.clock.advance(30 * DAY + 3_600_000);
    try {
      // Two records look new, so only the erasure can take the leaver's, and the sweep leaves the other.
      await env.deps.db.update(sends).set({ sentAt: env.clock.now }).where(inArray(sends.userId, [gone, stays]));
      const counts = await runHousekeeping(env.deps);
      expect(counts.erased).toBe(1);
      expect(counts.newsSends).toBe(all - 2);
      expect(await sendsOf(gone)).toHaveLength(0);
      expect(await sendsOf(stays)).toHaveLength(1);
    } finally {
      env.clock.advance(-(30 * DAY + 3_600_000));
    }
  });
});
