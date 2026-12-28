/** G13: the desk's answer to a name, category or logo change, to the person who asked. */
import type { Deps } from '../../platform/deps';
import { sendEmail } from '../../views/email/send';
import { categoryById, changeById, listingById, logoById } from '../catalog';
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
      takenDown: false,
      promises: p.hadPromises === true,
    });
  },
  'listing.logo_decided': async (deps, p) => {
    const x = typeof p.id === 'string' ? await logoById(deps.db, p.id) : undefined;
    if (!x?.askedBy || x.status === 'waiting') return;
    const [to, l] = await Promise.all([recipientOf(deps, x.askedBy), listingById(deps.db, x.listingId)]);
    if (!to || !l) return;
    await sendEmail(deps, to.email, 'G13', {
      firstName: to.firstName,
      business: l.companyName,
      product: l.name,
      what: 'logo',
      from: p.replaced === true ? 'the old one' : 'your initials',
      to: 'the one you sent',
      approved: x.status === 'live',
      takenDown: x.status === 'taken_down',
      reason: x.answer ?? '',
      path: `/business/listings/${l.slug}/details#logo`,
      promises: false,
    });
  },
};
