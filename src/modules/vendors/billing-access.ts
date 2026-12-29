/** Who handles a business's billing, for the billing module, which can't read teams itself. */
import { asc, eq, ilike, inArray, or } from 'drizzle-orm';
import type { Db } from '../../platform/db/client';
import type { BillingAccess, Directory } from '../billing';
import * as repo from './repo';
import { vendors } from './tables';
import { teamFor } from './team';

/** The owner, and whoever the owner gave the Billing role (ROLE_TABLE: "Plan and billing"). */
const HANDLE = ['owner', 'billing'];

export const billingAccess: BillingAccess & Directory = {
  async place(deps, vendorId, userId) {
    const t = await teamFor(deps, vendorId, userId);
    return t ? { vendor: { id: t.vendor.id, name: t.vendor.name }, role: t.me.role } : null;
  },
  async mine(deps, userId) {
    return (await repo.membershipsOf(deps.db, userId)).filter((m) => m.status === 'active' && HANDLE.includes(m.role)).map((m) => ({ id: m.vendor.id, name: m.vendor.name }));
  },
  async people(deps, vendorId) {
    const [vendor, userIds] = await Promise.all([repo.vendorById(deps.db, vendorId), repo.activeWithRoles(deps.db, vendorId, HANDLE)]);
    return vendor ? { business: vendor.name, userIds } : null;
  },
};

/** Businesses whose billing only this person handles: once they go, nobody is left who could stop the plan. */
export async function billingAloneIds(db: Db, userId: string): Promise<string[]> {
  const mine = (await repo.membershipsOf(db, userId)).filter((m) => HANDLE.includes(m.role) && m.status === 'active');
  const alone = await Promise.all(mine.map(async (m) => ((await repo.activeWithRoles(db, m.vendorId, HANDLE)).length === 1 ? m.vendorId : null)));
  return alone.filter((id): id is string => id !== null);
}

/** Business names for the desk's billing pages. */
export async function vendorNames(db: Db, ids: string[]): Promise<Map<string, string>> {
  if (!ids.length) return new Map();
  const rows = await db.select({ id: vendors.id, name: vendors.name }).from(vendors).where(inArray(vendors.id, [...new Set(ids)]));
  return new Map(rows.map((r) => [r.id, r.name]));
}

export interface BusinessBrief {
  id: string;
  name: string;
  domain: string;
  country: string;
}

const BRIEF = { id: vendors.id, name: vendors.name, domain: vendors.domain, country: vendors.country };

export async function businessBrief(db: Db, id: string): Promise<BusinessBrief | null> {
  return (await db.select(BRIEF).from(vendors).where(eq(vendors.id, id)))[0] ?? null;
}

export async function businessBriefs(db: Db, ids: string[]): Promise<Map<string, BusinessBrief>> {
  if (!ids.length) return new Map();
  const rows = await db.select(BRIEF).from(vendors).where(inArray(vendors.id, [...new Set(ids)]));
  return new Map(rows.map((r) => [r.id, r]));
}

/** Businesses whose name or domain has these words, for the desk's Businesses and plans. */
export async function findBusinesses(db: Db, q: string, limit = 50): Promise<BusinessBrief[]> {
  const p = `%${q.replace(/[\\%_]/g, (m) => `\\${m}`)}%`;
  return db.select(BRIEF).from(vendors).where(or(ilike(vendors.name, p), ilike(vendors.domain, p))).orderBy(asc(vendors.name)).limit(limit);
}
