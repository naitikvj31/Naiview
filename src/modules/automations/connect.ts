/** The two connections to a business's own system: the webhook we call, and the key it sends orders with. */
import { and, eq, lt, lte } from 'drizzle-orm';
import { randomToken, uuidv7 } from '../../platform/crypto';
import type { Db } from '../../platform/db/client';
import type { Deps } from '../../platform/deps';
import { audit, hitLimit } from '../../platform/store';
import { checkHookUrl, ownHosts } from '../../platform/webhooks';
import { type ListingRow, listingsByIds, listingsOfVendor } from '../catalog';
import { teamReplacedAt } from '../vendors';
import { AUTO } from './domain';
import { callHook, cancelWaiting, hookWords } from './runs';
import { automations, hooks, orderKeys } from './tables';

const HOUR = 3_600_000;

export type HookRow = typeof hooks.$inferSelect;
export type KeyRow = typeof orderKeys.$inferSelect;
/** A page of a claimed listing, and who is changing it. */
export interface By {
  listing: ListingRow;
  userId: string;
}

const keyOf = (deps: Pick<Deps, 'keys'>, key: string) => deps.keys.hash('order-key', key);

// A page that changed teams keeps the last team's rows until housekeeping. They never count as the new team's.
export async function hookFor(db: Db, l: ListingRow): Promise<HookRow | undefined> {
  const [h] = l.vendorId ? await db.select().from(hooks).where(and(eq(hooks.listingId, l.id), eq(hooks.vendorId, l.vendorId))) : [];
  return h;
}
export async function keyFor(db: Db, l: ListingRow): Promise<KeyRow | undefined> {
  const [k] = l.vendorId ? await db.select().from(orderKeys).where(and(eq(orderKeys.listingId, l.id), eq(orderKeys.vendorId, l.vendorId))) : [];
  return k;
}

const note = (tx: Db, by: By, action: string, now: Date, detail?: Record<string, unknown>) =>
  audit(tx, { actorId: by.userId, actorKind: 'user', action: `automation.${action}`, target: `listing:${by.listing.id}`, detail }, now);

// ---- The webhook --------------------------------------------------------------------------------------------

/** The newest secret first, and the last one while it still counts. */
export async function hookSecrets(deps: Pick<Deps, 'keys'>, h: HookRow, now: Date): Promise<string[]> {
  const old = h.prevSecretEnc && h.prevUntil && h.prevUntil > now ? [h.prevSecretEnc] : [];
  return Promise.all([h.secretEnc, ...old].map((s) => deps.keys.decrypt(s)));
}

export type SetHook = { ok: true; secret: string | null } | { ok: false; message: string };

/** Saves the address. A first address comes with a secret, returned once; a change of address keeps the secret. */
export async function setHook(deps: Deps, by: By, raw: string): Promise<SetHook> {
  const checked = checkHookUrl(raw, ownHosts(deps.config));
  if (!checked.ok) return checked;
  const now = deps.now();
  const urlEnc = await deps.keys.encrypt(checked.url);
  return deps.db.transaction(async (tx) => {
    const [h] = await tx.select().from(hooks).where(eq(hooks.listingId, by.listing.id)).for('update');
    if (h && h.vendorId === by.listing.vendorId) {
      await tx.update(hooks).set({ urlEnc, host: checked.host, pausedAt: null, updatedAt: now }).where(eq(hooks.listingId, h.listingId));
      await note(tx, by, 'webhook_changed', now, { host: checked.host });
      return { ok: true, secret: null };
    }
    const secret = `nvwh_${randomToken(32)}`;
    const row = { vendorId: by.listing.vendorId!, urlEnc, host: checked.host, secretEnc: await deps.keys.encrypt(secret), prevSecretEnc: null, prevUntil: null, pausedAt: null, createdAt: now, updatedAt: now };
    await tx.insert(hooks).values({ listingId: by.listing.id, ...row }).onConflictDoUpdate({ target: hooks.listingId, set: row });
    await note(tx, by, 'webhook_added', now, { host: checked.host });
    return { ok: true, secret };
  });
}

/** The row, locked, when it belongs to the page's team now. */
async function lockedHook(tx: Db, l: ListingRow): Promise<HookRow | undefined> {
  const [h] = await tx.select().from(hooks).where(eq(hooks.listingId, l.id)).for('update');
  return h?.vendorId === l.vendorId ? h : undefined;
}

export async function replaceSecret(deps: Deps, by: By): Promise<string | null> {
  const now = deps.now();
  return deps.db.transaction(async (tx) => {
    const h = await lockedHook(tx, by.listing);
    if (!h) return null;
    const secret = `nvwh_${randomToken(32)}`;
    await tx
      .update(hooks)
      .set({ secretEnc: await deps.keys.encrypt(secret), prevSecretEnc: h.secretEnc, prevUntil: new Date(now.getTime() + AUTO.overlapHours * HOUR), updatedAt: now })
      .where(eq(hooks.listingId, h.listingId));
    await note(tx, by, 'webhook_secret_replaced', now);
    return secret;
  });
}

export async function pauseOrResume(deps: Deps, by: By, resume: boolean): Promise<boolean> {
  const now = deps.now();
  return deps.db.transaction(async (tx) => {
    const h = await lockedHook(tx, by.listing);
    if (!h || !h.pausedAt === resume) return false;
    await tx.update(hooks).set({ pausedAt: resume ? null : now, updatedAt: now }).where(eq(hooks.listingId, h.listingId));
    await note(tx, by, resume ? 'webhook_resumed' : 'webhook_paused', now);
    return true;
  });
}

export async function removeHook(deps: Deps, by: By): Promise<boolean> {
  const now = deps.now();
  return deps.db.transaction(async (tx) => {
    const h = await lockedHook(tx, by.listing);
    if (!h) return false;
    await tx.delete(hooks).where(eq(hooks.listingId, h.listingId));
    await note(tx, by, 'webhook_removed', now, { host: h.host });
    return true;
  });
}

export type TestCall = { kind: 'called'; ok: boolean; words: string } | { kind: 'none' } | { kind: 'limit' };

/** One signed test event, now. The business learns only the status code. */
export async function testHook(deps: Deps, by: By): Promise<TestCall> {
  const now = deps.now();
  const h = await hookFor(deps.db, by.listing);
  if (!h) return { kind: 'none' };
  // Per business, so many pages can't be used to send many calls.
  if (!(await hitLimit(deps.db, `hook-test:${h.vendorId}`, AUTO.testsPerHour, 3600, now)).ok) return { kind: 'limit' };
  await deps.db.transaction((tx) => note(tx, by, 'webhook_tested', now, { host: h.host }));
  const res = await callHook(deps, h, { id: uuidv7(now.getTime()), type: 'test', createdAt: now, listing: by.listing, data: {} });
  if (!res) return { kind: 'called', ok: false, words: 'Webhooks can’t go out right now. Try again later.' };
  const w = hookWords(res);
  return { kind: 'called', ok: w.ok, words: [w.note, w.fix].filter(Boolean).join(' ') };
}

// ---- The order key ------------------------------------------------------------------------------------------

/** Makes the key, or replaces it: the old one works for another 24 hours. Returned once and never kept. */
export async function newOrderKey(deps: Deps, by: By): Promise<string> {
  const now = deps.now();
  const key = `nvin_${randomToken(32)}`;
  const keyHash = await keyOf(deps, key);
  await deps.db.transaction(async (tx) => {
    const [old] = await tx.select().from(orderKeys).where(eq(orderKeys.listingId, by.listing.id)).for('update');
    const mine = old?.vendorId === by.listing.vendorId ? old : undefined;
    const row = { vendorId: by.listing.vendorId!, keyHash, prevKeyHash: mine?.keyHash ?? null, prevUntil: mine ? new Date(now.getTime() + AUTO.overlapHours * HOUR) : null, last4: key.slice(-4), createdAt: now, usedAt: null };
    await tx.insert(orderKeys).values({ listingId: by.listing.id, ...row }).onConflictDoUpdate({ target: orderKeys.listingId, set: row });
    await note(tx, by, mine ? 'order_key_replaced' : 'order_key_made', now);
  });
  return key;
}

export async function stopOrderKey(deps: Deps, by: By): Promise<boolean> {
  const now = deps.now();
  return deps.db.transaction(async (tx) => {
    const gone = await tx.delete(orderKeys).where(and(eq(orderKeys.listingId, by.listing.id), eq(orderKeys.vendorId, by.listing.vendorId!))).returning({ id: orderKeys.listingId });
    if (!gone.length) return false;
    await note(tx, by, 'order_key_stopped', now);
    return true;
  });
}

/** The key's row, for a key that works now. */
export async function findKey(deps: Deps, key: string): Promise<KeyRow | undefined> {
  if (!/^nvin_[A-Za-z0-9_-]{20,80}$/.test(key)) return undefined;
  const h = await keyOf(deps, key);
  const [now] = await deps.db.select().from(orderKeys).where(eq(orderKeys.keyHash, h));
  if (now) return now;
  const [old] = await deps.db.select().from(orderKeys).where(eq(orderKeys.prevKeyHash, h));
  return old?.prevUntil && old.prevUntil > deps.now() ? old : undefined;
}

// ---- A team that lost its pages ----------------------------------------------------------------------------

/** What a past team set up on one page by `until`: its automations, webhook and order key. */
async function removeSetup(db: Db, p: { id: string; vendorId: string }, until: Date, now: Date): Promise<number> {
  return db.transaction(async (tx) => {
    const mine = await tx.delete(automations).where(and(eq(automations.listingId, p.id), eq(automations.vendorId, p.vendorId), lte(automations.createdAt, until))).returning({ id: automations.id });
    for (const a of mine) await cancelWaiting(tx, a.id, now);
    const h = await tx.delete(hooks).where(and(eq(hooks.listingId, p.id), eq(hooks.vendorId, p.vendorId), lte(hooks.createdAt, until))).returning({ id: hooks.listingId });
    const k = await tx.delete(orderKeys).where(and(eq(orderKeys.listingId, p.id), eq(orderKeys.vendorId, p.vendorId), lte(orderKeys.createdAt, until))).returning({ id: orderKeys.listingId });
    const n = mine.length + h.length + k.length;
    if (n) await audit(tx, { actorId: null, actorKind: 'system', action: 'automation.removed_with_team', target: `listing:${p.id}`, detail: { vendorId: p.vendorId, automations: mine.length } }, now);
    return n;
  });
}

/** An ownership decision gave the pages to a new team: the old one's webhook must hear nothing more, and its key must stop. */
export async function afterDispute(deps: Deps, vendorId: string): Promise<void> {
  const at = await teamReplacedAt(deps.db, vendorId);
  if (at) for (const l of await listingsOfVendor(deps.db, vendorId)) await removeSetup(deps.db, { id: l.id, vendorId }, at, deps.now());
}

// ---- Housekeeping -------------------------------------------------------------------------------------------

/** Old secrets and keys end, and nothing a past team set up stays on a page that isn't theirs now. */
export async function sweepConnections(deps: Deps): Promise<Record<string, number>> {
  const { db } = deps;
  const now = deps.now();
  await db.update(hooks).set({ prevSecretEnc: null, prevUntil: null }).where(lt(hooks.prevUntil, now));
  await db.update(orderKeys).set({ prevKeyHash: null, prevUntil: null }).where(lt(orderKeys.prevUntil, now));
  const of = { id: automations.listingId, vendorId: automations.vendorId };
  const pairs = [
    ...(await db.selectDistinct(of).from(automations)),
    ...(await db.select({ id: hooks.listingId, vendorId: hooks.vendorId }).from(hooks)),
    ...(await db.select({ id: orderKeys.listingId, vendorId: orderKeys.vendorId }).from(orderKeys)),
  ];
  const ids = [...new Set(pairs.map((p) => p.id))];
  const owner = new Map<string, string | null>();
  for (let i = 0; i < ids.length; i += 500) for (const l of await listingsByIds(db, ids.slice(i, i + 500))) owner.set(l.id, l.vendorId);
  let moved = 0;
  for (const p of pairs) {
    if (owner.get(p.id) === p.vendorId) continue;
    moved += await removeSetup(db, p, now, now);
  }
  return { automationsMoved: moved };
}
