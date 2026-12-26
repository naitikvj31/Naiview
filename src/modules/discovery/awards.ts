/** Award seasons (W02, W05, W07): a draft from the rules, a second person's approval, public winners and badge checks. */
import { and, asc, desc, eq, gt, gte, isNull } from 'drizzle-orm';
import { randomBytes } from '../../platform/crypto';
import type { Db } from '../../platform/db/client';
import type { Deps } from '../../platform/deps';
import { audit, emit } from '../../platform/store';
import { allCategories, type CategoryRow, listingBriefs, listingBySlug, listingCounts, listingsByIds } from '../catalog';
import { awardFacts } from '../reviews';
import { AWARD_KINDS, AWARD_RULES, type AwardKind, badgeCode, countsToward, type Entrant, judge, type Line, MINIMUM, nextSeason, type Season, seasonById, shownUntil } from './awards-domain';
import { awardHolds, awardSeasons, awardWins } from './tables';

type SeasonRow = typeof awardSeasons.$inferSelect;
type WinRow = typeof awardWins.$inferSelect;
type HoldRow = typeof awardHolds.$inferSelect;

const monthsBefore = (d: Date, months: number): Date => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - months, d.getUTCDate()));

export interface DeskSeason {
  season: Season;
  row: SeasonRow | null;
  holds: HoldRow[];
  /** Every award still within its year, from any season, so one can be taken away after its announcement. */
  awards: (WinRow & { name: string })[];
  categories: CategoryRow[];
}

export async function deskSeason(deps: Pick<Deps, 'db' | 'now'>): Promise<DeskSeason> {
  const now = deps.now();
  const season = nextSeason(now);
  const [row, holds, wins, categories] = await Promise.all([
    deps.db.select().from(awardSeasons).where(eq(awardSeasons.id, season.id)).then((r) => r[0] ?? null),
    deps.db.select().from(awardHolds).where(eq(awardHolds.seasonId, season.id)),
    deps.db.select().from(awardWins).where(gt(awardWins.shownUntil, now)).orderBy(desc(awardWins.seasonId), asc(awardWins.kind)),
    allCategories(deps.db),
  ]);
  const named = new Map((await listingsByIds(deps.db, [...new Set(wins.map((w) => w.listingId))])).map((l) => [l.id, l.name]));
  return { season, row, holds, awards: wins.map((w) => ({ ...w, name: named.get(w.listingId) ?? 'A removed listing' })), categories };
}

/** The draft for a season, from the rules alone. Holds and removed awards keep a product out; nothing else does. */
async function draftLines(db: Db, season: Season): Promise<{ lines: Line[]; checked: number }> {
  const [briefs, facts, holds, removed, listed] = await Promise.all([
    listingBriefs(db),
    awardFacts(db, monthsBefore(season.cutoff, AWARD_RULES.months), season.cutoff),
    db.select().from(awardHolds).where(eq(awardHolds.seasonId, season.id)),
    db
      .select({ listingId: awardWins.listingId, at: awardWins.removedAt })
      .from(awardWins)
      .where(gte(awardWins.removedAt, monthsBefore(season.cutoff, AWARD_RULES.barMonths))),
    listingCounts(db),
  ]);
  const held = new Map(holds.map((h) => [h.listingId, h.reason]));
  const barred = new Map(removed.map((r) => [r.listingId, r.at!]));
  const entrants: Entrant[] = briefs.map((b) => ({ id: b.id, name: b.name, slug: b.slug, categoryId: b.categoryId, held: held.get(b.id), barred: barred.get(b.id) }));
  const lines = judge(entrants, facts, listed, season.cutoff);
  return { lines, checked: new Set(facts.map((f) => f.listingId)).size };
}

export type BuildResult = 'built' | 'early' | 'approved';

/** Builds, or builds again, the coming season's draft. Whoever builds it can't approve it. */
export async function buildDraft(deps: Pick<Deps, 'db' | 'now'>, by: string): Promise<BuildResult> {
  const now = deps.now();
  const season = nextSeason(now);
  if (now < season.cutoff) return 'early';
  const { lines, checked } = await draftLines(deps.db, season);
  const set = { state: 'draft' as const, lines, checked, builtBy: by, builtAt: now, approvedBy: null, approvedAt: null };
  const done = await deps.db.transaction(async (tx) => {
    const [row] = await tx.select({ state: awardSeasons.state }).from(awardSeasons).where(eq(awardSeasons.id, season.id)).for('update');
    if (row?.state === 'approved') return false;
    await tx.insert(awardSeasons).values({ id: season.id, ...set }).onConflictDoUpdate({ target: awardSeasons.id, set });
    await audit(tx, { actorId: by, actorKind: 'staff', action: 'awards.draft_built', target: `season:${season.id}`, detail: { wins: lines.filter((l) => l.result === 'wins').length, checked } }, now);
    return true;
  });
  return done ? 'built' : 'approved';
}

export type ApproveResult = 'approved' | 'none' | 'same_person' | 'already';

/** The second person's approval: the draft's winners become awards, each with its own badge code. */
export async function approveDraft(deps: Pick<Deps, 'db' | 'now'>, by: string): Promise<ApproveResult> {
  const now = deps.now();
  const season = nextSeason(now);
  return deps.db.transaction(async (tx) => {
    const [row] = await tx.select().from(awardSeasons).where(eq(awardSeasons.id, season.id)).for('update');
    if (!row) return 'none';
    if (row.state === 'approved') return 'already';
    if (row.builtBy === by) return 'same_person';
    await tx.update(awardSeasons).set({ state: 'approved', approvedBy: by, approvedAt: now }).where(eq(awardSeasons.id, season.id));
    const wins = row.lines.filter((l) => l.result === 'wins');
    if (wins.length) {
      await tx.insert(awardWins).values(
        wins.map((l) => ({
          code: badgeCode(randomBytes(6)),
          seasonId: season.id,
          kind: l.kind,
          categoryId: l.categoryId,
          listingId: l.listingId,
          value: l.value,
          count: l.count,
          announceAt: season.announceAt,
          shownUntil: shownUntil(season),
        })),
      );
    }
    await audit(tx, { actorId: by, actorKind: 'staff', action: 'awards.approved', target: `season:${season.id}`, detail: { wins: wins.length, builtBy: row.builtBy } }, now);
    if (wins.length) await emit(tx, 'awards.approved', { seasonId: season.id }, now);
    return 'approved';
  });
}

export type HoldResult = 'held' | 'released' | 'no_product' | 'approved';

/** Keeps a product out of the coming season, or lets it back in. A built draft is built again, by this person. */
export async function holdProduct(deps: Pick<Deps, 'db' | 'now'>, by: string, a: { slug: string; reason: string | null }): Promise<HoldResult> {
  const now = deps.now();
  const season = nextSeason(now);
  const listing = await listingBySlug(deps.db, a.slug);
  if (!listing) return 'no_product';
  const [row] = await deps.db.select({ state: awardSeasons.state }).from(awardSeasons).where(eq(awardSeasons.id, season.id));
  if (row?.state === 'approved') return 'approved';
  if (a.reason) {
    await deps.db
      .insert(awardHolds)
      .values({ seasonId: season.id, listingId: listing.id, reason: a.reason, by, at: now })
      .onConflictDoUpdate({ target: [awardHolds.seasonId, awardHolds.listingId], set: { reason: a.reason, by, at: now } });
  } else {
    await deps.db.delete(awardHolds).where(and(eq(awardHolds.seasonId, season.id), eq(awardHolds.listingId, listing.id)));
  }
  await audit(deps.db, { actorId: by, actorKind: 'staff', action: a.reason ? 'awards.held' : 'awards.released', target: `listing:${listing.id}`, detail: { season: season.id, reason: a.reason } }, now);
  if (row) await buildDraft(deps, by);
  return a.reason ? 'held' : 'released';
}

/** Takes an award away, at once. Its badge check page says so, with the reason, from then on. */
export async function removeWin(deps: Pick<Deps, 'db' | 'now'>, by: string, a: { code: string; reason: string }): Promise<boolean> {
  const now = deps.now();
  const [row] = await deps.db
    .update(awardWins)
    .set({ removedAt: now, removedBy: by, removedReason: a.reason })
    .where(and(eq(awardWins.code, a.code), isNull(awardWins.removedAt)))
    .returning({ listingId: awardWins.listingId });
  if (!row) return false;
  await audit(deps.db, { actorId: by, actorKind: 'staff', action: 'awards.removed', target: `listing:${row.listingId}`, detail: { code: a.code, reason: a.reason } }, now);
  return true;
}

export interface PublicWinner {
  name: string;
  slug: string;
  wins: { kind: AwardKind; value: number; count: number; code: string }[];
}

/** The latest announced season, if any, with winners counted by award. */
export async function announcedSeason(db: Db, now: Date): Promise<{ season: Season; counts: Map<AwardKind, number>; categoryIds: Set<string> } | null> {
  const rows = await db.select({ id: awardSeasons.id }).from(awardSeasons).where(eq(awardSeasons.state, 'approved')).orderBy(desc(awardSeasons.id)).limit(8);
  const season = rows.map((r) => seasonById(r.id)).find((s): s is Season => !!s && s.announceAt <= now);
  if (!season) return null;
  const wins = await db.select({ kind: awardWins.kind, categoryId: awardWins.categoryId }).from(awardWins).where(and(eq(awardWins.seasonId, season.id), isNull(awardWins.removedAt)));
  const counts = new Map<AwardKind, number>();
  for (const w of wins) counts.set(w.kind, (counts.get(w.kind) ?? 0) + 1);
  return { season, counts, categoryIds: new Set(wins.map((w) => w.categoryId)) };
}

/** A category's winners in a season, one row per product with all its awards. */
export async function winnersIn(db: Db, seasonId: string, categoryId: string): Promise<PublicWinner[]> {
  const wins = await db
    .select()
    .from(awardWins)
    .where(and(eq(awardWins.seasonId, seasonId), eq(awardWins.categoryId, categoryId), isNull(awardWins.removedAt)));
  const named = new Map((await listingsByIds(db, [...new Set(wins.map((w) => w.listingId))])).map((l) => [l.id, l]));
  const out = new Map<string, PublicWinner>();
  for (const w of wins) {
    const l = named.get(w.listingId);
    if (!l) continue;
    const p = out.get(l.id) ?? { name: l.name, slug: l.slug, wins: [] };
    p.wins.push({ kind: w.kind, value: w.value, count: w.count, code: w.code });
    out.set(l.id, p);
  }
  return [...out.values()].sort((a, b) => b.wins.length - a.wins.length || a.name.localeCompare(b.name));
}

export interface BadgeCheck {
  win: WinRow;
  season: Season;
  product: { name: string; slug: string };
  category: string;
}

export async function badgeCheck(db: Db, code: string): Promise<BadgeCheck | null> {
  const [win] = await db.select().from(awardWins).where(eq(awardWins.code, code));
  const season = win && seasonById(win.seasonId);
  if (!win || !season) return null;
  const [[listing], categories] = await Promise.all([listingsByIds(db, [win.listingId]), allCategories(db)]);
  if (!listing) return null;
  return { win, season, product: { name: listing.name, slug: listing.slug }, category: categories.find((c) => c.id === win.categoryId)?.listName ?? 'its category' };
}


export interface LiveAward {
  code: string;
  kind: AwardKind;
  category: string;
  season: Season;
  value: number;
  count: number;
  shownUntil: Date;
}

export interface SeasonWin {
  code: string;
  kind: AwardKind;
  category: string;
  season: Season;
  count: number;
  listingId: string;
}

/** A season's awards not taken away, for the winners' emails (G10). */
export async function seasonWins(db: Db, seasonId: string): Promise<SeasonWin[]> {
  const season = seasonById(seasonId);
  if (!season) return [];
  const [wins, categories] = await Promise.all([db.select().from(awardWins).where(and(eq(awardWins.seasonId, seasonId), isNull(awardWins.removedAt))), allCategories(db)]);
  const names = new Map(categories.map((c) => [c.id, c.listName]));
  return wins.map((w) => ({ code: w.code, kind: w.kind, category: names.get(w.categoryId) ?? 'its category', season, count: w.count, listingId: w.listingId }));
}

/** A product's awards waiting for their announcement: the owners know, nobody else sees them yet. */
export async function comingAwardsOf(db: Db, listingId: string, now: Date): Promise<SeasonWin[]> {
  const rows = await db
    .select({ seasonId: awardWins.seasonId })
    .from(awardWins)
    .where(and(eq(awardWins.listingId, listingId), isNull(awardWins.removedAt), gt(awardWins.announceAt, now)));
  const seasons = [...new Set(rows.map((r) => r.seasonId))];
  return (await Promise.all(seasons.map((s) => seasonWins(db, s)))).flat().filter((w) => w.listingId === listingId);
}

/** A product's awards that show today: announced, not taken away, within their year. */
export async function liveAwardsOf(db: Db, listingId: string, now: Date): Promise<LiveAward[]> {
  const [wins, categories] = await Promise.all([
    db
      .select()
      .from(awardWins)
      .where(and(eq(awardWins.listingId, listingId), isNull(awardWins.removedAt), gt(awardWins.shownUntil, now)))
      .orderBy(desc(awardWins.seasonId), asc(awardWins.kind)),
    allCategories(db),
  ]);
  const names = new Map(categories.map((c) => [c.id, c.listName]));
  return wins.flatMap((w) => {
    const season = seasonById(w.seasonId);
    if (!season || w.announceAt > now) return [];
    return [{ code: w.code, kind: w.kind, category: names.get(w.categoryId) ?? 'its category', season, value: w.value, count: w.count, shownUntil: w.shownUntil }];
  });
}

export interface AwardProgress {
  kind: AwardKind;
  count: number;
  min: number;
  counts: string;
}

/** Where a product stands against each award's minimum today. The cut-off, and the rest of the rule, decide. */
export async function awardProgress(db: Db, listingId: string, now: Date): Promise<AwardProgress[]> {
  const facts = await awardFacts(db, monthsBefore(now, AWARD_RULES.months), now, listingId);
  return AWARD_KINDS.map((kind) => ({ kind, count: countsToward(kind, facts, now), ...MINIMUM[kind] }));
}

/** A built draft that waits for a second person (Z05), or null. */
export async function awardDraftWaiting(db: Db): Promise<{ season: Season; builtBy: string; builtAt: Date } | null> {
  const [row] = await db
    .select({ id: awardSeasons.id, builtBy: awardSeasons.builtBy, builtAt: awardSeasons.builtAt })
    .from(awardSeasons)
    .where(eq(awardSeasons.state, 'draft'))
    .orderBy(asc(awardSeasons.id))
    .limit(1);
  const season = row ? seasonById(row.id) : null;
  return row && season ? { season, builtBy: row.builtBy, builtAt: row.builtAt } : null;
}
