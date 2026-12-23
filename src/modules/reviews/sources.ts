/** Where a review came from (Z07). The source is fixed when the review is written; only a trust lead corrects it, with a reason. */
import { eq } from 'drizzle-orm';
import type { Deps } from '../../platform/deps';
import type { FieldError } from '../../platform/forms';
import { audit, emit } from '../../platform/store';
import { isPublicId } from './domain';
import { isLive } from './repo';
import { reviews } from './tables';

export const SOURCE_FIX = { reasonMin: 20, reasonMax: 300 };
/** Incentivized comes only from NaiView reward campaigns, which aren't built, so nobody can set it by hand. */
const FIXABLE_SOURCES = ['organic', 'invited'] as const;
type FixableSource = (typeof FIXABLE_SOURCES)[number];

export type SourceFix = 'ok' | 'missing' | 'same';

export async function correctSource(deps: Deps, staffId: string, publicId: string, to: FixableSource, reason: string): Promise<SourceFix> {
  if (!isPublicId(publicId)) return 'missing';
  const now = deps.now();
  return deps.db.transaction(async (tx) => {
    const [r] = await tx
      .select({ id: reviews.id, listingId: reviews.listingId, source: reviews.source, status: reviews.status })
      .from(reviews)
      .where(eq(reviews.publicId, publicId))
      .limit(1)
      .for('update');
    if (!r || !isLive(r.status)) return 'missing';
    if (r.source === to) return 'same';
    await tx.update(reviews).set({ source: to }).where(eq(reviews.id, r.id));
    await audit(tx, { actorKind: 'staff', actorId: staffId, action: 'review.source_corrected', target: publicId, detail: { from: r.source, to, reason } }, now);
    // The product's numbers and every cached copy of its pages change with it.
    await emit(tx, 'review.source_changed', { reviewId: r.id, listingId: r.listingId }, now);
    return 'ok';
  });
}

export interface SourceFixForm {
  review: string;
  to: string;
  reason: string;
}

export type SourceFixCheck = { ok: true; value: { publicId: string; to: FixableSource; reason: string } } | { ok: false; errors: FieldError[] };

/** Takes the ID as staff see it (R-ABCD1234) or bare. */
export function checkSourceFix(f: SourceFixForm): SourceFixCheck {
  const errors: FieldError[] = [];
  const publicId = f.review.trim().toLowerCase().replace(/^r-/, '');
  if (!isPublicId(publicId)) errors.push({ field: 'review', message: 'Enter the review ID, like R-AB12CD34.' });
  const to = (FIXABLE_SOURCES as readonly string[]).includes(f.to) ? (f.to as FixableSource) : null;
  if (!to) errors.push({ field: 'to', message: 'Choose the right source.' });
  const reason = f.reason.trim().replace(/\s+/g, ' ');
  if (reason.length < SOURCE_FIX.reasonMin) errors.push({ field: 'reason', message: `Say why in at least ${SOURCE_FIX.reasonMin} characters.` });
  else if (reason.length > SOURCE_FIX.reasonMax) errors.push({ field: 'reason', message: `Keep it to ${SOURCE_FIX.reasonMax} characters.` });
  return errors.length || !to ? { ok: false, errors } : { ok: true, value: { publicId, to, reason } };
}
