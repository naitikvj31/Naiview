/** NaiView awards (W02, W07): fixed rules over verified reviews, one season a quarter. Nothing here reads a plan or a payment. */

export type AwardKind = 'top_rated' | 'customers_choice' | 'rising_star' | 'best_support' | 'easiest' | 'fast_responder' | 'high_trust';

export const AWARD_RULES = {
  /** Reviews published in the 12 months up to the cut-off count. */
  months: 12,
  topShare: 0.1,
  topMin: 50,
  choice: { rating: 4.5, recommend: 90, min: 100 },
  rising: { gain: 0.3, months: 6, min: 10 },
  partMin: 30,
  reply: { share: 90, days: 2, window: 90, min: 10 },
  trust: { share: 80, min: 30 },
  /** A product that lost an award can't win again for this long. */
  barMonths: 12,
  /** How long a won badge shows. */
  shownMonths: 12,
} as const;

const R = AWARD_RULES;

export const AWARDS: Record<AwardKind, { name: string; rule: string; score: string }> = {
  top_rated: { name: 'Top rated', rule: `Rating in the top 10% of its category, from ${R.topMin} or more verified reviews.`, score: 'Rating' },
  customers_choice: {
    name: 'Customers’ choice',
    rule: `Rating ${R.choice.rating} or more, ${R.choice.recommend}% or more would recommend (9 or 10), from ${R.choice.min} or more verified reviews.`,
    score: 'Would recommend',
  },
  rising_star: {
    name: 'Rising star',
    rule: `Rating up ${R.rising.gain} or more, and twice as many verified reviews, in the last ${R.rising.months} months against the ${R.rising.months} before, which had ${R.rising.min} or more.`,
    score: 'Rating gain',
  },
  best_support: { name: 'Best support', rule: `Support score in the top 10% of its category, from ${R.partMin} or more verified reviews that rate support.`, score: 'Support' },
  easiest: { name: 'Easiest to use', rule: `Everyday-use score in the top 10% of its category, from ${R.partMin} or more verified reviews that rate it.`, score: 'Everyday use' },
  fast_responder: {
    name: 'Fast responder',
    rule: `Replies to ${R.reply.share}% or more of verified reviews within ${R.reply.days} days, over the last ${R.reply.window} days, from ${R.reply.min} or more.`,
    score: 'Replied in 2 days',
  },
  high_trust: { name: 'High trust', rule: `${R.trust.share}% or more of ${R.trust.min} or more verified reviews have proof of use.`, score: 'Proof of use' },
};

export const AWARD_KINDS = Object.keys(AWARDS) as AwardKind[];

/** One quarter's awards: rules out on the 1st of the month before, reviews counted until the 15th, winners out on the 1st. */
export interface Season {
  id: string;
  label: string;
  rulesAt: Date;
  /** The first moment that no longer counts. */
  cutoff: Date;
  announceAt: Date;
}

const SEASON_ID = /^(20[2-9][0-9])-q([1-4])$/;

function seasonOf(year: number, q: number): Season {
  const month = (q - 1) * 3;
  return {
    id: `${year}-q${q}`,
    label: `Q${q} ${year}`,
    rulesAt: new Date(Date.UTC(year, month - 1, 1)),
    cutoff: new Date(Date.UTC(year, month - 1, 16)),
    announceAt: new Date(Date.UTC(year, month, 1)),
  };
}

export function seasonById(id: string): Season | null {
  const m = SEASON_ID.exec(id);
  return m ? seasonOf(Number(m[1]), Number(m[2])) : null;
}

/** The season still to be announced at `now`. */
export function nextSeason(now: Date): Season {
  const y = now.getUTCFullYear();
  const q = Math.floor(now.getUTCMonth() / 3) + 1;
  return q === 4 ? seasonOf(y + 1, 1) : seasonOf(y, q + 1);
}

export function seasonAfter(s: Season): Season {
  return nextSeason(s.announceAt);
}

/** The last day that counts, for "reviews counted until 15 Dec". */
export const lastCountedDay = (s: Season): Date => new Date(s.cutoff.getTime() - 86_400_000);

/** The moment a won badge stops showing: a year after its announcement. */
export const shownUntil = (s: Season): Date => new Date(Date.UTC(s.announceAt.getUTCFullYear(), s.announceAt.getUTCMonth() + R.shownMonths, 1));

/** The last day something still shows, for "shown until 31 Dec 2027" when it stops at midnight. */
export const lastDayBefore = (end: Date): Date => new Date(end.getTime() - 86_400_000);

/** A live review as the awards read it: verified only, so `level` is 2 or more. */
export interface AwardFact {
  listingId: string;
  rating: number;
  parts: Record<string, number>;
  recommendScore: number;
  level: number;
  publishedAt: Date;
  repliedAt: Date | null;
}

export interface Entrant {
  id: string;
  name: string;
  slug: string;
  categoryId: string;
  /** Held by a person for this season, with their reason. */
  held?: string;
  /** Lost an award within the bar: the day it was removed. */
  barred?: Date;
}

type Result = 'wins' | 'held' | 'barred' | 'short';

export interface Line {
  kind: AwardKind;
  categoryId: string;
  listingId: string;
  name: string;
  slug: string;
  /** Rating, a share in %, or the rating gain, as AWARDS[kind].score says. */
  value: number;
  count: number;
  rank: number | null;
  result: Result;
  /** Why it's short, held or barred. */
  note?: string;
}

/** Near misses kept per award and category, so a moderator sees who came closest. */
const SHORT_SHOWN = 5;

const avg = (xs: number[]): number => (xs.length ? xs.reduce((t, x) => t + x, 0) / xs.length : 0);
const share = (n: number, of: number): number => (of ? Math.round((n / of) * 100) : 0);
const round1 = (n: number): number => Math.round(n * 10) / 10;

interface Scored {
  value: number;
  count: number;
  /** Meets the rule, before holds and bars. */
  meets: boolean;
  short?: string;
}

function score(kind: AwardKind, facts: AwardFact[], cutoff: Date): Scored {
  const day = 86_400_000;
  switch (kind) {
    case 'top_rated': {
      const n = facts.length;
      return { value: round1(avg(facts.map((f) => f.rating))), count: n, meets: n >= R.topMin, short: `Under ${R.topMin} reviews` };
    }
    case 'customers_choice': {
      const n = facts.length;
      const rating = avg(facts.map((f) => f.rating));
      const rec = share(facts.filter((f) => f.recommendScore >= 9).length, n);
      const short = n < R.choice.min ? `Under ${R.choice.min} reviews` : rating < R.choice.rating ? `Rating under ${R.choice.rating}` : `Under ${R.choice.recommend}% recommend`;
      return { value: rec, count: n, meets: n >= R.choice.min && rating >= R.choice.rating && rec >= R.choice.recommend, short };
    }
    case 'rising_star': {
      const mid = cutoff.getTime() - R.rising.months * 30.44 * day;
      const late = facts.filter((f) => f.publishedAt.getTime() >= mid);
      const early = facts.filter((f) => f.publishedAt.getTime() < mid);
      const gain = round1(avg(late.map((f) => f.rating)) - avg(early.map((f) => f.rating)));
      const short = early.length < R.rising.min ? `Under ${R.rising.min} reviews before` : late.length < early.length * 2 ? 'Reviews not doubled' : `Up less than ${R.rising.gain}`;
      return { value: early.length ? gain : 0, count: late.length, meets: early.length >= R.rising.min && late.length >= early.length * 2 && gain >= R.rising.gain, short };
    }
    case 'best_support':
    case 'easiest': {
      const key = kind === 'best_support' ? 'support' : 'ease_of_use';
      const rated = facts.map((f) => f.parts[key] ?? 0).filter((v) => v > 0);
      return { value: round1(avg(rated)), count: rated.length, meets: rated.length >= R.partMin, short: `Under ${R.partMin} rate it` };
    }
    case 'fast_responder': {
      const from = cutoff.getTime() - R.reply.window * day;
      const to = cutoff.getTime() - R.reply.days * day;
      const counted = facts.filter((f) => f.publishedAt.getTime() >= from && f.publishedAt.getTime() < to);
      const quick = counted.filter((f) => f.repliedAt && f.repliedAt.getTime() - f.publishedAt.getTime() <= R.reply.days * day && f.repliedAt < cutoff).length;
      const s = share(quick, counted.length);
      return { value: s, count: counted.length, meets: counted.length >= R.reply.min && s >= R.reply.share, short: counted.length < R.reply.min ? `Under ${R.reply.min} reviews` : `Under ${R.reply.share}%` };
    }
    case 'high_trust': {
      const s = share(facts.filter((f) => f.level >= 3).length, facts.length);
      return { value: s, count: facts.length, meets: facts.length >= R.trust.min && s >= R.trust.share, short: facts.length < R.trust.min ? `Under ${R.trust.min} reviews` : `Under ${R.trust.share}%` };
    }
  }
}

const RANKED = new Set<AwardKind>(['top_rated', 'best_support', 'easiest']);

/** Places for a top-10% award: one in ten listed products, and at least one. */
export const placesFor = (listed: number): number => Math.max(1, Math.floor(listed * R.topShare));

/**
 * Every award, category by category. `listed` counts each category's public products, which sets the top-10% places;
 * `facts` are the verified live reviews counted this season. Plan, payment or sales contact are not inputs.
 */
export function judge(entrants: Entrant[], facts: AwardFact[], listed: Map<string, number>, cutoff: Date): Line[] {
  const byListing = new Map<string, AwardFact[]>();
  for (const f of facts) {
    if (f.level < 2 || f.publishedAt >= cutoff) continue;
    const list = byListing.get(f.listingId);
    if (list) list.push(f);
    else byListing.set(f.listingId, [f]);
  }
  const byCategory = new Map<string, Entrant[]>();
  for (const e of entrants) {
    if (!byListing.has(e.id)) continue;
    const list = byCategory.get(e.categoryId);
    if (list) list.push(e);
    else byCategory.set(e.categoryId, [e]);
  }
  const lines: Line[] = [];
  for (const [categoryId, group] of byCategory) {
    for (const kind of AWARD_KINDS) {
      const scored = group.map((e) => ({ e, s: score(kind, byListing.get(e.id)!, cutoff) })).sort((a, b) => b.s.value - a.s.value || b.s.count - a.s.count || a.e.name.localeCompare(b.e.name));
      const places = RANKED.has(kind) ? placesFor(listed.get(categoryId) ?? group.length) : Infinity;
      let rank = 0;
      const short: Line[] = [];
      for (const { e, s } of scored) {
        const base = { kind, categoryId, listingId: e.id, name: e.name, slug: e.slug, value: s.value, count: s.count };
        if (!s.meets) {
          if (s.count > 0) short.push({ ...base, rank: null, result: 'short', note: s.short });
          continue;
        }
        if (e.held) lines.push({ ...base, rank: null, result: 'held', note: e.held });
        else if (e.barred) lines.push({ ...base, rank: null, result: 'barred', note: e.barred.toISOString() });
        else {
          rank += 1;
          if (rank <= places) lines.push({ ...base, rank, result: 'wins' });
          else short.push({ ...base, rank, result: 'short', note: 'Outside the top 10%' });
        }
      }
      lines.push(...short.sort((a, b) => (a.rank ?? Infinity) - (b.rank ?? Infinity) || b.count - a.count).slice(0, SHORT_SHOWN));
    }
  }
  return lines;
}

/** Each award's minimum, and what it counts, for a business to see how close it is. */
export const MINIMUM: Record<AwardKind, { min: number; counts: string }> = {
  top_rated: { min: R.topMin, counts: 'verified reviews' },
  customers_choice: { min: R.choice.min, counts: 'verified reviews' },
  rising_star: { min: R.rising.min, counts: `verified reviews in the ${R.rising.months} months before the last ${R.rising.months}` },
  best_support: { min: R.partMin, counts: 'verified reviews that rate support' },
  easiest: { min: R.partMin, counts: 'verified reviews that rate everyday use' },
  fast_responder: { min: R.reply.min, counts: `verified reviews in the last ${R.reply.window} days` },
  high_trust: { min: R.trust.min, counts: 'verified reviews' },
};

/** How many of a product's reviews count toward each award's minimum, as if the cut-off were `at`. */
export function countsToward(kind: AwardKind, facts: AwardFact[], at: Date): number {
  const day = 86_400_000;
  const live = facts.filter((f) => f.level >= 2 && f.publishedAt < at);
  switch (kind) {
    case 'rising_star': {
      const mid = at.getTime() - R.rising.months * 30.44 * day;
      return live.filter((f) => f.publishedAt.getTime() < mid).length;
    }
    case 'best_support':
      return live.filter((f) => (f.parts.support ?? 0) > 0).length;
    case 'easiest':
      return live.filter((f) => (f.parts.ease_of_use ?? 0) > 0).length;
    case 'fast_responder': {
      const from = at.getTime() - R.reply.window * day;
      const to = at.getTime() - R.reply.days * day;
      return live.filter((f) => f.publishedAt.getTime() >= from && f.publishedAt.getTime() < to).length;
    }
    default:
      return live.length;
  }
}

/** Badge codes: short enough to read out, from letters and digits that can't be mistaken for each other. */
const CODE_CHARS = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
export const BADGE_CODE = /^b_[2-9A-HJ-NP-Z]{6}$/;

export function badgeCode(bytes: Uint8Array): string {
  return `b_${Array.from(bytes.slice(0, 6), (b) => CODE_CHARS[b % 32]).join('')}`;
}
