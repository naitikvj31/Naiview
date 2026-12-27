/** K11: a new review or ban appeal goes to everyone who may decide it, so it doesn't wait unseen. */
import type { Deps } from '../../platform/deps';
import { emailDate, sendEmail } from '../../views/email/send';
import { listingById } from '../catalog';
import { BAN_REASONS, banAppealForTeam } from '../identity';
import { appealForTeam } from '../reviews';
import { activeWith, contactOf } from '../staff';
import { FIRST } from './appeal-views';
import { APPEALS, LOCK } from './shell';

/** The team works in India time, so its deadlines show in it. */
const TEAM_ZONE = 'Asia/Kolkata';

export const deskHandlers: Record<string, (deps: Deps, p: Record<string, unknown>) => Promise<void>> = {
  'review.appealed': async (deps, p) => {
    const a = await appealForTeam(deps.db, String(p.appealId));
    const listing = a ? await listingById(deps.db, a.listingId) : undefined;
    if (!a || !listing) return;
    // Whoever made the first decision never decides the appeal.
    for (const m of (await activeWith(deps, APPEALS)).filter((x) => x.id !== a.firstBy)) {
      const to = await contactOf(deps, m.id);
      if (to) await sendEmail(deps, to.email, 'K11', { firstName: to.name.split(/\s+/)[0] || 'there', appealId: a.ref, about: `${FIRST[a.firstAction]} · ${listing.name}`, due: emailDate(a.dueAt, TEAM_ZONE), path: '/appeals' });
    }
  },
  'account.ban_appealed': async (deps, p) => {
    const b = await banAppealForTeam(deps.db, String(p.banId));
    if (!b?.appealDueAt) return;
    for (const m of (await activeWith(deps, LOCK)).filter((x) => x.id !== b.askedBy && x.id !== b.decidedBy)) {
      const to = await contactOf(deps, m.id);
      if (to) await sendEmail(deps, to.email, 'K11', { firstName: to.name.split(/\s+/)[0] || 'there', appealId: b.ref, about: `Account ban · ${BAN_REASONS[b.reason]}`, due: emailDate(b.appealDueAt, TEAM_ZONE), path: '/appeals' });
    }
  },
};
