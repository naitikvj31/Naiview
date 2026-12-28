/** What a reviewer hears from the legal desk: a business's claim to answer (L02), part of their review taken down (L03), and that part back up. */
import type { Deps } from '../../platform/deps';
import { sendEmail } from '../../views/email/send';
import { notify, recipientOf } from '../identity';
import { writerOf } from '../reviews';
import { claimMail, lastDay, noticeMail, yourPart } from '../safety';

/** The writer, while their account is here. */
async function writer(deps: Deps, publicId: string) {
  const w = await writerOf(deps.db, publicId);
  const to = w ? await recipientOf(deps, w.authorId) : null;
  return w && to ? { ...w, ...to } : null;
}

export const legalMailHandlers: Record<string, (deps: Deps, p: Record<string, unknown>) => Promise<void>> = {
  'legal.claim_sent': async (deps, p) => {
    const m = await claimMail(deps.db, String(p.id));
    const w = m ? await writer(deps, m.reviewId) : null;
    if (!m || !w) return;
    const path = `/account/reviews/${m.reviewId}/claim?case=${m.ref}`;
    const due = lastDay(m.dueAt);
    await notify(deps.db, w.authorId, { key: `legal-claim:${String(p.id)}`, kind: 'reviews', text: `A company says your ${w.product} review is false. Send your side by ${due}.`, href: path }, deps.now());
    await sendEmail(deps, w.email, 'L02', { firstName: w.firstName, product: w.product, claim: m.claim, due, path, caseId: m.ref });
  },
  'legal.part_removed': async (deps, p) => {
    const m = await noticeMail(deps.db, String(p.id));
    const w = m?.down ? await writer(deps, m.reviewId) : null;
    if (!m || !w) return;
    const path = `/account/reviews/${m.reviewId}/counter-notice?case=${m.ref}`;
    await notify(deps.db, w.authorId, { key: `legal-copy:${String(p.id)}`, kind: 'reviews', text: `We removed ${yourPart(m.part)} of ${w.product} after a copyright notice.`, href: path }, deps.now());
    await sendEmail(deps, w.email, 'L03', { firstName: w.firstName, product: w.product, what: yourPart(m.part), claimant: m.claimant, live: w.live, path, caseId: m.ref });
  },
  // No email: the writer sent the counter-notice and waits for this; a notification is enough.
  'legal.put_back': async (deps, p) => {
    const m = await noticeMail(deps.db, String(p.id));
    const w = m && !m.down ? await writer(deps, m.reviewId) : null;
    if (!m || !w) return;
    const text = m.held
      ? `${m.ref} is closed: the claimant showed us no court case. Another copyright notice keeps ${yourPart(m.part)} of ${w.product} down.`
      : `We put ${yourPart(m.part)} of ${w.product} back up. The claimant showed us no court case.`;
    await notify(deps.db, w.authorId, { key: `legal-back:${String(p.id)}`, kind: 'reviews', text, href: `/account/reviews/${m.reviewId}/counter-notice?case=${m.ref}` }, deps.now());
  },
};
