/** G13: the desk's answer to a name or category change, to the person who asked. */
import type { Deps } from '../../platform/deps';
import { sendEmail } from '../../views/email/send';
import { categoryById, changeById, listingById } from '../catalog';
import { recipientOf } from '../identity';

export const changeMailHandlers: Record<string, (deps: Deps, p: Record<string, unknown>) => Promise<void>> = {
  'listing.change_decided': async (deps, p) => {
    const c = typeof p.id === 'string' ? await changeById(deps.db, p.id) : undefined;
    if (!c?.askedBy || c.status === 'open') return;
    const [to, l, cat] = await Promise.all([recipientOf(deps, c.askedBy), listingById(deps.db, c.listingId), c.toCategoryId ? categoryById(deps.db, c.toCategoryId) : undefined]);
    if (!to || !l) return;
    await sendEmail(deps, to.email, 'G13', {
      firstName: to.firstName,
      business: l.companyName,
      product: l.name,
      what: c.what,
      from: c.fromText,
      to: c.toName ?? cat?.name ?? 'another category',
      approved: c.status === 'approved',
      reason: c.answer ?? '',
      path: `/business/listings/${l.slug}/change`,
      promises: p.hadPromises === true,
    });
  },
};
