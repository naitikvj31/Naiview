/** G08: a promise reviewers have now confirmed. Its badge shows on the page from then; the email says where to get it. */
import type { Deps } from '../../platform/deps';
import { num } from '../../platform/text';
import { sendEmail } from '../../views/email/send';
import { listingById, needsOf } from '../catalog';
import { promiseState, statsFor } from '../discovery';
import { recipientOf } from '../identity';
import { leadIds } from '../vendors';
import { keptBadges } from './tables';

async function tellKept(deps: Deps, p: Record<string, unknown>): Promise<void> {
  const l = typeof p.listingId === 'string' ? await listingById(deps.db, p.listingId) : undefined;
  if (!l?.vendorId || l.state !== 'claimed' || !l.promises.length) return;
  const answers = (await statsFor(deps.db, [l.id])).get(l.id)?.needs ?? {};
  const kept = l.promises.filter((id) => promiseState(answers[id]) === 'kept');
  if (!kept.length) return;
  const now = deps.now();
  // Two reviews landing together both see it kept; only the one that records it first sends.
  const told = await deps.db
    .insert(keptBadges)
    .values(kept.map((needId) => ({ listingId: l.id, needId, toldAt: now })))
    .onConflictDoNothing()
    .returning({ needId: keptBadges.needId });
  if (!told.length) return;
  const [needs, leads] = await Promise.all([needsOf(deps.db, l.primaryCategoryId), leadIds(deps, l.vendorId)]);
  const people = (await Promise.all(leads.map((id) => recipientOf(deps, id)))).filter((to) => to !== null);
  for (const { needId } of told) {
    const need = needs.find((n) => n.id === needId);
    const a = answers[needId];
    if (!need || !a) continue;
    for (const to of people) {
      await sendEmail(deps, to.email, 'G08', {
        firstName: to.firstName,
        business: l.companyName,
        product: l.name,
        badge: `Promise kept: ${need.name}`,
        basis: `${num(a.yes)} of ${num(a.total)} reviewers saying it works`,
        kitPath: `/business/listings/${l.slug}/promises`,
      });
    }
  }
}

/** Answers change when a review goes live, comes back on appeal, or is edited. */
export const keptHandlers: Record<string, (deps: Deps, p: Record<string, unknown>) => Promise<void>> = {
  'review.published': tellKept,
  'review.status_changed': tellKept,
  'review.edited': tellKept,
};

