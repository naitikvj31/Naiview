/** Emails about suggested fixes (G11, G12). Apart from the routes so the service can merge them without a cycle. */
import type { Deps } from '../../platform/deps';
import { emailDate, sendEmail } from '../../views/email/send';
import { FIX_FIELD_LABEL, fixById, listingById } from '../catalog';
import { recipientOf } from '../identity';
import { activeWithRoles } from './repo';

const EDITORS = ['owner', 'admin', 'editor'];

/** The source as people read it: the site and path, without https://. */
export const sourceWords = (url: string) => url.replace(/^https:\/\//, '').replace(/\/$/, '');

/** G11 to the owners and editors when a buyer suggests a fix; G12 when the desk has checked it. */
export const fixEmailHandlers: Record<string, (deps: Deps, p: Record<string, unknown>) => Promise<void>> = {
  'listing.fix_suggested': async (deps, p) => {
    const fix = await fixById(deps.db, String(p.id));
    const l = fix ? await listingById(deps.db, fix.listingId) : undefined;
    if (!fix || !l?.vendorId || fix.status !== 'open') return;
    for (const id of await activeWithRoles(deps.db, l.vendorId, EDITORS)) {
      const to = await recipientOf(deps, id);
      if (!to) continue;
      await sendEmail(deps, to.email, 'G11', {
        firstName: to.firstName, business: l.companyName, product: l.name, field: FIX_FIELD_LABEL[fix.field], shown: fix.shown ?? 'Nothing yet', suggested: fix.suggested,
        source: sourceWords(fix.sourceUrl), due: emailDate(fix.dueAt), path: `/business/listings/${l.slug}/fixes/${fix.ref}`,
      });
    }
  },
  'listing.fix_checked': async (deps, p) => {
    const fix = await fixById(deps.db, String(p.id));
    const l = fix ? await listingById(deps.db, fix.listingId) : undefined;
    if (!fix || !l?.vendorId || (fix.status !== 'right' && fix.status !== 'changed')) return;
    for (const id of await activeWithRoles(deps.db, l.vendorId, EDITORS)) {
      const to = await recipientOf(deps, id);
      if (!to) continue;
      await sendEmail(deps, to.email, 'G12', {
        firstName: to.firstName, business: l.companyName, product: l.name, field: FIX_FIELD_LABEL[fix.field], value: fix.note ?? fix.suggested, source: sourceWords(fix.sourceUrl),
        changed: fix.status === 'changed', path: `/business/listings/${l.slug}/details`,
      });
    }
  },
};
