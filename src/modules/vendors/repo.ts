/** Vendors' database access. Only this module touches the vendors schema. */
import { and, eq, inArray, min, or } from 'drizzle-orm';
import type { Db } from '../../platform/db/client';
import { teamHandovers, vendorMembers, vendors } from './tables';

export type VendorRow = typeof vendors.$inferSelect;
export type MemberRow = typeof vendorMembers.$inferSelect;

export async function vendorById(db: Db, id: string): Promise<VendorRow | undefined> {
  return (await db.select().from(vendors).where(eq(vendors.id, id)).limit(1))[0];
}

async function vendorByDomain(db: Db, domain: string): Promise<VendorRow | undefined> {
  return (await db.select().from(vendors).where(eq(vendors.domain, domain)).limit(1))[0];
}

export async function insertVendor(db: Db, row: typeof vendors.$inferInsert): Promise<VendorRow> {
  const rows = await db.insert(vendors).values(row).onConflictDoNothing({ target: vendors.domain }).returning();
  return rows[0] ?? (await vendorByDomain(db, row.domain))!;
}

export async function membership(db: Db, vendorId: string, userId: string): Promise<MemberRow | undefined> {
  return (await db.select().from(vendorMembers).where(and(eq(vendorMembers.vendorId, vendorId), eq(vendorMembers.userId, userId))).limit(1))[0];
}

export async function addMember(db: Db, row: typeof vendorMembers.$inferInsert): Promise<void> {
  await db.insert(vendorMembers).values(row).onConflictDoNothing();
}

/** When the person joined the first business team they are still on: their 7 days to turn on two-step sign-in start then. */
export async function firstJoinedAt(db: Db, userId: string): Promise<Date | null> {
  const [r] = await db.select({ at: min(vendorMembers.createdAt) }).from(vendorMembers).where(and(eq(vendorMembers.userId, userId), eq(vendorMembers.status, 'active')));
  return r?.at ?? null;
}

/** A removed or turned-down person asks to join again. */
export async function askAgain(db: Db, vendorId: string, userId: string, now: Date): Promise<void> {
  await db
    .update(vendorMembers)
    .set({ status: 'requested', role: 'editor', createdAt: now })
    .where(and(eq(vendorMembers.vendorId, vendorId), eq(vendorMembers.userId, userId), eq(vendorMembers.status, 'removed')));
}

export async function membershipsOf(db: Db, userId: string): Promise<(MemberRow & { vendor: VendorRow })[]> {
  const rows = await db
    .select({ m: vendorMembers, v: vendors })
    .from(vendorMembers)
    .innerJoin(vendors, eq(vendors.id, vendorMembers.vendorId))
    .where(eq(vendorMembers.userId, userId));
  return rows.map((r) => ({ ...r.m, vendor: r.v }));
}

export async function activeOwners(db: Db, vendorId: string): Promise<string[]> {
  const rows = await db
    .select({ u: vendorMembers.userId })
    .from(vendorMembers)
    .where(and(eq(vendorMembers.vendorId, vendorId), eq(vendorMembers.role, 'owner'), eq(vendorMembers.status, 'active')));
  return rows.map((r) => r.u);
}

/** Active members of a business holding one of these roles. */
export async function activeWithRoles(db: Db, vendorId: string, roles: string[]): Promise<string[]> {
  const rows = await db
    .select({ u: vendorMembers.userId })
    .from(vendorMembers)
    .where(and(eq(vendorMembers.vendorId, vendorId), inArray(vendorMembers.role, roles), eq(vendorMembers.status, 'active')));
  return rows.map((r) => r.u);
}

export async function hasActiveOwner(db: Db, vendorId: string): Promise<boolean> {
  const rows = await db
    .select({ u: vendorMembers.userId })
    .from(vendorMembers)
    .where(and(eq(vendorMembers.vendorId, vendorId), eq(vendorMembers.role, 'owner'), eq(vendorMembers.status, 'active')))
    .limit(1);
  return rows.length > 0;
}

/** Erasing an account: the person leaves every business team. The businesses and their pages stay. */
export async function leaveAllTeams(db: Db, userId: string): Promise<number> {
  await db.delete(teamHandovers).where(or(eq(teamHandovers.fromUser, userId), eq(teamHandovers.toUser, userId)));
  const gone = await db.delete(vendorMembers).where(eq(vendorMembers.userId, userId)).returning({ v: vendorMembers.vendorId });
  return gone.length;
}

/** Everyone on an active business team once each, and the owners among them, for the admin home (Z01). */
export async function businessUsers(db: Db): Promise<{ all: string[]; owners: string[] }> {
  const rows = await db.select({ id: vendorMembers.userId, role: vendorMembers.role }).from(vendorMembers).where(eq(vendorMembers.status, 'active'));
  return { all: [...new Set(rows.map((r) => r.id))], owners: [...new Set(rows.filter((r) => r.role === 'owner').map((r) => r.id))] };
}
