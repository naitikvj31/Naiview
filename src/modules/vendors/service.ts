/** Vendors use cases: claim a listing, look up a person's role, save the details a business keeps. */
import { uuidv7 } from '../../platform/crypto';
import type { Deps } from '../../platform/deps';
import type { Viewer } from '../../platform/http/context';
import { audit, emit } from '../../platform/store';
import { sendEmail } from '../../views/email/send';
import { changedParts, detailsOf, type ListingDetails, listingById, type ListingRow, listingsOfVendor, markClaimed, saveListingDetails } from '../catalog';
import { recipientOf } from '../identity';
import { noteTeamNetwork } from '../trust';
import { checkClaimEmail, type VendorRole } from './domain';
import * as repo from './repo';

export type ClaimResult =
  | { kind: 'claimed' }
  | { kind: 'already_member' }
  | { kind: 'requested' }
  | { kind: 'free_email' }
  | { kind: 'wrong_domain' }
  | { kind: 'not_claimable' };

export async function claimListing(deps: Deps, viewer: Viewer, listing: ListingRow): Promise<ClaimResult> {
  const check = checkClaimEmail(viewer.emailDomain, listing.websiteDomain);
  if (check !== 'ok') return { kind: check };
  if (listing.state !== 'unclaimed' && listing.state !== 'claimed') return { kind: 'not_claimable' };
  const now = deps.now();

  if (listing.state === 'claimed' && listing.vendorId) {
    const m = await repo.membership(deps.db, listing.vendorId, viewer.id);
    if (m && m.status === 'active') return { kind: 'already_member' };
    if (m) return { kind: 'requested' };
    // A second person from the same domain becomes a join request the owner approves (section 7).
    await deps.db.transaction(async (tx) => {
      await repo.addMember(tx, { vendorId: listing.vendorId!, userId: viewer.id, role: 'editor', status: 'requested', createdAt: now });
      await audit(tx, { actorId: viewer.id, actorKind: 'user', action: 'vendor.join_requested', target: `listing:${listing.id}` }, now);
      await emit(tx, 'vendor.join_requested', { vendorId: listing.vendorId, userId: viewer.id }, now);
    });
    return { kind: 'requested' };
  }

  return deps.db.transaction(async (tx) => {
    const vendor = await repo.insertVendor(tx, {
      id: uuidv7(now.getTime()),
      name: listing.companyName,
      domain: listing.websiteDomain,
      verifiedAt: now,
      createdAt: now,
    });
    if (!(await markClaimed(tx, listing.id, vendor.id, now))) return { kind: 'not_claimable' } as ClaimResult;
    const existing = await repo.membership(tx, vendor.id, viewer.id);
    if (!existing) {
      const hasOwner = await repo.hasActiveOwner(tx, vendor.id);
      await repo.addMember(tx, { vendorId: vendor.id, userId: viewer.id, role: hasOwner ? 'editor' : 'owner', status: hasOwner ? 'requested' : 'active', createdAt: now });
    }
    await audit(tx, { actorId: viewer.id, actorKind: 'user', action: 'listing.claimed', target: `listing:${listing.id}`, detail: { domain: listing.websiteDomain } }, now);
    await emit(tx, 'listing.claimed', { listingId: listing.id, vendorId: vendor.id, userId: viewer.id }, now);
    return { kind: 'claimed' } as ClaimResult;
  });
}

/** The viewer's active role for the vendor that owns this listing, or null. */
export async function roleFor(deps: Deps, userId: string, listing: ListingRow): Promise<VendorRole | null> {
  if (!listing.vendorId) return null;
  const m = await repo.membership(deps.db, listing.vendorId, userId);
  return m && m.status === 'active' ? (m.role as VendorRole) : null;
}

export async function provedDomain(deps: Deps, vendorId: string | null): Promise<string | null> {
  if (!vendorId) return null;
  const v = await repo.vendorById(deps.db, vendorId);
  return v?.verifiedAt ? v.domain : null;
}

export async function myListings(deps: Deps, userId: string) {
  const out: { listing: ListingRow; role: VendorRole; status: string }[] = [];
  for (const m of await repo.membershipsOf(deps.db, userId)) {
    for (const l of await listingsOfVendor(deps.db, m.vendorId)) out.push({ listing: l, role: m.role as VendorRole, status: m.status });
  }
  return out;
}

/** The vendors module's emails (blueprint section 91, group F), sent from the outbox after each change. */
export const vendorEmailHandlers: Record<string, (deps: Deps, p: Record<string, unknown>) => Promise<void>> = {
  // F02 Your page is claimed: only to the person who became its owner.
  'listing.claimed': async (deps, p) => {
    const listing = await listingById(deps.db, String(p.listingId));
    if (!listing?.vendorId) return;
    const m = await repo.membership(deps.db, listing.vendorId, String(p.userId));
    if (m?.status !== 'active' || m.role !== 'owner') return;
    const to = await recipientOf(deps, String(p.userId));
    if (!to) return;
    await sendEmail(deps, to.email, 'F02', { firstName: to.firstName, product: listing.name, business: listing.companyName, listingPath: `/business/listings/${listing.slug}` });
  },

  // G19 Your page is suspended: to every owner, with the reason the Trust desk wrote.
  'listing.suspended': async (deps, p) => {
    const listing = await listingById(deps.db, String(p.listingId));
    if (!listing?.vendorId || listing.state !== 'suspended') return;
    for (const id of await repo.activeOwners(deps.db, listing.vendorId)) {
      const to = await recipientOf(deps, id);
      if (to) await sendEmail(deps, to.email, 'G19', { firstName: to.firstName, product: listing.name, reason: String(p.reason), caseId: String(p.caseId) });
    }
  },
};


/**
 * Saves the details a business keeps on its page. `seen` is when the form was drawn; false means a teammate saved
 * after that, and nothing was written.
 */
export async function saveDetails(deps: Deps, viewer: Viewer, listing: ListingRow, seen: Date, details: ListingDetails): Promise<boolean> {
  const now = deps.now();
  const changed = changedParts(detailsOf(listing), details);
  return deps.db.transaction(async (tx) => {
    if (!(await saveListingDetails(tx, listing.id, seen, details, now))) return false;
    await audit(tx, { actorId: viewer.id, actorKind: 'user', action: 'listing.details', target: `listing:${listing.id}`, detail: { changed } }, now);
    // Saving re-dates prices, which decides whether the pricing page is indexed, so even an unchanged save purges.
    if (changed.length || details.plans.length) await emit(tx, 'listing.changed', { listingId: listing.id }, now);
    return true;
  });
}

/** Businesses this person is the only active owner of. Deleting the account would leave them with no one in charge. */
export async function ownedAlone(deps: Pick<Deps, 'db'>, userId: string): Promise<string[]> {
  const mine = (await repo.membershipsOf(deps.db, userId)).filter((m) => m.role === 'owner' && m.status === 'active');
  const alone = await Promise.all(mine.map(async (m) => ((await repo.activeOwners(deps.db, m.vendorId)).length === 1 ? m.vendor.name : null)));
  return alone.filter((n): n is string => n !== null);
}

/** The business teams part of a data download. */
export async function teamsOf(deps: Pick<Deps, 'db'>, userId: string) {
  return (await repo.membershipsOf(deps.db, userId)).map((m) => ({ business: m.vendor.name, domain: m.vendor.domain, role: m.role, status: m.status, since: m.createdAt.toISOString() }));
}

export const leaveAllTeams = repo.leaveAllTeams;

/** Records the network a team member opened business pages from, for every business they are active in. */
export async function noteNetwork(deps: Deps, userId: string, prefix: string): Promise<void> {
  const ids = (await repo.membershipsOf(deps.db, userId)).filter((m) => m.status === 'active').map((m) => m.vendorId);
  if (ids.length) await noteTeamNetwork(deps.db, ids, await deps.keys.hash('ip-prefix', prefix), deps.now());
}
