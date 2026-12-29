/** Vendors use cases: claim a listing, look up a person's role, save the details a business keeps. */
import { uuidv7 } from '../../platform/crypto';
import type { Db } from '../../platform/db/client';
import type { Deps } from '../../platform/deps';
import type { Viewer } from '../../platform/http/context';
import { audit, emit } from '../../platform/store';
import { sendEmail } from '../../views/email/send';
import {
  changedParts, clearCheckedNotes, detailsOf, insertDraft, type ListingDetails, listingById, listingNamed, type ListingRow, listingsOfVendor, LOGO_COLORS, markClaimed, type NewListing, requestOf, requestsBy,
  saveListingDetails,
} from '../catalog';
import { recipientOf } from '../identity';
import { noteTeamNetwork } from '../trust';
import { clientsInConflict, clientsNow, leaveAgencies } from './agency';
import { agencyMailHandlers } from './agency-mail';
import { canEditListing, type ClaimCheck, checkClaimEmail, type VendorRole } from './domain';
import { provedFor, securityEmailHandlers } from './security';
import * as repo from './repo';
import { fixEmailHandlers } from './fix-mail';
import { reviewMailHandlers } from './review-mail';
import { sanctionHandlers } from './sanctions';
import { weeklyHandlers } from './weekly';
import { changeMailHandlers } from './change-mail';
import { teamEmailHandlers } from './team';

export type ClaimResult =
  | { kind: 'claimed' }
  | { kind: 'already_member' }
  | { kind: 'requested' }
  | { kind: 'free_email' }
  | { kind: 'wrong_domain' }
  | { kind: 'not_claimable' };

/** A work email at the listing's domain, or at a domain its business proved since (Y04). */
export async function claimCheck(deps: Pick<Deps, 'db'>, emailDomain: string, listing: ListingRow): Promise<ClaimCheck> {
  const check = checkClaimEmail(emailDomain, listing.websiteDomain);
  if (check !== 'wrong_domain' || listing.state !== 'claimed' || !listing.vendorId) return check;
  return (await provedFor(deps.db, listing.vendorId, emailDomain)) ? 'ok' : check;
}

export async function claimListing(deps: Deps, viewer: Viewer, listing: ListingRow): Promise<ClaimResult> {
  const check = await claimCheck(deps, viewer.emailDomain, listing);
  if (check !== 'ok') return { kind: check };
  if (listing.state !== 'unclaimed' && listing.state !== 'claimed') return { kind: 'not_claimable' };
  const now = deps.now();

  if (listing.state === 'claimed' && listing.vendorId) {
    const m = await repo.membership(deps.db, listing.vendorId, viewer.id);
    if (m && m.status === 'active') return { kind: 'already_member' };
    if (m?.status === 'requested') return { kind: 'requested' };
    // A second person from the same domain becomes a join request the owner approves (section 7). Someone removed or
    // turned down may ask again: the owner decides again.
    await deps.db.transaction(async (tx) => {
      if (m) await repo.askAgain(tx, listing.vendorId!, viewer.id, now);
      else await repo.addMember(tx, { vendorId: listing.vendorId!, userId: viewer.id, role: 'editor', status: 'requested', createdAt: now });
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

/** The viewer's active role for the vendor that owns this listing, or null. Nobody manages a draft until it is live. */
export async function roleFor(deps: Deps, userId: string, listing: ListingRow): Promise<VendorRole | null> {
  if (!listing.vendorId || listing.state === 'draft') return null;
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
    if (m.status === 'removed') continue;
    for (const l of await listingsOfVendor(deps.db, m.vendorId)) out.push({ listing: l, role: m.role as VendorRole, status: m.status });
  }
  return out;
}

/** The businesses someone is active in, with their live products: the “You are” and product choices on Contact support. */
export async function businessesOf(deps: Pick<Deps, 'db'>, userId: string): Promise<{ vendorId: string; name: string; products: { id: string; name: string }[] }[]> {
  const out = [];
  for (const m of await repo.membershipsOf(deps.db, userId)) {
    if (m.status !== 'active') continue;
    const products = (await listingsOfVendor(deps.db, m.vendorId)).filter((l) => l.state !== 'draft').map((l) => ({ id: l.id, name: l.name }));
    out.push({ vendorId: m.vendorId, name: m.vendor.name, products });
  }
  return out;
}

/** A person may have this many new listings waiting for the desk at once. */
export const DRAFTS_WAITING_MAX = 3;

export type RequestResult =
  | { kind: 'sent'; listing: ListingRow }
  | { kind: 'free_email' }
  | { kind: 'wrong_domain' }
  | { kind: 'exists'; listing: ListingRow }
  | { kind: 'not_on_team'; business: string }
  | { kind: 'too_many' };

/**
 * A business asks NaiView to add a product it doesn't list yet (VendorOnboarding). A work email at the website's
 * domain proves the person works there, as for a claim. The product waits as a draft until a person on the desk checks it.
 */
export async function requestListing(deps: Deps, viewer: Viewer, v: NewListing): Promise<RequestResult> {
  const check = checkClaimEmail(viewer.emailDomain, v.domain);
  if (check !== 'ok') return { kind: check };
  const same = await listingNamed(deps.db, v.name);
  if (same) return { kind: 'exists', listing: same };
  const waiting = (await requestsBy(deps.db, viewer.id)).filter((r) => !r.request.declinedAt);
  if (waiting.length >= DRAFTS_WAITING_MAX) return { kind: 'too_many' };
  const now = deps.now();
  return deps.db.transaction(async (tx) => {
    const vendor = await repo.insertVendor(tx, { id: uuidv7(now.getTime()), name: v.company, domain: v.domain, verifiedAt: now, createdAt: now });
    const m = await repo.membership(tx, vendor.id, viewer.id);
    if (!m) {
      // A business already on NaiView adds products through its team, so its owner decides who speaks for it.
      if (await repo.hasActiveOwner(tx, vendor.id)) return { kind: 'not_on_team', business: vendor.name } as RequestResult;
      await repo.addMember(tx, { vendorId: vendor.id, userId: viewer.id, role: 'owner', status: 'active', createdAt: now });
    } else if (m.status !== 'active' || !canEditListing(m.role as VendorRole)) {
      return { kind: 'not_on_team', business: vendor.name } as RequestResult;
    }
    const color = LOGO_COLORS[Math.floor(Math.random() * LOGO_COLORS.length)]!;
    const listing = await insertDraft(tx, v, { vendorId: vendor.id, by: viewer.id, color }, now);
    await audit(tx, { actorId: viewer.id, actorKind: 'user', action: 'listing.requested', target: `listing:${listing.id}`, detail: { domain: v.domain } }, now);
    return { kind: 'sent', listing } as RequestResult;
  });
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

  // F02 again when a new listing goes live: the person who asked for it manages it now.
  'listing.published': async (deps, p) => {
    const listing = await listingById(deps.db, String(p.listingId));
    const req = listing ? await requestOf(deps.db, listing.id) : undefined;
    if (!listing || listing.state !== 'claimed' || !req) return;
    const to = await recipientOf(deps, req.requestedBy);
    if (!to) return;
    await sendEmail(deps, to.email, 'F02', { firstName: to.firstName, product: listing.name, business: listing.companyName, listingPath: `/business/listings/${listing.slug}` });
  },

  // F22 We didn't add it: to the person who asked, with the desk's reason.
  'listing.declined': async (deps, p) => {
    const listing = await listingById(deps.db, String(p.listingId));
    const req = listing ? await requestOf(deps.db, listing.id) : undefined;
    if (!listing || !req?.declinedAt || !req.declineReason) return;
    const to = await recipientOf(deps, req.requestedBy);
    if (to) await sendEmail(deps, to.email, 'F22', { firstName: to.firstName, product: listing.name, reason: req.declineReason });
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
  ...teamEmailHandlers,
  ...securityEmailHandlers,
  ...fixEmailHandlers,
  ...reviewMailHandlers,
  ...weeklyHandlers,
  ...changeMailHandlers,
  ...sanctionHandlers,
  ...agencyMailHandlers,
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
    // Our checked notes say the page was wrong. A save is the business correcting it, so they come down.
    const cleared = await clearCheckedNotes(tx, listing.id);
    // Saving re-dates prices, which decides whether the pricing page is indexed, so even an unchanged save purges.
    if (changed.length || details.plans.length || cleared) await emit(tx, 'listing.changed', { listingId: listing.id }, now);
    return true;
  });
}

/** Businesses this person is the only active owner of. Deleting the account would leave them with no one in charge. */
export async function ownedAlone(deps: Pick<Deps, 'db'>, userId: string): Promise<string[]> {
  const mine = (await repo.membershipsOf(deps.db, userId)).filter((m) => m.role === 'owner' && m.status === 'active');
  const alone = await Promise.all(mine.map(async (m) => ((await repo.activeOwners(deps.db, m.vendorId)).length === 1 ? m.vendor.name : null)));
  return alone.filter((n): n is string => n !== null);
}

/** Businesses the person is on the team of, asking to join, or whose agency they work at: their products are off limits for reviews and votes. */
export async function insiderOf(deps: Pick<Deps, 'db' | 'now'>, userId: string): Promise<string[]> {
  const [teams, clients] = await Promise.all([repo.membershipsOf(deps.db, userId), clientsInConflict(deps, userId)]);
  return [...new Set([...teams.filter((m) => m.status !== 'removed').map((m) => m.vendorId), ...clients])];
}

/** The business teams part of a data download. */
export async function teamsOf(deps: Pick<Deps, 'db'>, userId: string) {
  return (await repo.membershipsOf(deps.db, userId)).map((m) => ({ business: m.vendor.name, domain: m.vendor.domain, role: m.role, status: m.status, since: m.createdAt.toISOString() }));
}

/** Erasing an account: the person leaves every business team and agency. */
export async function leaveAllTeams(tx: Db, userId: string, now: Date): Promise<number> {
  await leaveAgencies(tx, userId, now);
  return repo.leaveAllTeams(tx, userId);
}

/** Who handles requests from buyers (B04): a business's active owners and admins. */
export const leadHandlers = (deps: Pick<Deps, 'db'>, vendorId: string) => repo.activeWithRoles(deps.db, vendorId, ['owner', 'admin']);

/** Records the network a team member, or someone at an agency working for the business, opened business pages from, for every business they are active in. */
export async function noteNetwork(deps: Deps, userId: string, prefix: string): Promise<void> {
  const [teams, clients] = await Promise.all([repo.membershipsOf(deps.db, userId), clientsNow(deps, userId)]);
  const ids = [...new Set([...teams.filter((m) => m.status === 'active').map((m) => m.vendorId), ...clients])];
  if (ids.length) await noteTeamNetwork(deps.db, ids, await deps.keys.hash('ip-prefix', prefix), deps.now());
}
