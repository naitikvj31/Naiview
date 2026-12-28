/**
 * Locks are taken in one order: accounts, then reviews, then the audit log. The test database has one connection, so two
 * transactions can't meet in it; instead a trigger notes, at each audit entry, whether the account is already held.
 */
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fileLockAppeal } from '../../src/modules/identity/appeals';
import { unlockAccount } from '../../src/modules/identity';
import { accountAppeals, users } from '../../src/modules/identity/tables';
import { sweepPrivacy } from '../../src/modules/privacy';
import { listings } from '../../src/modules/catalog/tables';
import { blockedDomains } from '../../src/modules/commerce/tables';
import { reviews } from '../../src/modules/reviews/tables';
import { uuidv7 } from '../../src/platform/crypto';
import type { Db } from '../../src/platform/db/client';
import { deskBrowser } from '../desk';
import { Browser, makeEnv, type TestEnv } from '../helpers';

const NET = 'f'.repeat(64);
const DAY = 86_400_000;
let env: TestEnv;
const people: { id: string; b: Browser }[] = [];

beforeAll(async () => {
  env = await makeEnv();
  for (const [i, name] of ['Order One', 'Order Two', 'Order Three'].entries()) {
    const email = `order${i}@locktest.example`;
    const b = new Browser(env);
    await b.signIn(email, 'member', name);
    const [u] = await env.deps.db.select({ id: users.id }).from(users).where(eq(users.emailHash, await env.deps.keys.hash('email', email)));
    people.push({ id: u!.id, b });
  }
  // A row this transaction has locked or changed carries its id in xmax or xmin.
  await env.deps.db.execute(sql`create table public.held (action text, held boolean)`);
  await env.deps.db.execute(sql.raw(`create function public.note_held() returns trigger language plpgsql as $$ begin
    insert into public.held select new.action, bool_and(pg_current_xact_id()::xid in (u.xmax, u.xmin)) from identity.users u
      where u.id::text = any (string_to_array(current_setting('test.accounts', true), ','));
    return new; end $$`));
  await env.deps.db.execute(sql`create trigger note_held after insert on platform.audit_log for each row execute function public.note_held()`);
});
afterAll(() => env.close());

const watch = async (ids: string[]) => {
  await env.deps.db.execute(sql`delete from public.held`);
  await env.deps.db.execute(sql.raw(`set test.accounts = '${ids.join(',')}'`));
};
const held = async () => ((await env.deps.db.execute(sql`select action, held from public.held`)) as unknown as { rows: { action: string; held: boolean }[] }).rows;

/** The database, with something else happening just before the first transaction starts. */
function racing(before: () => Promise<unknown>): Db {
  let done = false;
  return new Proxy(env.deps.db, {
    get(t, k) {
      if (k !== 'transaction') return Reflect.get(t, k, t) as unknown;
      return async (...a: Parameters<Db['transaction']>) => {
        if (!done) {
          done = true;
          await before();
        }
        return t.transaction(...a);
      };
    },
  });
}

describe('lock order', () => {
  it('holds a ring’s accounts before taking down its reviews writes to the audit log', async () => {
    const [l] = await env.deps.db.select().from(listings).where(eq(listings.slug, 'patang-crm'));
    const [base] = await env.deps.db.select().from(reviews).where(eq(reviews.listingId, l!.id)).limit(1);
    const at = new Date(env.clock.now.getTime() - DAY);
    for (const p of people) {
      const id = uuidv7();
      await env.deps.db.insert(reviews).values({ ...base!, id, publicId: id.replace(/-/g, '').slice(-8), authorId: p.id, status: 'published', rating: 5, ipPrefixHash: NET, deviceHash: null, createdAt: at, publishedAt: at, publicNote: null });
    }
    const asker = await deskBrowser(env, 'meera', 'Meera Rao', 'senior_moderator');
    const lead = await deskBrowser(env, 'neha', 'Neha Pillai', 'trust_lead');
    const page = `/clusters/network/${NET}`;
    await asker.post(`${page}/ring`, { lock: 'yes', takeDown: 'yes', ringNote: 'Three new accounts, one office network, five stars for one product.' });
    await watch(people.map((p) => p.id));
    expect((await lead.post(`${page}/ring/approve`, {})).headers.get('location')).toBe(`${page}?done=approved`);
    const rows = await held();
    expect(rows.map((r) => r.action)).toEqual(['review.decided', 'review.decided', 'review.decided', 'account.locked', 'account.locked', 'account.locked', 'trust.ring_approved']);
    expect(rows.every((r) => r.held)).toBe(true);
  });

  it('holds the account before a confirmed change writes to the audit log', async () => {
    const b = new Browser(env);
    await b.signIn('confirm@locktest.example', 'member', 'Order Four');
    const [u] = await env.deps.db.select().from(users).where(eq(users.emailHash, await env.deps.keys.hash('email', 'confirm@locktest.example')));
    const asked = await b.post('/account/privacy/delete', { keep: 'keep', word: 'DELETE' });
    const code = /\b(\d{6})\b/.exec(env.mailer.lastTo('confirm@locktest.example', 'A23')!.text)![1]!;
    await watch([u!.id]);
    expect((await b.post(asked.headers.get('location')!, { code })).headers.get('location')).toBe('/account/privacy?done=delete');
    expect(await held()).toEqual([{ action: 'confirm.passed', held: true }, { action: 'account.delete_scheduled', held: true }]);
  });
});

describe('checks made with the account locked', () => {
  it('refuses an appeal when the account is unlocked just before it is saved', async () => {
    const id = people[0]!.id;
    const text = 'Those reviews came from our shared office laptop, and I can send invoices.';
    const db = racing(() => unlockAccount(env.deps, { userId: id, by: uuidv7(), reason: 'Locked by mistake' }));
    expect(await fileLockAppeal({ ...env.deps, db }, id, text)).toEqual({ kind: 'closed' });
    expect(await env.deps.db.select().from(accountAppeals).where(eq(accountAppeals.userId, id))).toEqual([]);
  });

  it('keeps an account whose owner chose to just before the erasure', async () => {
    const [u] = await env.deps.db.select().from(users).where(eq(users.emailHash, await env.deps.keys.hash('email', 'confirm@locktest.example')));
    env.clock.advance(31 * DAY);
    const db = racing(() => env.deps.db.update(users).set({ deleteAt: null }).where(eq(users.id, u!.id)));
    expect((await sweepPrivacy({ ...env.deps, db })).erased).toBe(0);
    expect(await env.deps.db.select().from(users).where(eq(users.id, u!.id))).toHaveLength(1);
  });
});

describe('a blocked domain', () => {
  it('needs two different people, in the database', async () => {
    const [a, b] = [uuidv7(), uuidv7()];
    const add = (requestedBy: string | null, approvedBy: string | null) => env.deps.db.insert(blockedDomains).values({ domain: 'phish.example', reason: 'Copies a sign-in page', requestedBy, approvedBy });
    await expect(add(a, null)).rejects.toThrow();
    await expect(add(null, b)).rejects.toThrow();
    await expect(add(a, a)).rejects.toThrow();
    await add(a, b);
  });
});
