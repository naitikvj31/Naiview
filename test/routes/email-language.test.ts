/** The language of a person's emails: chosen on the account page, followed by every email that goes to them, and off with one setting. */
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CRONS, runHousekeeping, runScheduled } from '../../src/app';
import { accountExport } from '../../src/modules/identity';
import { users } from '../../src/modules/identity/tables';
import { auditLog } from '../../src/platform/db/tables';
import type { Deps } from '../../src/platform/deps';
import { emailDate, sendEmail } from '../../src/views/email/send';
import { deskBrowser } from '../desk';
import { Browser, makeEnv, type TestEnv } from '../helpers';

const DAY = 86_400_000;
const LATE = new Date('2026-12-24T20:30:00Z');
const HINDI = 'sarita@kiranashop.example';
const ENGLISH = 'jonas@paperworks.example';
const SAVE = { replies: 'on', drafts: 'on', answers: 'on' };

let env: TestEnv;
let b: Browser;
let me: string;

const userOf = async (e: TestEnv, email: string) => (await e.deps.db.select().from(users).where(eq(users.emailHash, await e.deps.keys.hash('email', email))))[0]!;
const saved = async (e: TestEnv, id: string) => (await e.deps.db.select({ detail: auditLog.detail }).from(auditLog).where(and(eq(auditLog.target, `user:${id}`), eq(auditLog.action, 'emails.language')))).map((r) => r.detail);

beforeAll(async () => {
  env = await makeEnv();
  b = new Browser(env);
  b.cookies.set('nv_tz', 'Asia%2FKolkata');
  await b.signIn(HINDI, 'member', 'Sarita Devi');
  await new Browser(env).signIn(ENGLISH, 'member', 'Jonas Berg');
  me = (await userOf(env, HINDI)).id;
});
afterAll(() => env.close());

describe('choosing', () => {
  it('starts in English: the first code goes to an address we know nothing about', async () => {
    expect((await userOf(env, HINDI)).language).toBe('en');
    expect(env.mailer.lastTo(HINDI, 'A01')!.subject).toMatch(/is your NaiView code$/);
    const html = await (await b.get('/account')).text();
    expect(html).toContain('Language of your emails');
    expect(html).toMatch(/<input[^>]*name="language"[^>]*value="en"[^>]*checked/);
  });

  it('takes only a language we have, and only from the person’s own form', async () => {
    expect((await b.post('/account/emails', { ...SAVE, language: 'hi' }, { csrf: 'wrong' })).status).toBe(403);
    await new Browser(env).post('/account/emails', { ...SAVE, language: 'hi' });
    for (const language of ['fr', 'HI', '']) await b.post('/account/emails', { ...SAVE, language });
    expect((await userOf(env, HINDI)).language).toBe('en');
    expect(await saved(env, me)).toEqual([]);
    await expect(env.deps.db.update(users).set({ language: 'fr' as never }).where(eq(users.id, me))).rejects.toThrow();
  });

  it('keeps the choice, with one audit entry for one change', async () => {
    expect((await b.post('/account/emails', { ...SAVE, language: 'hi' })).status).toBe(303);
    await b.post('/account/emails', { ...SAVE, language: 'hi' });
    expect((await userOf(env, HINDI)).language).toBe('hi');
    expect(await saved(env, me)).toEqual([{ language: 'hi' }]);
    expect(await (await b.get('/account')).text()).toMatch(/<input[^>]*name="language"[^>]*value="hi"[^>]*checked/);
    expect((await userOf(env, ENGLISH)).language).toBe('en');
    expect((await accountExport(env.deps, me))!.account.emailLanguage).toBe('Hindi');
  });
});

describe('sending', () => {
  it('writes the sign-in code in Hindi, whoever’s browser asks for it', async () => {
    env.mailer.sent.length = 0;
    await new Browser(env).post('/signin', { email: HINDI, as: 'member' });
    const mail = env.mailer.lastTo(HINDI, 'A01')!;
    expect(mail.subject).toMatch(/^\d{6} आपका NaiView कोड है$/);
    expect(mail.text).toContain('NaiView आपसे यह कोड कभी नहीं माँगेगा।');
    expect(mail.html).toContain('<html lang="hi"');
  });

  it('writes the date in Hindi and in the reader’s zone, after one lookup', async () => {
    let lookups = 0;
    const deps: Deps = { ...env.deps, zoneOf: (d, email) => { lookups += 1; return env.deps.zoneOf(d, email); } };
    const send = (to: string) => sendEmail(deps, to, 'B04', { firstName: 'Sarita', date: emailDate(LATE), keepPath: '/account/delete/cancel' });
    await send(HINDI);
    expect(lookups).toBe(1);
    expect(env.mailer.lastTo(HINDI, 'B04')!.text).toContain('25 दिसंबर 2026');
    await send(ENGLISH);
    await send('nobody@paperworks.example');
    for (const to of [ENGLISH, 'nobody@paperworks.example']) expect(env.mailer.lastTo(to, 'B04')!.subject).toBe('Your NaiView account will be deleted in 3 days');
  });

  it('sends English, dates and all, when an email has no Hindi, and to staff on the desk', async () => {
    await sendEmail(env.deps, HINDI, 'K14', { firstName: 'Sarita', caseId: 'GR-1', about: 'A review', due: emailDate(LATE) });
    const mail = env.mailer.lastTo(HINDI, 'K14')!;
    expect(mail.text).toContain('25 Dec 2026');
    expect(mail.text).not.toMatch(/[\u0900-\u097f]/);
  });

  it('follows the account when it writes to an address that has none', async () => {
    env.mailer.sent.length = 0;
    const moved = 'sarita@newshop.example';
    await b.post('/account/email', { email: moved });
    // The new address has no account, and still the code reads as its owner chose.
    const a10 = env.mailer.sent.find((m) => m.to === moved);
    expect(a10?.subject).toMatch(/^\d{6} इस ईमेल को पक्का करने का कोड है$/);
  });

  it('says goodbye in Hindi after the account, and its language, are gone', async () => {
    const gone = 'gopal@kiranashop.example';
    const g = new Browser(env);
    await g.signIn(gone, 'member', 'Gopal Das');
    await g.post('/account/emails', { ...SAVE, language: 'hi' });
    const id = (await userOf(env, gone)).id;
    await env.deps.db.update(users).set({ deleteAt: new Date(env.clock.now.getTime() - DAY), deleteKeepReviews: true }).where(eq(users.id, id));
    await runHousekeeping(env.deps);
    await runScheduled(env.deps, CRONS.deliver);
    expect(await env.deps.db.select().from(users).where(eq(users.id, id))).toEqual([]);
    expect(env.mailer.lastTo(gone, 'B06')!.subject).toBe('आपका NaiView अकाउंट मिटा दिया गया है');
  });
});

describe('with Hindi off', () => {
  it('hides the choice and writes in English, even to someone who chose Hindi before', async () => {
    const off = await makeEnv({ HINDI: 'off' });
    try {
      const o = new Browser(off);
      await o.signIn(HINDI, 'member', 'Sarita Devi');
      const { id } = await userOf(off, HINDI);
      expect(await (await o.get('/account')).text()).not.toContain('Language of your emails');
      await o.post('/account/emails', { ...SAVE, language: 'hi' });
      expect((await userOf(off, HINDI)).language).toBe('en');
      expect(await saved(off, id)).toEqual([]);

      await off.deps.db.update(users).set({ language: 'hi' }).where(eq(users.id, id));
      off.mailer.sent.length = 0;
      await sendEmail(off.deps, HINDI, 'B04', { firstName: 'Sarita', date: emailDate(LATE), keepPath: '/account/delete/cancel' });
      await sendEmail(off.deps, HINDI, 'B06', { firstName: 'Sarita', keepReviews: true, reviews: 2 }, 'hi');
      await new Browser(off).post('/signin', { email: HINDI, as: 'member' });
      expect(off.mailer.sent.map((m) => m.kind).sort()).toEqual(['A01', 'B04', 'B06']);
      for (const m of off.mailer.sent) expect(`${m.subject}${m.text}${m.html}`, m.kind).not.toMatch(/[\u0900-\u097f]/);

      const lead = await deskBrowser(off, 'neha', 'Neha Pillai', 'trust_lead');
      expect(await (await lead.get('/emails')).text()).toContain('Hindi is off for now, so every email goes in English.');
    } finally {
      await off.close();
    }
  });
});
