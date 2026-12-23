/**
 * Screen S03, the business dashboard: a health score made of five parts a business can act on. Only the business sees
 * it. It never changes a rating, a rank or a Trust Map position.
 */
import type { ListingRow } from '../catalog';
import type { ReviewPulse } from '../reviews';

export const HEALTH = { minForRating: 3, recentDays: 90, recentTarget: 10, priceDays: 90 };

type PartKey = 'rating' | 'recent' | 'replies' | 'proof' | 'profile';
interface HealthPart {
  key: PartKey;
  label: string;
  /** 0 to 100, or null while there isn't enough to measure. */
  score: number | null;
  hint: string | null;
}
export interface Health {
  /** The average of the parts that can be measured. */
  score: number;
  parts: HealthPart[];
}

type Profile = Pick<ListingRow, 'tagline' | 'description' | 'pricing' | 'attributes'>;

const FACTS: [string, (l: Profile) => boolean][] = [
  ['a tagline', (l) => l.tagline.trim() !== ''],
  ['a description', (l) => l.description.trim() !== ''],
  ['pricing', (l) => (l.pricing?.plans.length ?? 0) > 0],
  ['3 features', (l) => (l.attributes.features?.length ?? 0) >= 3],
  ['integrations', (l) => (l.attributes.integrations?.length ?? 0) > 0],
  ['the year founded', (l) => !!l.attributes.founded],
  ['team size', (l) => !!l.attributes.teamSize],
  ['languages', (l) => (l.attributes.languages?.length ?? 0) > 0],
  ['support hours', (l) => !!l.attributes.supportHours],
];

export function pricesStale(l: Pick<ListingRow, 'pricing'>, now: Date): boolean {
  const at = l.pricing?.plans.length ? Date.parse(l.pricing.checkedAt) : NaN;
  return Number.isFinite(at) && now.getTime() - at > HEALTH.priceDays * 86_400_000;
}

function list(items: string[]): string {
  return items.length < 2 ? (items[0] ?? '') : `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`;
}

function profilePart(l: Profile, now: Date): HealthPart {
  const missing = FACTS.filter(([, has]) => !has(l)).map(([name]) => name);
  const stale = pricesStale(l, now);
  // Fresh prices count as one more fact, so a full profile with old prices never reaches 100.
  const score = Math.round(((FACTS.length - missing.length + (stale || !l.pricing?.plans.length ? 0 : 1)) / (FACTS.length + 1)) * 100);
  const named = missing.length > 3 ? `${missing.slice(0, 3).join(', ')} and ${missing.length - 3} more` : list(missing);
  const hint = missing.length ? `Add ${named}.` : stale ? `Check your prices: they drop out of search after ${HEALTH.priceDays} days.` : null;
  return { key: 'profile', label: 'Profile complete', score, hint };
}

export function healthOf(p: ReviewPulse, replyRate: number | null, l: Profile, now: Date): Health {
  const avg = p.live ? p.ratingSum / p.live : 0;
  const recent = Math.min(100, Math.round((p.last90 / HEALTH.recentTarget) * 100));
  const parts: HealthPart[] = [
    {
      key: 'rating',
      label: 'Rating quality',
      score: p.live >= HEALTH.minForRating ? Math.round(((avg - 1) / 4) * 100) : null,
      hint: p.live >= HEALTH.minForRating ? null : `Shows after ${HEALTH.minForRating} live reviews.`,
    },
    {
      key: 'recent',
      label: 'Recent reviews',
      score: recent,
      hint: recent < 100 ? `${p.last90} in the last ${HEALTH.recentDays} days. ${HEALTH.recentTarget} or more scores 100.` : null,
    },
    {
      key: 'replies',
      label: 'Reply speed',
      score: replyRate,
      hint: replyRate === null ? 'Shows once 3 reviews are 2 days old.' : replyRate < 100 ? 'Share of reviews answered within 2 days.' : null,
    },
    {
      key: 'proof',
      label: 'Proof of use',
      score: p.live ? Math.round((p.verified / p.live) * 100) : null,
      hint: p.live ? null : 'Shows after the first live review.',
    },
    profilePart(l, now),
  ];
  const measured = parts.flatMap((x) => (x.score === null ? [] : [x.score]));
  return { score: Math.round(measured.reduce((a, b) => a + b, 0) / measured.length), parts };
}
