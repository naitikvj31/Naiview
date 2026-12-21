/** Claiming a listing (section 7): prove control of the domain with a work email on it. Pure. */
import { hostBelongsTo, isDisposableEmailDomain, isFreeEmailDomain } from '../../platform/text';

export type ClaimCheck = 'ok' | 'free_email' | 'wrong_domain';

export function checkClaimEmail(emailDomain: string, listingDomain: string): ClaimCheck {
  if (isFreeEmailDomain(emailDomain) || isDisposableEmailDomain(emailDomain)) return 'free_email';
  return hostBelongsTo(emailDomain, listingDomain) ? 'ok' : 'wrong_domain';
}

const ROLES = ['owner', 'admin', 'editor', 'analyst', 'billing'] as const;
export type VendorRole = (typeof ROLES)[number];

/** Who may change public links and listing details (section 6). */
export function canEditListing(role: VendorRole | null): boolean {
  return role === 'owner' || role === 'admin' || role === 'editor';
}
