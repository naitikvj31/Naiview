/** A business's secret API keys: made, replaced and stopped by its owners and admins, and what a key opens right now. */
import { and, asc, eq, gt, isNull, lt, or, sql } from 'drizzle-orm';
import { randomToken, uuidv7 } from '../../platform/crypto';
import type { Db } from '../../platform/db/client';
import type { Deps } from '../../platform/deps';
import { audit } from '../../platform/store';
import { type ListingRow, listingsOfVendor } from '../catalog';
import { anyActiveAccount } from '../identity';
import { ownerIds, teamReplacedAt } from '../vendors';
import { API, KEY_SHAPE } from './domain';
import { apiKeys, apiRequests, type Scope } from './tables';

const HOUR = 3_600_000;
export type ApiKeyRow = typeof apiKeys.$inferSelect;
export interface By {
  vendorId: string;
  userId: string;
}

const hashOf = (deps: Pick<Deps, 'keys'>, key: string) => deps.keys.hash('api-key', key);
const fresh = () => `nvsk_${randomToken(32)}`;
const note = (tx: Db, by: By, action: string, now: Date, detail: Record<string, unknown>) => audit(tx, { actorId: by.userId, actorKind: 'user', action: `api_key.${action}`, target: `vendor:${by.vendorId}`, detail }, now);

/** The business's keys. A team that was replaced leaves none behind: its keys stop with it, before housekeeping deletes them. */
export async function keysOf(db: Db, vendorId: string): Promise<ApiKeyRow[]> {
  const since = await teamReplacedAt(db, vendorId);
  return db.select().from(apiKeys).where(and(eq(apiKeys.vendorId, vendorId), since ? gt(apiKeys.createdAt, since) : undefined)).orderBy(asc(apiKeys.createdAt), asc(apiKeys.id));
}

export type Made = { kind: 'made'; key: string } | { kind: 'full' } | { kind: 'taken' };

/**
 * Makes a key. It is returned once and never kept. A name already in use is refused, so a form sent twice can't make
 * two keys, and every key's buttons have their own names.
 */
export async function makeKey(deps: Deps, by: By, name: string, scopes: Scope[]): Promise<Made> {
  const now = deps.now();
  const key = fresh();
  const keyHash = await hashOf(deps, key);
  return deps.db.transaction(async (tx) => {
    // Two people making a key at once still can't pass the limit.
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`api-keys:${by.vendorId}`}, 0))`);
    const held = await keysOf(tx, by.vendorId);
    if (held.some((k) => k.name.toLowerCase() === name.toLowerCase())) return { kind: 'taken' as const };
    if (held.length >= API.keysPerBusiness) return { kind: 'full' as const };
    const id = uuidv7(now.getTime());
    await tx.insert(apiKeys).values({ id, vendorId: by.vendorId, name, scopes, keyHash, last4: key.slice(-4), createdBy: by.userId, createdAt: now });
    await note(tx, by, 'made', now, { keyId: id, name, scopes });
    return { kind: 'made' as const, key };
  });
}

async function locked(tx: Db, by: By, id: string): Promise<ApiKeyRow | undefined> {
  const [k] = await tx.select().from(apiKeys).where(and(eq(apiKeys.id, id), eq(apiKeys.vendorId, by.vendorId))).for('update');
  const since = k && (await teamReplacedAt(tx, by.vendorId));
  return k && since && k.createdAt <= since ? undefined : k;
}

/** A new secret for the same key. The one it replaces works for another 24 hours; one replaced before that stops now. */
export async function replaceKey(deps: Deps, by: By, id: string): Promise<{ key: string; name: string } | null> {
  const now = deps.now();
  const key = fresh();
  const keyHash = await hashOf(deps, key);
  return deps.db.transaction(async (tx) => {
    const k = await locked(tx, by, id);
    if (!k) return null;
    await tx.update(apiKeys).set({ keyHash, prevKeyHash: k.keyHash, prevUntil: new Date(now.getTime() + API.overlapHours * HOUR), last4: key.slice(-4), replacedAt: now }).where(eq(apiKeys.id, id));
    await note(tx, by, 'replaced', now, { keyId: id, name: k.name });
    return { key, name: k.name };
  });
}

/** Stops a key at once, with the one it replaced. */
export async function stopKey(deps: Deps, by: By, id: string): Promise<boolean> {
  const now = deps.now();
  return deps.db.transaction(async (tx) => {
    const k = await locked(tx, by, id);
    if (!k) return false;
    await tx.delete(apiKeys).where(eq(apiKeys.id, id));
    await note(tx, by, 'stopped', now, { keyId: id, name: k.name });
    return true;
  });
}

export interface Caller {
  key: ApiKeyRow;
  /** The business's claimed products. A suspended one is left out, so it answers 404. */
  listings: ListingRow[];
}

/**
 * Who is calling, or null for a key that doesn't work now. A key needs what its business needs to act on the site: a
 * product page, an owner whose account isn't locked or banned, and the team that made it still in charge.
 */
export async function callerFor(deps: Deps, token: string): Promise<Caller | null> {
  if (!KEY_SHAPE.test(token)) return null;
  const { db } = deps;
  const now = deps.now();
  const h = await hashOf(deps, token);
  const [key] = await db.select().from(apiKeys).where(or(eq(apiKeys.keyHash, h), and(eq(apiKeys.prevKeyHash, h), gt(apiKeys.prevUntil, now))));
  if (!key) return null;
  const [listings, owners, replaced] = await Promise.all([listingsOfVendor(db, key.vendorId), ownerIds(deps, key.vendorId), teamReplacedAt(db, key.vendorId)]);
  if (!listings.length || (replaced && key.createdAt <= replaced) || !(await anyActiveAccount(db, owners))) return null;
  const stale = new Date(now.getTime() - API.usedEveryMin * 60_000);
  if (!key.usedAt || key.usedAt < stale) await db.update(apiKeys).set({ usedAt: now }).where(and(eq(apiKeys.id, key.id), or(isNull(apiKeys.usedAt), lt(apiKeys.usedAt, stale))));
  return { key, listings: listings.filter((l) => l.state === 'claimed') };
}

// ---- Housekeeping and personal data -------------------------------------------------------------------------

/** Old secrets and answers end, and a business that lost its pages, its team or its last owner keeps no key. */
export async function sweepApi(deps: Pick<Deps, 'db' | 'now'>): Promise<Record<string, number>> {
  const { db } = deps;
  const now = deps.now();
  await db.update(apiKeys).set({ prevKeyHash: null, prevUntil: null }).where(lt(apiKeys.prevUntil, now));
  const answers = await db.delete(apiRequests).where(lt(apiRequests.createdAt, new Date(now.getTime() - API.replayHours * HOUR))).returning({ id: apiRequests.id });
  let gone = 0;
  for (const { vendorId } of await db.selectDistinct({ vendorId: apiKeys.vendorId }).from(apiKeys)) {
    const [listings, owners, replaced] = await Promise.all([listingsOfVendor(db, vendorId), ownerIds({ db }, vendorId), teamReplacedAt(db, vendorId)]);
    const all = !listings.length || !owners.length;
    if (!all && !replaced) continue;
    gone += await db.transaction(async (tx) => {
      const rows = await tx.delete(apiKeys).where(and(eq(apiKeys.vendorId, vendorId), all ? undefined : sql`${apiKeys.createdAt} <= ${replaced!.toISOString()}::timestamptz`)).returning({ id: apiKeys.id });
      if (rows.length) await audit(tx, { actorId: null, actorKind: 'system', action: 'api_key.removed_with_team', target: `vendor:${vendorId}`, detail: { count: rows.length } }, now);
      return rows.length;
    });
  }
  return { apiKeysEnded: gone, apiAnswers: answers.length };
}

/** For a person's copy of their data: the keys they made, never the keys themselves. */
export async function apiKeysExport(db: Db, userId: string) {
  const rows = await db.select().from(apiKeys).where(eq(apiKeys.createdBy, userId)).orderBy(asc(apiKeys.createdAt));
  return rows.map((k) => ({ name: k.name, allows: k.scopes, createdAt: k.createdAt }));
}

/** Erases the person from the keys they made. The keys are the business's, and go with its last owner. */
export async function forgetKeyMaker(tx: Db, userId: string): Promise<void> {
  await tx.update(apiKeys).set({ createdBy: null }).where(eq(apiKeys.createdBy, userId));
}
