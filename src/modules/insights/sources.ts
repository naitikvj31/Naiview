/**
 * Review sources across NaiView (Z07): the split, by category over 90 days, and the businesses the source rules flag.
 * The incentive limits are the ones a business sees in its own insights (section 42), so both pages always agree.
 */
import type { Deps } from '../../platform/deps';
import { allCategories, listingsByIds } from '../catalog';
import { type SourceCount, sourceCounts, sourceTotals } from '../reviews';
import { INCENTIVE, MIN_GROUP } from './domain';

const DAY = 86_400_000;
export const SOURCES = ['organic', 'invited', 'incentivized'] as const;
export type Source = (typeof SOURCES)[number];
export const SOURCE_NAME: Record<Source, string> = { organic: 'Organic', invited: 'Invited', incentivized: 'Incentivized' };

export const WATCH = {
  /** A gap means something only over this many reviews of the higher group (sections 10 and 42). */
  gapReviews: 30,
  /** Invited reviews this far above the rest start an invite-list check for gating (section 10). */
  invitedGap: 1,
  /** No organic review in this long, while others keep coming, is worth a look but breaks no rule. */
  quietDays: 60,
};

type WatchKind = 'over' | 'incentive_gap' | 'invited_gap' | 'quiet';

interface WatchLine {
  kind: WatchKind;
  listingId: string;
  /** How far past the line: sorts the worst first within a kind. */
  weight: number;
  share?: number;
  gap?: number;
  n?: number;
  recent?: number;
}

interface Split {
  n: number;
  sum: number;
  recent: number;
}

const avg = (s: Split) => s.sum / s.n;
const round1 = (n: number) => Math.round(n * 10) / 10;
const empty = (): Record<Source, Split> => ({ organic: { n: 0, sum: 0, recent: 0 }, invited: { n: 0, sum: 0, recent: 0 }, incentivized: { n: 0, sum: 0, recent: 0 } });
const isSource = (s: string): s is Source => (SOURCES as readonly string[]).includes(s);

function byListing(rows: SourceCount[]): Map<string, Record<Source, Split>> {
  const out = new Map<string, Record<Source, Split>>();
  for (const r of rows) {
    if (!isSource(r.source)) continue;
    const m = out.get(r.listingId) ?? empty();
    m[r.source] = { n: r.n, sum: r.sum, recent: r.recent };
    out.set(r.listingId, m);
  }
  return out;
}

function merge(a: Split, b: Split): Split {
  return { n: a.n + b.n, sum: a.sum + b.sum, recent: a.recent + b.recent };
}

/** The businesses each source rule flags, from 90 days of counts with the last `quietDays` marked as recent. */
export function sourceWatch(rows: SourceCount[]): WatchLine[] {
  const out: WatchLine[] = [];
  for (const [listingId, m] of byListing(rows)) {
    const total = m.organic.n + m.invited.n + m.incentivized.n;
    if (!total) continue;
    const share = m.incentivized.n / total;
    if (share > INCENTIVE.maxShare) out.push({ kind: 'over', listingId, weight: share, share, n: total });
    const notInc = merge(m.organic, m.invited);
    if (m.incentivized.n >= WATCH.gapReviews && notInc.n >= MIN_GROUP) {
      const gap = round1(avg(m.incentivized) - avg(notInc));
      if (gap >= INCENTIVE.maxGap) out.push({ kind: 'incentive_gap', listingId, weight: gap, gap, n: m.incentivized.n });
    }
    const notInvited = merge(m.organic, m.incentivized);
    if (m.invited.n >= WATCH.gapReviews && notInvited.n >= MIN_GROUP) {
      const gap = round1(avg(m.invited) - avg(notInvited));
      if (gap > WATCH.invitedGap) out.push({ kind: 'invited_gap', listingId, weight: gap, gap, n: m.invited.n });
    }
    const recent = m.organic.recent + m.invited.recent + m.incentivized.recent;
    if (recent >= MIN_GROUP && m.organic.recent === 0) out.push({ kind: 'quiet', listingId, weight: recent, recent });
  }
  const order: WatchKind[] = ['over', 'incentive_gap', 'invited_gap', 'quiet'];
  return out.sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind) || b.weight - a.weight);
}

interface SourceTile {
  source: Source;
  n: number;
  share: number;
  avg: number | null;
}

/** Every live review by source, with its share and average. */
export function sourceTiles(rows: { source: string; n: number; sum: number }[]): SourceTile[] {
  const total = rows.reduce((a, r) => a + r.n, 0);
  return SOURCES.map((source) => {
    const r = rows.find((x) => x.source === source);
    const n = r?.n ?? 0;
    return { source, n, share: total ? n / total : 0, avg: n ? round1((r?.sum ?? 0) / n) : null };
  });
}

interface CategorySplit {
  categoryId: string;
  n: number;
  counts: Record<Source, number>;
}

/** 90 days of reviews by each listing's main category, the busiest first. */
export function categorySplits(rows: SourceCount[], categoryOf: Map<string, string>): CategorySplit[] {
  const out = new Map<string, CategorySplit>();
  for (const r of rows) {
    const categoryId = categoryOf.get(r.listingId);
    if (!categoryId || !isSource(r.source)) continue;
    const c = out.get(categoryId) ?? { categoryId, n: 0, counts: { organic: 0, invited: 0, incentivized: 0 } };
    c.n += r.n;
    c.counts[r.source] += r.n;
    out.set(categoryId, c);
  }
  return [...out.values()].sort((a, b) => b.n - a.n);
}

/** Whole percentages that add up to 100, so the bar and its words match. */
export function wholeShares(counts: Record<Source, number>): Record<Source, number> {
  const total = SOURCES.reduce((a, s) => a + counts[s], 0);
  const out = { organic: 0, invited: 0, incentivized: 0 };
  if (!total) return out;
  const exact = SOURCES.map((s) => ({ s, v: (counts[s] / total) * 100 }));
  for (const e of exact) out[e.s] = Math.floor(e.v);
  let left = 100 - SOURCES.reduce((a, s) => a + out[s], 0);
  for (const e of [...exact].sort((a, b) => (b.v % 1) - (a.v % 1))) {
    if (!left) break;
    out[e.s] += 1;
    left -= 1;
  }
  return out;
}

export interface ReviewSources {
  tiles: SourceTile[];
  categories: (CategorySplit & { name: string })[];
  watch: (WatchLine & { name: string; slug: string })[];
  over: number;
}

export async function reviewSources(deps: Deps): Promise<ReviewSources> {
  const now = deps.now().getTime();
  const [totals, rows, cats] = await Promise.all([
    sourceTotals(deps.db),
    sourceCounts(deps.db, new Date(now - INCENTIVE.days * DAY), new Date(now - WATCH.quietDays * DAY)),
    allCategories(deps.db),
  ]);
  const listings = await listingsByIds(deps.db, [...new Set(rows.map((r) => r.listingId))]);
  const byId = new Map(listings.map((l) => [l.id, l]));
  const catName = new Map(cats.map((c) => [c.id, c.name]));
  const watch = sourceWatch(rows).flatMap((w) => {
    const l = byId.get(w.listingId);
    return l ? [{ ...w, name: l.name, slug: l.slug }] : [];
  });
  return {
    tiles: sourceTiles(totals),
    categories: categorySplits(rows, new Map(listings.map((l) => [l.id, l.primaryCategoryId]))).map((c) => ({ ...c, name: catName.get(c.categoryId) ?? 'No category' })),
    watch,
    over: watch.filter((w) => w.kind === 'over').length,
  };
}
