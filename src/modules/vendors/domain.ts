/** Claiming a listing (section 7): prove control of the domain with a work email on it. Pure. */
import type { FieldError } from '../../platform/forms';
import { FIRST_NAME, hostBelongsTo, isDisposableEmailDomain, isFreeEmailDomain, normalizeEmail } from '../../platform/text';

export type ClaimCheck = 'ok' | 'free_email' | 'wrong_domain';

export function checkClaimEmail(emailDomain: string, listingDomain: string): ClaimCheck {
  if (isFreeEmailDomain(emailDomain) || isDisposableEmailDomain(emailDomain)) return 'free_email';
  return hostBelongsTo(emailDomain, listingDomain) ? 'ok' : 'wrong_domain';
}

const ROLES = ['owner', 'admin', 'editor', 'analyst', 'billing'] as const;
export type VendorRole = (typeof ROLES)[number];

/** Who may be given a buyer's request: the roles that already speak for the business. Analysts never see contact details. */
export const REQUEST_ROLES: readonly VendorRole[] = ['owner', 'admin', 'editor'];

/** Who may change public links and listing details (section 6). */
export function canEditListing(role: VendorRole | null): boolean {
  return role === 'owner' || role === 'admin' || role === 'editor';
}

// ---- The business's team (S11, section 6) ----------------------------------------------------------------

export const TEAM = {
  /** Until billing exists: the Growth plan's seats. Active people and open invites both count. */
  seats: 10,
  inviteDays: 7,
  invitesPerDay: 20,
  /** Ended invites, and the address in them, go this long after they end. */
  keepEndedDays: 30,
} as const;

export const ROLE_NAMES: Record<VendorRole, string> = { owner: 'Owner', admin: 'Admin', editor: 'Editor', analyst: 'Analyst', billing: 'Billing' };

/** Roles the team page can give. Owner isn't one: handing a business over is its own step. */
export const GIVEN_ROLES = ['admin', 'editor', 'analyst', 'billing'] as const;
export type GivenRole = (typeof GIVEN_ROLES)[number];
export const isGivenRole = (v: string): v is GivenRole => (GIVEN_ROLES as readonly string[]).includes(v);

export const ROLE_HELP: Record<GivenRole, string> = {
  admin: 'Everything the owner can do except hand the business over',
  editor: 'Edit pages and links, reply to reviews, send invites, answer buyer requests given to them',
  analyst: 'See dashboards and counts, but no contact details',
  billing: 'Plan, invoices and payment',
};

/** What each role can do, as the team page shows it. */
export const ROLE_TABLE: [string, VendorRole[]][] = [
  ['Edit pages and links', ['owner', 'admin', 'editor']],
  ['Reply to reviews', ['owner', 'admin', 'editor']],
  ['Send review invites', ['owner', 'admin', 'editor']],
  ['Answer buyer requests given to them', ['owner', 'admin', 'editor']],
  ['See every buyer request and give it to someone', ['owner', 'admin']],
  ['Set up automations and webhooks', ['owner', 'admin']],
  ['See reviews, insights and visits', ['owner', 'admin', 'editor', 'analyst']],
  ['Plan and billing', ['owner', 'billing']],
  ['Add or remove people', ['owner', 'admin']],
];

/** Owners and admins run the team (section 6). */
export function canManageTeam(role: VendorRole | null): boolean {
  return role === 'owner' || role === 'admin';
}

/** Whether `by` may change or remove `target`'s place. Nobody changes their own, and an owner's place is fixed here. */
export function canChangeMember(by: { id: string; role: VendorRole }, target: { id: string; role: VendorRole }): boolean {
  return canManageTeam(by.role) && by.id !== target.id && target.role !== 'owner';
}

export interface TeamInviteForm {
  firstName: string;
  email: string;
  role: string;
}

/** Checks an invite: a first name, a work email at the business's own domain, and a role the page can give. */
export function checkTeamInvite(f: TeamInviteForm, domains: string[]): { ok: true; value: { firstName: string; email: string; role: GivenRole } } | { ok: false; errors: FieldError[] } {
  const errors: FieldError[] = [];
  const firstName = f.firstName.replace(/\s+/g, ' ').trim();
  if (!firstName) errors.push({ field: 'first_name', message: 'Enter their first name.' });
  else if ([...firstName].length > 40 || !FIRST_NAME.test(firstName)) errors.push({ field: 'first_name', message: 'Use letters only in the first name, like Priya.' });
  const email = normalizeEmail(f.email);
  if (!f.email.trim()) errors.push({ field: 'email', message: 'Enter their work email.' });
  else if (!email) errors.push({ field: 'email', message: 'Check the email. It should look like name@company.com.' });
  else if (!domains.some((d) => checkClaimEmail(email.split('@')[1]!, d) === 'ok')) errors.push({ field: 'email', message: `Use a work email at ${domains.join(' or ')}. Everyone on the team signs in with one.` });
  if (!isGivenRole(f.role)) errors.push({ field: 'role', message: 'Choose a role.' });
  return errors.length || !email || !isGivenRole(f.role) ? { ok: false, errors } : { ok: true, value: { firstName, email, role: f.role } };
}

export type InviteState = 'open' | 'used' | 'expired' | 'cancelled';

/** Expired comes before cancelled: an invite replaced after it ran out still reads as expired. */
export function inviteState(i: { usedAt: Date | null; cancelledAt: Date | null; expiresAt: Date }, now: Date): InviteState {
  if (i.usedAt) return 'used';
  if (i.expiresAt <= now) return 'expired';
  if (i.cancelledAt) return 'cancelled';
  return 'open';
}
