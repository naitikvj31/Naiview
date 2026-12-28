/** G08: a promise reviewers have now confirmed. Its badge shows on the page from then; the email says where to get it. */
import type { Deps } from '../../platform/deps';
import { emitMany } from '../../platform/store';
import { num } from '../../platform/text';
import { sendEmail } from '../../views/email/send';
import { listingById, needsOf } from '../catalog';
import { promiseState, statsFor } from '../discovery';
import { recipientOf } from '../identity';
import { leadIds } from '../vendors';
import { keptBadges } from './tables';

async function keptOf(deps: Deps, listingId: unknown) {
  const l = typeof listingId === 'string' ? await listingById(deps.db, listingId) : undefined;
  if (!l?.vendorId || l.state !== 'claimed' || !l.promises.length) return null;
  const answers = (await statsFor(deps.db, [l.id])).get(l.id)?.needs ?? {};
  return { l, vendorId: l.vendorId, answers, kept: l.promises.filter((id) => promiseState(answers[id]) === 'kept') };
}

async function noteKept(deps: Deps, p: Record<string, unknown>): Promise<void> {
  const k = await keptOf(deps, p.listingId);
  if (!k?.kept.length) return;
  const now = deps.now();
  const leads = await leadIds(deps, k.vendorId);
  await deps.db.transaction(async (tx) => {
    // Two reviews landing together both see it kept; only the one that records it first tells anyone.
    const first = await tx
      .insert(keptBadges)
      .values(k.kept.map((needId) => ({ listingId: k.l.id, needId, toldAt: now })))
      .onConflictDoNothing()
      .returning({ needId: keptBadges.needId });
    await emitMany(tx, 'promise.kept', first.flatMap(({ needId }) => leads.map((userId) => ({ listingId: k.l.id, needId, userId }))), now);
  });
}

/** One event per person, so an email that fails is tried again without repeating the others. */
async function tellKept(deps: Deps, p: Record<string, unknown>): Promise<void> {
  const k = await keptOf(deps, p.listingId);
  const needId = String(p.needId);
  const userId = String(p.userId);
  const a = k?.answers[needId];
  // The promise, its answers or their place on the team may have changed since.
  if (!k?.kept.includes(needId) || !a || !(await leadIds(deps, k.vendorId)).includes(userId)) return;
  const [needs, to] = await Promise.all([needsOf(deps.db, k.l.primaryCategoryId), recipientOf(deps, userId)]);
  const need = needs.find((n) => n.id === needId);
  if (!need || !to) return;
  await sendEmail(deps, to.email, 'G08', {
    firstName: to.firstName,
    business: k.l.companyName,
    product: k.l.name,
    badge: `Promise kept: ${need.name}`,
    basis: `${num(a.yes)} of ${num(a.total)} reviewers saying it works`,
    kitPath: `/business/listings/${k.l.slug}/badges?show=promise-${need.slug}`,
  });
}

/** Answers change when a review goes live, comes back on appeal, or is edited. */
export const keptHandlers: Record<string, (deps: Deps, p: Record<string, unknown>) => Promise<void>> = {
  'review.published': noteKept,
  'review.status_changed': noteKept,
  'review.edited': noteKept,
  'promise.kept': tellKept,
};
