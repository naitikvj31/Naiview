/** Staff roles and sign-in rules (sections 6, 34 and 44, screens A01, J07 and O05). */

import type { StaffRole } from '../../platform/roles';

export type { StaffRole };
export const ROLES: readonly StaffRole[] = ['moderator', 'senior_moderator', 'trust_lead', 'support', 'admin', 'sales', 'sales_manager'];

export const ROLE_NAME: Record<StaffRole, string> = {
  moderator: 'Moderator',
  senior_moderator: 'Senior moderator',
  trust_lead: 'Trust and safety lead',
  support: 'Support agent',
  admin: 'Platform admin',
  sales: 'Sales person',
  sales_manager: 'Sales manager',
};

/** The people who sell plans. A page is closed to them unless it names their role. */
export const SALES_ROLES: readonly StaffRole[] = ['sales', 'sales_manager'];

/** What nobody holds together with a sales role: the first three decide reviews, and support reads cases and finds people. */
const NOT_WITH_SALES: readonly StaffRole[] = ['moderator', 'senior_moderator', 'trust_lead', 'support'];

export const CLASH = 'A sales role can’t go with a moderator, senior moderator, trust lead or support role. Pick one side.';

/** Whoever sells to a business must have no say in its reviews (section 33). The database refuses it too. */
export const rolesClash = (roles: readonly StaffRole[]): boolean => roles.some((r) => SALES_ROLES.includes(r)) && roles.some((r) => NOT_WITH_SALES.includes(r));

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

export interface InviteForm {
  name: string;
  email: string;
  roles: string[];
}

export type InviteErrors = { field: 'name' | 'email' | 'roles'; message: string }[];

/** The desk's Add person form (A05). The address must be at the company domain; the name is what colleagues see. */
export function checkInvite(f: InviteForm, domain: string): { ok: true; name: string; email: string; roles: StaffRole[] } | { ok: false; errors: InviteErrors } {
  const errors: InviteErrors = [];
  const name = f.name.trim().replace(/\s+/g, ' ');
  const email = f.email.trim().toLowerCase();
  const asked = [...new Set(f.roles)];
  const roles = ROLES.filter((r) => asked.includes(r));
  if ((name.match(/\p{L}/gu) ?? []).length < 2) errors.push({ field: 'name', message: 'Enter their full name.' });
  else if ([...name].length > 60) errors.push({ field: 'name', message: 'Keep the name under 60 characters.' });
  if (!/^[^\s@]+@[^\s@]+$/.test(email) || email.length > 254) errors.push({ field: 'email', message: `Enter their @${domain} address.` });
  else if (!isStaffEmail(email, domain)) errors.push({ field: 'email', message: `Staff sign in with an @${domain} address. Personal addresses can’t be used.` });
  if (!roles.length || roles.length !== asked.length) errors.push({ field: 'roles', message: 'Pick at least one role.' });
  else if (rolesClash(roles)) errors.push({ field: 'roles', message: CLASH });
  return errors.length ? { ok: false, errors } : { ok: true, name, email, roles };
}

/** The calendar quarter in UTC, like 2026-Q4. Access is confirmed once a quarter (O05). */
export const quarterOf = (d: Date): string => `${d.getUTCFullYear()}-Q${Math.floor(d.getUTCMonth() / 3) + 1}`;

/** Noon UTC on the quarter's last day, when its access review is due: the same date in every time zone people use. */
export const quarterDue = (d: Date): Date => new Date(Date.UTC(d.getUTCFullYear(), Math.floor(d.getUTCMonth() / 3) * 3 + 3, 0, 12));

/** When a quarter like 2026-Q4 begins, in UTC. */
export const quarterStart = (q: string): Date => {
  const [y, n] = q.split('-Q').map(Number) as [number, number];
  return new Date(Date.UTC(y, (n - 1) * 3, 1));
};

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
/** The quarter a date is in, as “October to December 2026”. */
export const quarterName = (d: Date): string => {
  const first = Math.floor(d.getUTCMonth() / 3) * 3;
  return `${MONTHS[first]} to ${MONTHS[first + 2]} ${d.getUTCFullYear()}`;
};
