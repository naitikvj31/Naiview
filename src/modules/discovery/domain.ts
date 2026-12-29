/** Ranking, index rules and search-page templates (sections 8, 16 and 87). Pure functions only. */
import { plural } from '../../platform/text';

const PRIOR_WEIGHT = 10;

/** Recency weight: 1.0 for the last 12 months, 0.5 for 12-24 months, 0.25 after that. */
export function recencyWeight(ageDays: number): number {
  return ageDays <= 365 ? 1 : ageDays <= 730 ? 0.5 : 0.25;
}

/** S = (C·m + Σ wᵢrᵢ) / (C + Σ wᵢ): small samples are pulled toward the category mean m. */
export function adjustedScore(weightedSum: number, weightTotal: number, categoryMean: number, c = PRIOR_WEIGHT): number {
  return (c * categoryMean + weightedSum) / (c + weightTotal);
}

/** Section 8: with fewer than 3 published reviews no average is shown. */
export const MIN_REVIEWS_FOR_AVERAGE = 3;
/** Section 52: a part's average, the recommend share and a feature's thumbs show from this many answers. */
export const MIN_ANSWERS_SHOWN = 5;

export const INDEX_RULES = {
  /** Product reviews: 3+ published reviews. */
  product: (reviewCount: number) => reviewCount >= 3,
  /** Best in a category: 5+ products with 3+ reviews. */
  category: (listingsWith3: number) => listingsWith3 >= 5,
  /** Alternatives: 4+ alternatives with 3+ reviews. */
  alternatives: (alternativesWith3: number) => alternativesWith3 >= 4,
  /** Compare two: both have 5+ reviews. */
  compare: (a: number, b: number) => a >= 5 && b >= 5,
  /** Pricing: published and checked in the last 90 days. */
  pricing: (hasPlans: boolean, checkedDaysAgo: number) => hasPlans && checkedDaysAgo <= 90,
  /** Best for one need: 4+ products with enough answers. */
  need: (ranked: number) => ranked >= 4,
  /** Trust Map: 3+ products on it. */
  trustMap: (onMap: number) => onMap >= 3,
};

/**
 * A sitemap file may hold 50,000 addresses. A product has up to 3 pages, and 20 products make 190 pairs, so product
 * files stay under it and the compare file does up to 260 categories. The questions file takes the most recently
 * answered questions, each with at most one product list beside it.
 */
export const SITEMAP = { listingsPerFile: 15_000, comparedPerCategory: 20, questionsPerFile: 20_000 };

const YEAR_MONTH = new Intl.DateTimeFormat('en-CA', { year: 'numeric', month: '2-digit', timeZone: 'UTC' });

/**
 * Section 87: the year goes in a title only after January's data refresh. In January (UTC) titles
 * carry no year; from 1 February they carry the current one.
 */
export function titleYear(now: Date): string | null {
  const [y, m] = YEAR_MONTH.format(now).split('-');
  return m === '01' ? null : y!;
}

const SITE_SUFFIX = ' | NaiView';
const TITLE_MIN = 30;
const TITLE_MAX = 60;
const DESC_MIN = 70;
const DESC_MAX = 155;

/**
 * Picks the longest candidate whose full title ("… | NaiView") fits 30 to 60 characters.
 * Candidates go from most to least descriptive.
 */
export function pickTitle(candidates: string[]): string {
  const full = candidates.map((c) => c + SITE_SUFFIX);
  const fits = full.filter((t) => t.length >= TITLE_MIN && t.length <= TITLE_MAX);
  if (fits.length) return fits.sort((a, b) => b.length - a.length)[0]!;
  const short = full.filter((t) => t.length <= TITLE_MAX).sort((a, b) => b.length - a.length)[0];
  if (short) return short;
  const base = candidates[candidates.length - 1] ?? 'NaiView';
  return base.slice(0, TITLE_MAX - SITE_SUFFIX.length - 1).trimEnd() + '…' + SITE_SUFFIX;
}

/** A product's reviews page as search shows it. The page and its business's Getting found page both use this. */
export function reviewsPageMeta(l: { name: string; companyName: string }, count: number, average: number | null, listName: string, now: Date, pageNote = ''): { title: string; description: string } {
  const year = titleYear(now);
  return {
    title: pickTitle(
      year
        ? [
            `${l.name} reviews ${year}: pricing, pros and cons${pageNote}`,
            `${l.name} reviews ${year}: pricing and alternatives${pageNote}`,
            `${l.name} reviews and pricing ${year}${pageNote}`,
            `${l.name} reviews ${year}${pageNote}`,
            `${l.name} reviews${pageNote}`,
          ]
        : [`${l.name} reviews: pricing, pros and cons${pageNote}`, `${l.name} reviews: pricing and alternatives${pageNote}`, `${l.name} reviews and pricing${pageNote}`, `${l.name} reviews${pageNote}`],
    ),
    description: pickDescription([
      count > 0 ? `Read ${plural(count, 'review')} of ${l.name} by ${l.companyName} from businesses in India.` : `${l.name} by ${l.companyName}: no published reviews yet. Used it? Write the first review.`,
      ...(average !== null ? [`Rated ${average.toFixed(1)} out of 5.`] : []),
      [`See pricing in USD, pros and cons, and the best ${listName} alternatives.`, 'See pricing in USD, pros and cons, and alternatives.', 'See pricing and alternatives.'],
    ]),
  };
}

/**
 * Joins sentences in order, skipping any that would push the description past 155 characters.
 * A slot may offer choices, longest first: the first one that still fits is used.
 */
export function pickDescription(slots: (string | string[])[]): string {
  let out = '';
  for (const slot of slots) {
    for (const s of typeof slot === 'string' ? [slot] : slot) {
      const next = out ? `${out} ${s}` : s;
      if (next.length <= DESC_MAX) {
        out = next;
        break;
      }
    }
  }
  if (!out) {
    const first = slots[0];
    out = (typeof first === 'string' ? first : (first?.[first.length - 1] ?? '')).slice(0, DESC_MAX - 1).trimEnd() + '…';
  }
  return out;
}

/** Template checks from section 87. Returns the problems; empty means it passes. */
export function checkTitle(t: string): string[] {
  const p: string[] = [];
  if (t.length < TITLE_MIN || t.length > TITLE_MAX) p.push(`title is ${t.length} characters; use ${TITLE_MIN} to ${TITLE_MAX}`);
  if (!t.endsWith(SITE_SUFFIX)) p.push('title must end with "| NaiView"');
  if (/\b[A-Z]{5,}\b/.test(t.replace(/NaiView|CRM|GST|HR|AI|API|ERP|SEO|USD/g, ''))) p.push('no shouting in capital letters');
  if (/#1\b/.test(t)) p.push('no "#1"');
  return p;
}

export function checkDescription(d: string): string[] {
  const p: string[] = [];
  if (d.length < DESC_MIN || d.length > DESC_MAX) p.push(`description is ${d.length} characters; use ${DESC_MIN} to ${DESC_MAX}`);
  return p;
}

/** A compare page holds 2 to 4 products; the compare bar stops at the same number. */
export const COMPARE_MAX = 4;

/** One address per set of products: slugs in A to Z order, joined by "-vs-". */
export function comparePath(...slugs: string[]): string {
  return `/compare/${[...slugs].sort().join('-vs-')}`;
}

/**
 * Splits "a-vs-b", up to "a-vs-b-vs-c-vs-d". Slugs never contain "-vs-" on their own, so the split
 * is unambiguous. Null for fewer than 2 or more than 4 products, a repeated product, or a bad slug.
 */
export function parseCompare(path: string): string[] | null {
  const parts = path.split('-vs-');
  if (parts.length < 2 || parts.length > COMPARE_MAX) return null;
  if (!parts.every((p) => /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(p))) return null;
  return new Set(parts).size === parts.length ? parts : null;
}

// ---- Needs: does it do the job? ----------------------------------------------------------------------

export interface NeedAnswers {
  yes: number;
  total: number;
}

export const NEEDS = {
  /** How many needs a buyer can match at once. */
  pickMax: 4,
  /** Answers before a need shows or ranks, so one opinion can't decide it. */
  minAnswers: 3,
  /** Answers before a promise counts as kept or not. */
  promiseAnswers: 5,
  kept: 0.8,
  partly: 0.5,
  /** Pulls a product with few answers toward the category's average share. */
  priorWeight: 5,
} as const;

export const enoughAnswers = (n: NeedAnswers | undefined): n is NeedAnswers => (n?.total ?? 0) >= NEEDS.minAnswers;

/** Whether a business keeps what it promised. Only reviewers' answers count. */
export type PromiseState = 'kept' | 'partly' | 'not_kept' | 'waiting';

export function promiseState(n: NeedAnswers | undefined): PromiseState {
  if (!n || n.total < NEEDS.promiseAnswers) return 'waiting';
  const share = n.yes / n.total;
  return share >= NEEDS.kept ? 'kept' : share >= NEEDS.partly ? 'partly' : 'not_kept';
}

/**
 * Orders products by how well they meet every need asked for. Each product comes with one count per need; one that lacks
 * answers to any of them is left out. Equal scores keep the order they came in, which is the category's own.
 */
export function rankByNeeds<T extends { counts: (NeedAnswers | undefined)[] }>(rows: T[], needCount: number): T[] {
  const means = Array.from({ length: needCount }, (_, i) => {
    const yes = rows.reduce((t, r) => t + (r.counts[i]?.yes ?? 0), 0);
    const total = rows.reduce((t, r) => t + (r.counts[i]?.total ?? 0), 0);
    return total ? yes / total : 0;
  });
  return rows
    .filter((r) => r.counts.length === needCount && r.counts.every(enoughAnswers))
    .map((r) => ({ r, score: r.counts.reduce((t, n, i) => t + adjustedScore(n!.yes, n!.total, means[i]!, NEEDS.priorWeight), 0) }))
    .sort((a, b) => b.score - a.score)
    .map((x) => x.r);
}

/** What one live review adds to a product's numbers. */
export interface Fact {
  rating: number;
  /** Stars per part, 0 for “Didn’t use it”. */
  parts: object;
  needAnswers: Record<string, boolean>;
  featureThumbs: Record<string, boolean>;
  recommendScore: number;
  source: string;
  verificationLevel: number;
}

export interface Tally {
  reviewCount: number;
  ratingSum: number;
  starCounts: [number, number, number, number, number];
  /** Sum and count per part; “Didn’t use it” (0) is left out, never counted as zero. */
  parts: Record<string, { sum: number; count: number }>;
  needs: Record<string, { yes: number; total: number }>;
  features: Record<string, { yes: number; total: number }>;
  /** Chose 9 or 10. */
  promoters: number;
  sources: Record<string, { sum: number; count: number }>;
  verifiedCount: number;
}

/** Adds up live reviews the way the product page shows them (section 52). Each review counts once, verified or not. */
export function tally(facts: Fact[]): Tally {
  const t: Tally = { reviewCount: facts.length, ratingSum: 0, starCounts: [0, 0, 0, 0, 0], parts: {}, needs: {}, features: {}, promoters: 0, sources: {}, verifiedCount: 0 };
  for (const f of facts) {
    t.ratingSum += f.rating;
    t.starCounts[f.rating - 1]! += 1;
    if (f.recommendScore >= 9) t.promoters += 1;
    if (f.verificationLevel >= 2) t.verifiedCount += 1;
    for (const [k, v] of Object.entries(f.parts) as [string, number][]) {
      if (v > 0) {
        const p = (t.parts[k] ??= { sum: 0, count: 0 });
        p.sum += v;
        p.count += 1;
      }
    }
    for (const [id, works] of Object.entries(f.needAnswers)) {
      const n = (t.needs[id] ??= { yes: 0, total: 0 });
      n.total += 1;
      if (works) n.yes += 1;
    }
    for (const [name, up] of Object.entries(f.featureThumbs)) {
      const x = (t.features[name] ??= { yes: 0, total: 0 });
      x.total += 1;
      if (up) x.yes += 1;
    }
    const s = (t.sources[f.source] ??= { sum: 0, count: 0 });
    s.sum += f.rating;
    s.count += 1;
  }
  return t;
}

export function pct(part: number, whole: number): number {
  return whole > 0 ? Math.round((part / whole) * 100) : 0;
}

export function avg(sum: number, count: number): number | null {
  return count > 0 ? Math.round((sum / count) * 10) / 10 : null;
}

/** The reviews widget (S07): how many it shows, and the star filters a business may pick. */
export const WIDGET = { reviews: 6, mins: [0, 3, 4] as const };

/** Said on the widget whenever it filters, next to the overall rating from every review. It can't be turned off. */
export const widgetFilter = (min: number): string | null => (min ? `Showing ${min}–5 star reviews` : null);
