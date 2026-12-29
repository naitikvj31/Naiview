/** Review insights for businesses (section 54, screen K10): pure rules, no database. */
import { toCsv } from '../../platform/text';
import type { ListingRow } from '../catalog';

export const PERIODS = {
  '30d': { days: 30, label: '30 days' },
  '90d': { days: 90, label: '90 days' },
  '12m': { days: 365, label: '12 months' },
} as const;
export type PeriodKey = keyof typeof PERIODS;
export const isPeriod = (v: unknown): v is PeriodKey => typeof v === 'string' && Object.hasOwn(PERIODS, v);

/** Any group smaller than this shows no number, on screen or in the CSV, so nobody can work out who said what. */
export const MIN_GROUP = 5;
/** Section 42: share of incentivized reviews over 90 days, and how far above the rest they may average. */
export const INCENTIVE = { maxShare: 0.5, maxGap: 0.5, days: 90 };
/** How long a CSV download link works. */
export const CSV_LINK_HOURS = 24;

const DAY = 86_400_000;

export interface Fact {
  id: string;
  rating: number;
  parts: Record<string, number>;
  /** By need id: true when it does the job. Needs the reviewer never had are left out. */
  needAnswers: Record<string, boolean>;
  /** By feature: true is thumbs up. */
  featureThumbs: Record<string, boolean>;
  /** Answers to the question bank's extra questions. */
  extraAnswers: ExtraAnswer[];
  recommendScore: number;
  source: string;
  companySizeBand: string | null;
  publishedAt: Date;
}

interface ExtraAnswer extends ExtraAsked {
  /** Stars: 1 to 5. Thumbs: 1 is up, 0 is down. */
  value: number;
}

export interface ExtraAsked {
  id: string;
  text: string;
  kind: 'stars' | 'thumbs';
}

/** One extra question: its average stars, or the share of thumbs up. */
export interface ExtraGroup {
  label: string;
  kind: ExtraAsked['kind'];
  /** Asked on the form today. */
  asked: boolean;
  /** Null when under MIN_GROUP answers. */
  count: number | null;
  value: number | null;
}

export interface Group {
  key: string;
  label: string;
  /** Null when the group is under MIN_GROUP. */
  count: number | null;
  avg: number | null;
}

/** A need of the category: the share of reviewers who say it does the job. */
export interface NeedGroup {
  key: string;
  label: string;
  promised: boolean;
  /** Null when under MIN_GROUP answers. */
  count: number | null;
  works: number | null;
}

export interface Summary {
  count: number;
  avg: number | null;
  /** Share who chose 9 or 10, from 0 to 1. */
  recommend: number | null;
  parts: Group[];
  sources: Group[];
  sizes: Group[];
  needs: NeedGroup[];
  /** The product's features: the share of thumbs up. */
  features: ThumbGroup[];
  extras: ExtraGroup[];
}

export interface ThumbGroup {
  label: string;
  /** Null when under MIN_GROUP thumbs. */
  count: number | null;
  liked: number | null;
}

export interface Window {
  from: Date;
  /** Start of the period before, of the same length. */
  before: Date;
}

export function windowOf(period: PeriodKey, now: Date): Window {
  const len = PERIODS[period].days * DAY;
  return { from: new Date(now.getTime() - len), before: new Date(now.getTime() - 2 * len) };
}

const round1 = (n: number) => Math.round(n * 10) / 10;

function group(key: string, label: string, values: number[]): Group {
  if (values.length < MIN_GROUP) return { key, label, count: null, avg: null };
  return { key, label, count: values.length, avg: round1(values.reduce((a, b) => a + b, 0) / values.length) };
}

/** Today's questions first, then closed ones with answers in the period, each wording on its own. */
function extraGroups(facts: Fact[], asked: readonly ExtraAsked[]): ExtraGroup[] {
  const all = new Map<string, { q: ExtraAsked; asked: boolean; values: number[] }>(asked.map((q) => [q.id, { q, asked: true, values: [] }]));
  for (const a of facts.flatMap((f) => f.extraAnswers)) {
    const line = all.get(a.id) ?? { q: a, asked: false, values: [] };
    line.values.push(a.value);
    all.set(a.id, line);
  }
  return [...all.values()].map(({ q, asked: now, values }) => {
    const mean = values.reduce((a, b) => a + b, 0) / values.length;
    const big = values.length >= MIN_GROUP;
    return { label: q.text, kind: q.kind, asked: now, count: big ? values.length : null, value: big ? (q.kind === 'stars' ? round1(mean) : mean) : null };
  });
}

export interface Need {
  id: string;
  name: string;
  promised: boolean;
}

export function summarize(facts: Fact[], parts: [string, string][], sources: [string, string][], sizes: [string, string][], needs: Need[] = [], features: readonly string[] = [], extras: readonly ExtraAsked[] = []): Summary {
  const big = facts.length >= MIN_GROUP;
  return {
    count: facts.length,
    avg: big ? round1(facts.reduce((a, f) => a + f.rating, 0) / facts.length) : null,
    recommend: big ? facts.filter((f) => f.recommendScore >= 9).length / facts.length : null,
    // 0 is “Didn’t use it”: not an answer.
    parts: parts.map(([k, label]) => group(k, label, facts.flatMap((f) => (f.parts[k] ? [f.parts[k]] : [])))),
    sources: sources.map(([k, label]) => group(k, label, facts.filter((f) => f.source === k).map((f) => f.rating))),
    sizes: sizes.flatMap(([k, label]) => {
      const mine = facts.filter((f) => f.companySizeBand === k);
      return mine.length ? [group(k, label, mine.map((f) => f.rating))] : [];
    }),
    needs: needs.map((n) => {
      const answers = facts.flatMap((f) => (n.id in f.needAnswers ? [f.needAnswers[n.id]] : []));
      const big = answers.length >= MIN_GROUP;
      return { key: n.id, label: n.name, promised: n.promised, count: big ? answers.length : null, works: big ? answers.filter(Boolean).length / answers.length : null };
    }),
    features: features.map((name) => {
      const thumbs = facts.flatMap((f) => (name in f.featureThumbs ? [f.featureThumbs[name]] : []));
      const big = thumbs.length >= MIN_GROUP;
      return { label: name, count: big ? thumbs.length : null, liked: big ? thumbs.filter(Boolean).length / thumbs.length : null };
    }),
    extras: extraGroups(facts, extras),
  };
}

export interface Funnel {
  sent: number;
  opened: number;
  used: number;
  published: number;
}

export const STEPS: [keyof Funnel, string][] = [
  ['sent', 'Sent'],
  ['opened', 'Opened'],
  ['used', 'Sent a review'],
  ['published', 'Published'],
];

const TIPS: Record<string, string> = {
  opened: 'Send it soon after a purchase or a support chat, while it’s fresh, or at a different time of day.',
  used: 'Tell customers in your own words that the review takes a few minutes, and when the link stops working.',
  published: 'Some are still being checked or didn’t pass. Invite only people who used the product, and never offer anything for a review.',
};

/** The step where most people stop, with one thing to try. Null when nobody stops. */
export function biggestDrop(f: Funnel): { from: string; to: string; a: number; b: number; tip: string } | null {
  let best: { from: string; to: string; a: number; b: number; tip: string } | null = null;
  for (let i = 1; i < STEPS.length; i++) {
    const [pk, pl] = STEPS[i - 1]!;
    const [k, l] = STEPS[i]!;
    const lost = f[pk] - f[k];
    if (lost > 0 && (!best || lost > best.a - best.b)) best = { from: pl, to: l, a: f[pk], b: f[k], tip: TIPS[k]! };
  }
  return best;
}

export interface IncentiveCheck {
  /** Incentivized reviews over 90 days; null when under MIN_GROUP. */
  incentivized: number | null;
  share: number;
  overShare: boolean;
  /** How far incentivized reviews average above the rest; null unless both groups have MIN_GROUP. */
  gap: number | null;
  gated: boolean;
}

export function incentiveCheck(facts: Fact[]): IncentiveCheck {
  const inc = facts.filter((f) => f.source === 'incentivized');
  const rest = facts.filter((f) => f.source !== 'incentivized');
  const share = facts.length ? inc.length / facts.length : 0;
  const mean = (xs: Fact[]) => xs.reduce((a, f) => a + f.rating, 0) / xs.length;
  const gap = inc.length >= MIN_GROUP && rest.length >= MIN_GROUP ? round1(mean(inc) - mean(rest)) : null;
  return {
    incentivized: inc.length >= MIN_GROUP ? inc.length : null,
    share,
    overShare: share > INCENTIVE.maxShare,
    gap,
    gated: gap !== null && gap >= INCENTIVE.maxGap,
  };
}

/** “Up 0.2 from 3.9”. Null when either side has no number. */
export function change(now: number | null, before: number | null, fmt: (n: number) => string = (n) => n.toFixed(1)): string | null {
  if (now === null || before === null) return null;
  const d = round1(now - before);
  if (d === 0) return 'Same as the period before';
  return `${d > 0 ? 'Up' : 'Down'} ${fmt(Math.abs(d))} from ${fmt(before)}`;
}

export const pct = (share: number) => `${Math.round(share * 100)}%`;

/** Months in the window, newest last, as YYYY-MM with the facts published in each. */
export function byMonth(facts: Fact[]): Group[] {
  const months = new Map<string, number[]>();
  for (const f of [...facts].sort((a, b) => a.publishedAt.getTime() - b.publishedAt.getTime())) {
    const k = f.publishedAt.toISOString().slice(0, 7);
    months.set(k, [...(months.get(k) ?? []), f.rating]);
  }
  return [...months].map(([k, ratings]) => group(k, k, ratings));
}

/** How many months the source chart shows, this one included. */
const SOURCE_MONTHS = 6;

export interface SourceMonth {
  /** The first day of the month, UTC. */
  from: Date;
  /** Reviews by source. Null when under MIN_GROUP; a source with none is left out. */
  sources: { key: string; label: string; count: number | null }[];
}

export const sourceMonthsFrom = (now: Date): Date => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - (SOURCE_MONTHS - 1), 1));

/** The last six months, oldest first, quiet ones too. */
export function sourcesByMonth(facts: Fact[], sources: [string, string][], now: Date): SourceMonth[] {
  const first = sourceMonthsFrom(now);
  return Array.from({ length: SOURCE_MONTHS }, (_, i) => {
    const from = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + i, 1));
    const until = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + i + 1, 1));
    const mine = facts.filter((f) => f.publishedAt >= from && f.publishedAt < until);
    return {
      from,
      sources: sources.flatMap(([key, label]) => {
        const n = mine.filter((f) => f.source === key).length;
        return n ? [{ key, label, count: n >= MIN_GROUP ? n : null }] : [];
      }),
    };
  });
}

/**
 * Invited reviews by how the customer was asked. Null unless every way that was used has MIN_GROUP: the invited total is
 * on the page too, so one small group could be worked out from the other.
 */
export function invitedBy(facts: Fact[], ways: { emails: Set<string>; links: Set<string> }): Group[] | null {
  const invited = facts.filter((f) => f.source === 'invited');
  const of = (ids: Set<string>) => invited.filter((f) => ids.has(f.id)).map((f) => f.rating);
  const other = invited.filter((f) => !ways.emails.has(f.id) && !ways.links.has(f.id)).map((f) => f.rating);
  const groups = ([['emails', 'Invite emails', of(ways.emails)], ['links', 'Review links and QR codes', of(ways.links)], ['other', 'Another way', other]] as const).filter(([, , v]) => v.length);
  return groups.length && groups.every(([, , v]) => v.length >= MIN_GROUP) ? groups.map(([k, label, v]) => group(k, label, v)) : null;
}

/** Totals only: stars, part ratings, needs, feature thumbs, extra questions, sources, sizes, months and link counts. Never a name, email or phone number. */
export function insightsCsv(o: { name: string; period: PeriodKey; from: Date; to: Date; summary: Summary; months: Group[]; sourceMonths: SourceMonth[]; invited: Group[] | null; funnel: Funnel }): string {
  const s = o.summary;
  const hidden = 'Under 5';
  const rows: (string | number)[][] = [
    [`Review insights for ${o.name}, last ${PERIODS[o.period].label}: ${o.from.toISOString().slice(0, 10)} to ${o.to.toISOString().slice(0, 10)}`],
    ['Group', 'Name', 'Reviews or answers', 'Value'],
    ['Overall', 'Published reviews', s.count, ''],
    ['Overall', 'Average stars', s.avg === null ? hidden : s.count, s.avg ?? ''],
    ['Overall', 'Would recommend (9 or 10)', s.recommend === null ? hidden : s.count, s.recommend === null ? '' : pct(s.recommend)],
  ];
  const groups = (name: string, gs: Group[]) => gs.forEach((g) => rows.push([name, g.label, g.count ?? hidden, g.avg ?? '']));
  groups('Part', s.parts);
  groups('Source', s.sources);
  groups('Company size', s.sizes);
  groups('Month', o.months);
  groups('Invited by', o.invited ?? []);
  for (const m of o.sourceMonths) for (const g of m.sources) rows.push([`Source in ${m.from.toISOString().slice(0, 7)}`, g.label, g.count ?? hidden, '']);
  s.needs.forEach((g) => rows.push(['Does it do the job', g.label, g.count ?? hidden, g.works === null ? '' : `${pct(g.works)} say it works`]));
  s.features.forEach((g) => rows.push(['Feature', g.label, g.count ?? hidden, g.liked === null ? '' : `${pct(g.liked)} liked it`]));
  s.extras.forEach((g) => rows.push(['Extra question', g.asked ? g.label : `${g.label} (no longer asked)`, g.count ?? hidden, g.value === null ? '' : g.kind === 'stars' ? g.value : `${pct(g.value)} liked it`]));
  for (const [k, label] of STEPS) rows.push(['One-time links', label, o.funnel[k], '']);
  return toCsv(rows);
}

/** The listing details a business can fill in that are still empty, in the order of its details page. */
export function missingDetails(l: Pick<ListingRow, 'logo' | 'tagline' | 'pricing' | 'attributes'>): string[] {
  const a = l.attributes;
  const out: [boolean, string][] = [
    [!l.logo, 'A logo'],
    [!l.tagline, 'A one-line description'],
    [!l.pricing?.plans.length, 'Prices'],
    [!a.features?.length, 'Features'],
    [!a.integrations?.length, 'Tools it connects to'],
    [!a.founded, 'Year founded'],
    [!a.teamSize, 'Team size'],
    [!a.languages?.length, 'Languages'],
    [!a.supportHours, 'Support hours'],
  ];
  return out.filter(([empty]) => empty).map(([, name]) => name);
}
