/** The business sanction ladder's rules (G14, G15, G17, G18), shared by the desk form and the service. */
import type { FieldError } from '../../platform/forms';

const STEPS = ['warning', 'strike', 'closed', 'alert'] as const;
export type Step = (typeof STEPS)[number];

/** Why a strike's reviews go: the public note on the page says it. */
export const STRIKE_REASONS = ['incentive_hidden', 'fake', 'conflict'] as const;
type StrikeReason = (typeof STRIKE_REASONS)[number];

/** A warning or strike stays on record for `days`; the other two last that long once approved. */
export const SANCTION = { findingMin: 20, findingMax: 300, reviewsMax: 50, days: { warning: 365, strike: 365, closed: 365, alert: 90 } } as const;

export const STEP_NAME: Record<Step, string> = {
  warning: 'Warning',
  strike: 'Strike',
  closed: 'Review collection closed for a year',
  alert: 'Consumer alert for 90 days',
};

/** These stop collection or speak to the public, so a second person approves them. */
export const needsApproval = (s: Step): boolean => s === 'closed' || s === 'alert';

/** The banner on the product page and the line quoted in G18. Dated, and the same words for every case. */
export const alertText = (company: string, date: string): string => `On ${date}, NaiView found that ${company} broke the review guidelines. Read its reviews with care.`;

export interface SanctionForm {
  product: string;
  step: string;
  finding: string;
  reviews: string;
  reason: string;
}

export interface SanctionInput {
  slug: string;
  step: Step;
  finding: string;
  /** Public review IDs, lower case, without the R-. */
  reviewIds: string[];
  reason: StrikeReason | null;
}

const isStep = (s: string): s is Step => (STEPS as readonly string[]).includes(s);
const isReason = (s: string): s is StrikeReason => (STRIKE_REASONS as readonly string[]).includes(s);

export function checkSanction(f: SanctionForm): { ok: true; value: SanctionInput } | { ok: false; errors: FieldError[] } {
  const errors: FieldError[] = [];
  const slug = /([a-z0-9-]+)\/?(?:reviews\/?)?$/.exec(f.product.trim().toLowerCase().replace(/[?#].*$/, ''))?.[1] ?? '';
  if (!slug) errors.push({ field: 'product', message: 'Enter the product’s page address, like /products/patang-crm.' });
  if (!isStep(f.step)) errors.push({ field: 'step', message: 'Choose a step.' });
  // It ends “we found that …” in the email, so a capital and a closing full stop are dropped.
  let finding = f.finding.trim().replace(/\s+/g, ' ').replace(/[.\s]+$/, '');
  if (/^[A-Z][a-z]/.test(finding)) finding = finding[0]!.toLowerCase() + finding.slice(1);
  if (finding.length < SANCTION.findingMin) errors.push({ field: 'finding', message: `Write what you found in at least ${SANCTION.findingMin} characters.` });
  else if (finding.length > SANCTION.findingMax) errors.push({ field: 'finding', message: `Keep it to ${SANCTION.findingMax} characters.` });
  const words = f.reviews.split(/[\s,]+/).filter(Boolean);
  const reviewIds = [...new Set(words.map((w) => w.toLowerCase().replace(/^r-/, '')))];
  const reason = isReason(f.reason) ? f.reason : null;
  if (reviewIds.some((id) => !/^[0-9a-z]{8}$/.test(id))) errors.push({ field: 'reviews', message: 'Enter review IDs like R-AB12CD34, one per line.' });
  else if (reviewIds.length > SANCTION.reviewsMax) errors.push({ field: 'reviews', message: `Enter at most ${SANCTION.reviewsMax} reviews.` });
  else if (reviewIds.length && f.step !== 'strike') errors.push({ field: 'reviews', message: 'Only a strike removes reviews. Leave this empty, or choose Strike.' });
  else if (reviewIds.length && !reason) errors.push({ field: 'reason', message: 'Choose why the reviews go.' });
  if (errors.length || !isStep(f.step)) return { ok: false, errors };
  return { ok: true, value: { slug, step: f.step, finding, reviewIds, reason: reviewIds.length ? reason : null } };
}
