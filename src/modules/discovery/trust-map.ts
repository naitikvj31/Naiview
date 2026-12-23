/**
 * Trust Map (G02, section 9): where each product of a category stands on verified satisfaction and market presence.
 * Built once a quarter from the data at that moment and kept as built; the page only reads it.
 */
import { and, count, desc, eq, lt, sql } from 'drizzle-orm';
import { uuidv7 } from '../../platform/crypto';
import type { Db } from '../../platform/db/client';
import type { Deps } from '../../platform/deps';
import { audit, hitLimit } from '../../platform/store';
import { charCount, emailDomain, isDisposableEmailDomain, isFreeEmailDomain, normalizeEmail, tidyText } from '../../platform/text';
import { allCategories, categoryById, listingBriefs, listingsByIds } from '../catalog';
import { interestSince } from '../commerce';
import { type MapFact, mapFacts, PARTS } from '../reviews';
import { adjustedScore } from './domain';
import { type MapLeftOut, type MapPoint, mapQuestions, type MapView, trustMaps } from './tables';

const DAY = 86_400_000;

export const MAP = {
  minReviews: 10,
  windowDays: 365,
  /** Review growth compares the newer half of the 12 months with the older half. */
  halfDays: 182,
  questionMin: 20,
  questionMax: 500,
  questionsPerHour: 5,
  fixMin: 10,
  fixMax: 200,
  keepDays: 365,
} as const;

export type MapSize = 'all' | 'small' | 'mid';
export const SIZES: { key: MapSize; tab: string; who: string; bands: readonly string[] | null }[] = [
  { key: 'all', tab: 'All sizes', who: 'all company sizes', bands: null },
  { key: 'small', tab: 'Small business', who: 'small businesses', bands: ['1_10', '11_50'] },
  { key: 'mid', tab: 'Mid-market', who: 'mid-market companies', bands: ['51_200', '201_1000'] },
];

const ZONES = ['Proven leaders', 'Fan favourites', 'Established names', 'Ones to watch'] as const;
export type Zone = (typeof ZONES)[number];

export function zoneOf(sat: number, pres: number): Zone {
  if (sat >= 50) return pres >= 50 ? 'Proven leaders' : 'Fan favourites';
  return pres >= 50 ? 'Established names' : 'Ones to watch';
}

/** "2026-Q4", in UTC so every country gets the same quarter. */
export function periodOf(d: Date): string {
  return `${d.getUTCFullYear()}-Q${Math.floor(d.getUTCMonth() / 3) + 1}`;
}

export function periodLabel(period: string): string {
  const [y, q] = period.split('-');
  return `${q} ${y}`;
}

/** The team size a listing states, as a rank from 0 (1 to 10 people) to 4 (1,000 or more). Unknown counts as the smallest. */
export function sizeRank(team: string | undefined): number {
  const n = Number(/\d[\d,]*/.exec(team ?? '')?.[0]?.replace(/,/g, '') ?? 0);
  return n >= 1000 ? 4 : n >= 201 ? 3 : n >= 51 ? 2 : n >= 11 ? 1 : 0;
}

/** Section 9: satisfaction reads these three part ratings. */
const SAT_PARTS = new Set(['ease_of_use', 'support', 'value']);

export interface Tally {
  listingId: string;
  n: number;
  verified: number;
  ratingSum: number;
  weightedSum: number;
  weightTotal: number;
  satParts: { sum: number; count: number };
  parts: Record<string, { sum: number; count: number }>;
  newer: number;
  older: number;
  interest: number;
  size: number;
}

export function tally(ids: string[], facts: MapFact[], half: Date, interest: Map<string, number>, size: Map<string, number>): Tally[] {
  const by = new Map<string, Tally>(
    ids.map((id) => [id, { listingId: id, n: 0, verified: 0, ratingSum: 0, weightedSum: 0, weightTotal: 0, satParts: { sum: 0, count: 0 }, parts: {}, newer: 0, older: 0, interest: interest.get(id) ?? 0, size: size.get(id) ?? 0 }]),
  );
  for (const f of facts) {
    const t = by.get(f.listingId);
    if (!t) continue;
    t.n += 1;
    if (f.verificationLevel >= 2) t.verified += 1;
    t.ratingSum += f.rating;
    t.weightedSum += f.trustWeight * f.rating;
    t.weightTotal += f.trustWeight;
    if (f.publishedAt >= half) t.newer += 1;
    else t.older += 1;
    for (const [k, v] of Object.entries(f.parts) as [string, number][]) {
      if (!(v > 0)) continue;
      const p = (t.parts[k] ??= { sum: 0, count: 0 });
      p.sum += v;
      p.count += 1;
      if (SAT_PARTS.has(k)) {
        t.satParts.sum += v;
        t.satParts.count += 1;
      }
    }
  }
  return [...by.values()];
}

/** Places a value between the lowest and highest of the field, 0 to 100. A field of one sits in the middle. */
function scaler(values: number[]): (v: number) => number {
  const lo = Math.min(...values);
  const hi = Math.max(...values);
  return (v) => (hi === lo ? 50 : ((v - lo) / (hi - lo)) * 100);
}

const pct = (part: number, whole: number) => (whole ? Math.round((part / whole) * 100) : 0);

/**
 * One view of the map. The field is every product with a counted review, so a product's place compares it with the
 * whole category, not only with the others that qualify.
 */
export function placeView(tallies: Tally[]): MapView {
  const field = tallies.filter((t) => t.n > 0);
  const total = field.reduce((s, t) => s + t.n, 0);
  const mean = total ? field.reduce((s, t) => s + t.ratingSum, 0) / total : 4;
  const adj = new Map(field.map((t) => [t.listingId, adjustedScore(t.weightedSum, t.weightTotal, mean)]));
  const partAvg = (t: Tally) => (t.satParts.count ? t.satParts.sum / t.satParts.count : null);
  const withParts = field.filter((t) => partAvg(t) !== null);
  const sAdj = scaler(field.map((t) => adj.get(t.listingId)!));
  const sParts = scaler(withParts.length ? withParts.map((t) => partAvg(t)!) : [0]);
  const sVol = scaler(field.map((t) => t.n));
  const sGrowth = scaler(field.map((t) => t.newer - t.older));
  const sInterest = scaler(field.map((t) => t.interest));
  const sSize = scaler(field.map((t) => t.size));
  const points: MapPoint[] = [];
  const out: MapLeftOut[] = [];
  for (const t of tallies) {
    const verifiedPct = pct(t.verified, t.n);
    if (t.n < MAP.minReviews) {
      out.push({ listingId: t.listingId, n: t.n, verifiedPct, rule: 'few' });
      continue;
    }
    if (t.verified * 2 < t.n) {
      out.push({ listingId: t.listingId, n: t.n, verifiedPct, rule: 'unverified' });
      continue;
    }
    const p = partAvg(t);
    const sat = p === null ? sAdj(adj.get(t.listingId)!) : 0.6 * sAdj(adj.get(t.listingId)!) + 0.4 * sParts(p);
    const pres = 0.4 * sVol(t.n) + 0.2 * sGrowth(t.newer - t.older) + 0.25 * sInterest(t.interest) + 0.15 * sSize(t.size);
    let best: MapPoint['best'] = null;
    for (const [k] of PARTS) {
      const s = t.parts[k];
      if (s?.count && (!best || s.sum / s.count > best.avg)) best = { part: k, avg: s.sum / s.count };
    }
    points.push({ listingId: t.listingId, sat: Math.round(sat), pres: Math.round(pres), n: t.n, verifiedPct, best: best && { part: best.part, avg: Math.round(best.avg * 10) / 10 } });
  }
  points.sort((a, b) => ZONES.indexOf(zoneOf(a.sat, a.pres)) - ZONES.indexOf(zoneOf(b.sat, b.pres)) || b.sat - a.sat || b.pres - a.pres);
  out.sort((a, b) => b.n - a.n);
  return { points, out };
}

/** Builds this quarter's map for a category, or rebuilds it with a public note when the research team fixes a data error. */
export async function buildTrustMap(deps: Deps, categoryId: string, change?: string): Promise<void> {
  const { db } = deps;
  const now = deps.now();
  const ids = (await listingBriefs(db, categoryId)).map((b) => b.id);
  const since = new Date(now.getTime() - MAP.windowDays * DAY);
  const half = new Date(now.getTime() - MAP.halfDays * DAY);
  const [facts, rows, interest] = await Promise.all([mapFacts(db, ids, since), listingsByIds(db, ids), interestSince(db, ids, since)]);
  const size = new Map(rows.map((l) => [l.id, sizeRank(l.attributes.teamSize)]));
  const views: Record<string, MapView> = {};
  for (const s of SIZES) {
    const picked = s.bands ? facts.filter((f) => f.companySizeBand !== null && s.bands!.includes(f.companySizeBand)) : facts;
    views[s.key] = placeView(tally(ids, picked, half, interest, size));
  }
  const entry = change ? [{ at: now.toISOString(), text: change }] : [];
  await db
    .insert(trustMaps)
    .values({ id: uuidv7(), categoryId, period: periodOf(now), builtAt: now, views, changes: entry })
    .onConflictDoUpdate({ target: [trustMaps.categoryId, trustMaps.period], set: { builtAt: now, views, changes: sql`${trustMaps.changes} || ${JSON.stringify(entry)}::text::jsonb` } });
}

export type TrustMap = typeof trustMaps.$inferSelect;

/** The quarter of a category's newest map, for the link on its page. */
export async function latestPeriod(db: Db, categoryId: string): Promise<string | undefined> {
  const [row] = await db.select({ period: trustMaps.period }).from(trustMaps).where(eq(trustMaps.categoryId, categoryId)).orderBy(desc(trustMaps.builtAt)).limit(1);
  return row?.period;
}

/** The newest map of a category. */
export async function latestMap(db: Db, categoryId: string): Promise<TrustMap | undefined> {
  const [row] = await db.select().from(trustMaps).where(eq(trustMaps.categoryId, categoryId)).orderBy(desc(trustMaps.builtAt)).limit(1);
  return row;
}

/** Each category's newest map: when it was built and how many products are on it. For links and the sitemap. */
export async function mapSummaries(db: Db): Promise<Map<string, { builtAt: Date; onMap: number }>> {
  const rows = await db
    .selectDistinctOn([trustMaps.categoryId], { categoryId: trustMaps.categoryId, builtAt: trustMaps.builtAt, onMap: sql<number>`jsonb_array_length(${trustMaps.views}->'all'->'points')::int` })
    .from(trustMaps)
    .orderBy(trustMaps.categoryId, desc(trustMaps.builtAt));
  return new Map(rows.map((r) => [r.categoryId, { builtAt: r.builtAt, onMap: r.onMap }]));
}

/** Hourly: builds the quarter's map for every category that has none yet, and deletes questions after a year. */
export async function sweepTrustMaps(deps: Deps): Promise<{ trustMaps: number; mapQuestions: number }> {
  const now = deps.now();
  const [cats, built] = await Promise.all([allCategories(deps.db), deps.db.select({ id: trustMaps.categoryId }).from(trustMaps).where(eq(trustMaps.period, periodOf(now)))]);
  const have = new Set(built.map((b) => b.id));
  let made = 0;
  for (const c of cats) {
    if (have.has(c.id)) continue;
    await buildTrustMap(deps, c.id);
    made += 1;
  }
  const gone = await deps.db.delete(mapQuestions).where(lt(mapQuestions.createdAt, new Date(now.getTime() - MAP.keepDays * DAY))).returning({ id: mapQuestions.id });
  return { trustMaps: made, mapQuestions: gone.length };
}

// ---- “Think a position is wrong?” ----------------------------------------------------------------------

export interface QuestionForm {
  product: string;
  text: string;
  email: string;
}

type FieldError = { field: string; message: string };

export function checkQuestion(f: QuestionForm, products: Set<string>): { ok: true; product: string; text: string; email: string } | { ok: false; errors: FieldError[] } {
  const errors: FieldError[] = [];
  if (!products.has(f.product)) errors.push({ field: 'product', message: 'Choose the product.' });
  const text = tidyText(f.text);
  const n = charCount(text);
  if (n < MAP.questionMin || n > MAP.questionMax) errors.push({ field: 'text', message: `Explain in ${MAP.questionMin} to ${MAP.questionMax} characters. You have ${n}.` });
  const email = normalizeEmail(f.email);
  if (!email) errors.push({ field: 'email', message: 'Enter your work email, like you@company.com.' });
  else if (isFreeEmailDomain(emailDomain(email)) || isDisposableEmailDomain(emailDomain(email))) errors.push({ field: 'email', message: 'Use your work email, so we can check who is asking.' });
  return errors.length ? { ok: false, errors } : { ok: true, product: f.product, text, email: email! };
}

export const questionNumber = (n: number) => `TM-${n}`;

/** Files a question; null when this connection has sent too many in the last hour. */
export async function askAboutMap(deps: Deps, ip: string, categoryId: string, listingId: string, text: string, email: string): Promise<number | null> {
  const now = deps.now();
  if (!(await hitLimit(deps.db, `map-question:${await deps.keys.hash('ip', ip)}`, MAP.questionsPerHour, 3600, now)).ok) return null;
  const [row] = await deps.db
    .insert(mapQuestions)
    .values({ id: uuidv7(), categoryId, listingId, body: text, emailEnc: await deps.keys.encrypt(email), createdAt: now })
    .returning({ number: mapQuestions.number });
  return row!.number;
}

export async function mapQuestionCounts(db: Db): Promise<{ open: number; done: number }> {
  const rows = await db.select({ status: mapQuestions.status, n: count() }).from(mapQuestions).groupBy(mapQuestions.status);
  const n = (s: 'open' | 'done') => Number(rows.find((r) => r.status === s)?.n ?? 0);
  return { open: n('open'), done: n('done') };
}

export interface MapQuestionView {
  id: string;
  number: number;
  category: { name: string; slug: string } | null;
  product: string;
  body: string;
  email: string;
  status: 'open' | 'done';
  outcome: 'fixed' | 'no_change' | null;
  createdAt: Date;
}

/** For the desk: open ones oldest first, so the longest wait is on top; done ones newest first. */
export async function mapQuestionList(deps: Deps, show: 'open' | 'done', limit = 100): Promise<MapQuestionView[]> {
  const rows = await deps.db
    .select()
    .from(mapQuestions)
    .where(eq(mapQuestions.status, show))
    .orderBy(show === 'open' ? mapQuestions.createdAt : desc(mapQuestions.doneAt))
    .limit(limit);
  const names = new Map((await listingsByIds(deps.db, [...new Set(rows.map((r) => r.listingId))])).map((l) => [l.id, l.name]));
  const cats = new Map<string, { name: string; slug: string } | null>();
  for (const id of new Set(rows.map((r) => r.categoryId))) {
    const c = await categoryById(deps.db, id);
    cats.set(id, c ? { name: c.name, slug: c.slug } : null);
  }
  return Promise.all(
    rows.map(async (r) => ({
      id: r.id,
      number: r.number,
      category: cats.get(r.categoryId) ?? null,
      product: names.get(r.listingId) ?? 'A removed product',
      body: r.body,
      email: await deps.keys.decrypt(r.emailEnc),
      status: r.status,
      outcome: r.outcome ?? null,
      createdAt: r.createdAt,
    })),
  );
}

export function checkFix(note: string): { ok: true; note: string } | { ok: false; message: string } {
  const t = tidyText(note);
  const n = charCount(t);
  return n >= MAP.fixMin && n <= MAP.fixMax ? { ok: true, note: t } : { ok: false, message: `Write the public note in ${MAP.fixMin} to ${MAP.fixMax} characters. You have ${n}.` };
}

/**
 * Closes a question. With a fix note, the map is rebuilt from today's data and the note is shown on it.
 * Returns the category to refresh, or null when someone already closed it.
 */
export async function closeMapQuestion(deps: Deps, staffId: string, id: string, fix: string | null): Promise<string | null> {
  const now = deps.now();
  const closed = await deps.db.transaction(async (tx) => {
    const rows = await tx
      .update(mapQuestions)
      .set({ status: 'done', outcome: fix ? 'fixed' : 'no_change', doneBy: staffId, doneAt: now })
      .where(and(eq(mapQuestions.id, id), eq(mapQuestions.status, 'open')))
      .returning({ number: mapQuestions.number, categoryId: mapQuestions.categoryId });
    if (!rows.length) return null;
    await audit(tx, { actorKind: 'staff', actorId: staffId, action: 'discovery.map_question_done', target: questionNumber(rows[0]!.number), detail: { outcome: fix ? 'fixed' : 'no_change' } }, now);
    return rows[0]!.categoryId;
  });
  if (closed && fix) await buildTrustMap(deps, closed, fix);
  return closed;
}
