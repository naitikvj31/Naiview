/** The team's emails about the team: each quarter's access review (K05) and a finished offboarding (K10). */
import type { Deps } from '../../platform/deps';
import type { Handler } from '../../platform/events';
import { emit } from '../../platform/store';
import { emailDate, sendEmail } from '../../views/email/send';
import { quarterDue, quarterName, quarterOf, quarterStart, type StaffRole } from './domain';
import * as repo from './repo';
import type { MemberRow } from './repo';
import { staffReviewNotices } from './tables';

const firstWord = (name: string) => name.split(/\s+/)[0] || 'there';
const sameRoles = (a: StaffRole[] | undefined, b: StaffRole[]) => !!a && [...a].sort().join() === [...b].sort().join();
const activeAdmins = (members: MemberRow[]) => members.filter((m) => m.state === 'active' && m.roles.includes('admin'));

/** The first run of each quarter asks the admins to check everyone's access (O05). It needs an admin and one more person, since nobody confirms their own. */
export async function askAccessReview(deps: Deps): Promise<{ accessReviewNotices: number }> {
  const active = (await repo.allMembers(deps.db)).filter((m) => m.state === 'active');
  if (active.length < 2 || !activeAdmins(active).length) return { accessReviewNotices: 0 };
  const now = deps.now();
  const quarter = quarterOf(now);
  const asked = await deps.db.transaction(async (tx) => {
    const [row] = await tx.insert(staffReviewNotices).values({ quarter, sentAt: now }).onConflictDoNothing().returning({ quarter: staffReviewNotices.quarter });
    if (row) await emit(tx, 'staff.access_review_due', { quarter }, now);
    return row ? 1 : 0;
  });
  return { accessReviewNotices: asked };
}

export const staffHandlers: Record<string, Handler> = {
  'staff.access_review_due': async (deps, p) => {
    const quarter = String(p.quarter);
    const [members, reviews] = await Promise.all([repo.allMembers(deps.db), repo.accessReviewsIn(deps.db, quarter)]);
    const confirmed = new Map(reviews.map((r) => [r.memberId, r.roles]));
    const open = members.filter((m) => m.state === 'active' && !sameRoles(confirmed.get(m.id), m.roles));
    const start = quarterStart(quarter);
    for (const admin of activeAdmins(members)) {
      const people = open.filter((m) => m.id !== admin.id).length;
      if (!people) continue;
      await sendEmail(deps, await deps.keys.decrypt(admin.emailEnc), 'K05', { firstName: firstWord(admin.name), quarter: quarterName(start), people, due: emailDate(quarterDue(start)), path: '/team' });
    }
  },
  'staff.removed': async (deps, p) => {
    const members = await repo.allMembers(deps.db);
    const gone = members.find((m) => m.id === p.memberId);
    if (gone?.state !== 'left') return;
    const byName = members.find((m) => m.id === p.by)?.name ?? 'An admin';
    for (const admin of activeAdmins(members)) {
      await sendEmail(deps, await deps.keys.decrypt(admin.emailEnc), 'K10', {
        firstName: firstWord(admin.name),
        by: admin.id === p.by ? 'you' : byName,
        person: gone.name,
        date: emailDate(new Date(String(p.at))),
        steps: ['Signed out of the staff console on every device', 'Passkeys deleted, so they can’t sign back in', 'Their past actions kept in the audit log'],
      });
    }
  },
};
