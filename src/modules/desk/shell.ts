/** The desk's side menu, and who may do what on it (section 6). */
import type { Ctx } from '../../platform/http/context';
import type { DeskShell } from '../../views/desk';
import { queueCounts, reportCounts, type Decider } from '../reviews';
import { unreadNoCount } from '../help';
import { scamReportCounts } from '../safety';
import { ROLE_NAME, type StaffRole } from '../staff';

/** Support and admins sign in to the same desk but don't decide reviews. */
export const DECIDERS: readonly StaffRole[] = ['moderator', 'senior_moderator', 'trust_lead'];

/** Who changes the catalog: a listing's standing and a category's needs. */
export const CATALOG: readonly StaffRole[] = ['trust_lead', 'admin'];

/** Who reads the audit log (A08). */
export const AUDIT: readonly StaffRole[] = ['trust_lead', 'admin'];

/** Who reads scam reports from the public. */
export const SAFETY: readonly StaffRole[] = ['support', 'trust_lead', 'admin'];

export const decider = (c: Ctx): Decider => ({ id: c.var.staff!.memberId, senior: c.var.staff!.role !== 'moderator' });

/** The side menu, with what is waiting in each queue. Two small counts, so every desk page shows them. */
export async function shell(c: Ctx, current = '/reviews'): Promise<DeskShell> {
  const s = c.var.staff!;
  const role = s.role!;
  const base = {
    name: s.name,
    initials: s.name.split(/\s+/).map((p) => [...p][0] ?? '').slice(0, 2).join('').toUpperCase(),
    roleName: ROLE_NAME[role],
    canSwitch: s.roles.length > 1,
    current,
  };
  const nav: DeskShell['nav'] = [];
  if (DECIDERS.includes(role)) {
    const who = decider(c);
    const now = c.var.deps.now();
    const [q, rep] = await Promise.all([queueCounts(c.var.deps.db, who, now), reportCounts(c.var.deps.db, who, now)]);
    nav.push({
      title: 'Reviews and trust',
      items: [
        { label: 'Review queue', href: '/reviews', icon: 'list', count: q.waiting },
        { label: 'Reports', href: '/reports', icon: 'flag', count: rep.open },
      ],
    });
  }
  if (CATALOG.includes(role)) {
    nav.push({
      title: 'Catalog',
      items: [
        { label: 'Listings', href: '/listings', icon: 'shop' },
        { label: 'Needs', href: '/needs', icon: 'grid' },
      ],
    });
  }
  if (SAFETY.includes(role)) {
    const [n, help] = await Promise.all([scamReportCounts(c.var.deps), unreadNoCount(c.var.deps.db)]);
    nav.push({ title: 'Safety', items: [{ label: 'Scam reports', href: '/scam-reports', icon: 'shield', count: n.open }] });
    nav.push({ title: 'Help', items: [{ label: 'Help feedback', href: '/help-feedback', icon: 'chat', count: help }] });
  }
  if (AUDIT.includes(role)) nav.push({ title: 'Control', items: [{ label: 'Audit log', href: '/audit', icon: 'lock' }] });
  return { ...base, nav };
}
