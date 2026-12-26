/** G10: each winning product's owners hear at approval, before anyone else, with the announcement date. */
import type { Deps } from '../../platform/deps';
import { num } from '../../platform/text';
import { emailDate, sendEmail } from '../../views/email/send';
import { listingsByIds } from '../catalog';
import { AWARDS, seasonWins } from '../discovery';
import { recipientOf } from '../identity';
import { ownerIds } from '../vendors';

export const awardHandlers: Record<string, (deps: Deps, p: Record<string, unknown>) => Promise<void>> = {
  'awards.approved': async (deps, p) => {
    const wins = await seasonWins(deps.db, String(p.seasonId));
    const listings = new Map((await listingsByIds(deps.db, [...new Set(wins.map((w) => w.listingId))])).map((l) => [l.id, l]));
    for (const w of wins) {
      const l = listings.get(w.listingId);
      if (!l?.vendorId) continue;
      for (const id of await ownerIds(deps, l.vendorId)) {
        const to = await recipientOf(deps, id);
        if (!to) continue;
        await sendEmail(deps, to.email, 'G10', {
          firstName: to.firstName,
          business: l.companyName,
          product: l.name,
          award: `${AWARDS[w.kind].name} in ${w.category}, ${w.season.label}`,
          basis: `${num(w.count)} verified reviews`,
          announce: emailDate(w.season.announceAt),
          kitPath: `/business/listings/${l.slug}/awards`,
        });
      }
    }
  },
};
