/** Staff roles and sign-in rules (sections 6, 34 and 44, screens A01, J07 and O05). */

import type { StaffRole } from '../../platform/roles';

export type { StaffRole };
export const ROLES: readonly StaffRole[] = ['moderator', 'senior_moderator', 'trust_lead', 'support', 'admin'];

export const ROLE_NAME: Record<StaffRole, string> = {
  moderator: 'Moderator',
  senior_moderator: 'Senior moderator',
  trust_lead: 'Trust and safety lead',
  support: 'Support agent',
  admin: 'Platform admin',
};

export const isRole = (v: unknown): v is StaffRole => typeof v === 'string' && (ROLES as readonly string[]).includes(v);

export const STAFF = {
  /** A session ends after 30 idle minutes or 12 hours, whichever comes first. */
  idleMinutes: 30,
  maxHours: 12,
  inviteDays: 5,
  challengeMinutes: 5,
  /** If one is lost, the other still gets them in (screen J07). */
  passkeysNeeded: 2,
  /** Passkey sign-in tries per person in 15 minutes. */
  signinTriesPer15Min: 10,
} as const;

/** Only an address at the company domain can be staff; personal Gmail is refused (screen A01). */
export function isStaffEmail(email: string, domain: string): boolean {
  const at = email.lastIndexOf('@');
  return at > 0 && email.slice(at + 1).toLowerCase() === domain.toLowerCase();
}
