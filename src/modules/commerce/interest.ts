/**
 * Buyer interest (V03): which companies looked at a product. Companies, never people. It uses only signed-in people who
 * said yes, each under the domain of the work email they proved. No address or network is matched to a company.
 */
import { and, asc, eq, gte, lt, sql } from 'drizzle-orm';
import type { Db } from '../../platform/db/client';
import type { Deps } from '../../platform/deps';
import type { Viewer } from '../../platform/http/context';
import { audit } from '../../platform/store';
import { hostBelongsTo, isDisposableEmailDomain, isFreeEmailDomain } from '../../platform/text';
import { localDay, shiftDay } from '../../platform/zone';
import { type ListingRow, listingById, listingBySlug, listingsByIds } from '../catalog';
import { accountFacts } from '../identity';
import { provedDomain, roleFor } from '../vendors';
import { interestChoices, type InterestKind, interestVisits } from './tables';

/**
 * `people`: 3, because with 2 either colleague, or a business that already talks to one of them, knows who the other is.
 * With 3, taking away the one person somebody knows of still leaves two.
 */
export const INTEREST = { days: 30, visits: 3, people: 3, high: 6, medium: 3 } as const;

/** The company someone's email stands for, or null: a personal address says nothing about where they work. */
export const companyDomain = (emailDomain: string): string | null => (isFreeEmailDomain(emailDomain) || isDisposableEmailDomain(emailDomain) ? null : emailDomain.toLowerCase());

/** Null: never asked, which counts as No. */
export async function choiceOf(db: Db, userId: string): Promise<boolean | null> {
  return (await db.select({ share: interestChoices.share }).from(interestChoices).where(eq(interestChoices.userId, userId)))[0]?.share ?? null;
}

/** The one time we ask: from then on the answer is No until they say yes in their account. */
export async function askOnce(deps: Deps, userId: string): Promise<void> {
  const now = deps.now();
  await deps.db.transaction(async (tx) => {
    const [asked] = await tx.insert(interestChoices).values({ userId, share: false, updatedAt: now }).onConflictDoNothing().returning({ userId: interestChoices.userId });
    if (asked) await audit(tx, { actorId: userId, actorKind: 'user', action: 'interest.asked', target: `user:${userId}` }, now);
  });
}

/** Saying No also deletes what was kept while it was Yes. */
export async function choose(deps: Deps, userId: string, share: boolean): Promise<void> {
  const now = deps.now();
  await deps.db.transaction(async (tx) => {
    await tx.insert(interestChoices).values({ userId, share, updatedAt: now }).onConflictDoUpdate({ target: interestChoices.userId, set: { share, updatedAt: now } });
    if (!share) await tx.delete(interestVisits).where(eq(interestVisits.userId, userId));
    await audit(tx, { actorId: userId, actorKind: 'user', action: share ? 'interest.shared' : 'interest.stopped', target: `user:${userId}` }, now);
  });
}

/** Which products a page is about. Anything else isn't kept. */
export function pageSeen(path: string): { kind: InterestKind; slugs: string[] } | null {
  const slug = '[a-z0-9]+(?:-[a-z0-9]+)*';
  const product = new RegExp(`^/products/(${slug})/(reviews|pricing|alternatives)$`).exec(path);
  if (product) return { kind: product[2] === 'reviews' ? 'page' : (product[2] as InterestKind), slugs: [product[1]!] };
  const pair = /^\/compare\/([a-z0-9-]+)$/.exec(path)?.[1]?.split('-vs-');
  return pair && pair.length > 1 && pair.length <= 4 ? { kind: 'compare', slugs: pair } : null;
}

type Person = Pick<Viewer, 'id' | 'emailDomain'>;

async function keep(deps: Deps, person: Person, l: ListingRow | undefined, kind: InterestKind): Promise<void> {
  const domain = companyDomain(person.emailDomain);
  if (!l?.vendorId || !domain) return;
  // A business isn't its own buyer.
  const own = await provedDomain(deps, l.vendorId);
  if ((own && hostBelongsTo(domain, own)) || (await roleFor(deps, person.id, l))) return;
  const day = localDay(deps.now(), 'UTC');
  await deps.db.transaction(async (tx) => {
    // Locked against saying No at the same moment, which deletes these.
    const [yes] = await tx.select({ share: interestChoices.share }).from(interestChoices).where(eq(interestChoices.userId, person.id)).for('share');
    if (yes?.share) await tx.insert(interestVisits).values({ userId: person.id, listingId: l.id, kind, day, domain }).onConflictDoNothing();
  });
}

export async function noteVisit(deps: Deps, viewer: Viewer, path: string): Promise<void> {
  const seen = pageSeen(path);
  if (!seen || viewer.kind !== 'member' || !(await choiceOf(deps.db, viewer.id))) return;
  for (const slug of seen.slugs) await keep(deps, viewer, await listingBySlug(deps.db, slug), seen.kind);
}

export type Strength = 'High' | 'Medium' | 'Low';
export const strengthOf = (signs: number): Strength => (signs >= INTEREST.high ? 'High' : signs >= INTEREST.medium ? 'Medium' : 'Low');

/**
 * Companies with enough visits from enough people, strongest first. No counts, names or dates come out: only the
 * company and its strength. Today is left out, so a company that appears can't be tied to whoever looked a minute ago.
 */
export async function companiesFor(deps: Pick<Deps, 'db' | 'now'>, listingId: string): Promise<{ company: string; strength: Strength }[]> {
  const today = localDay(deps.now(), 'UTC');
  const rows = await deps.db
    .select({
      company: interestVisits.domain,
      // Each person's pricing view, comparison, alternatives page and shortlist counts once, however often they come back.
      signs: sql<number>`count(distinct (${interestVisits.userId}, ${interestVisits.kind})) filter (where ${interestVisits.kind} <> 'page')::int`,
    })
    .from(interestVisits)
    .where(and(eq(interestVisits.listingId, listingId), gte(interestVisits.day, shiftDay(today, -INTEREST.days)), lt(interestVisits.day, today)))
    .groupBy(interestVisits.domain)
    .having(sql`count(*) >= ${INTEREST.visits} and count(distinct ${interestVisits.userId}) >= ${INTEREST.people}`)
    .orderBy(asc(interestVisits.domain))
    .limit(200);
  const rank = { High: 0, Medium: 1, Low: 2 };
  return rows.map((r) => ({ company: r.company, strength: strengthOf(Number(r.signs)) })).sort((a, b) => rank[a.strength] - rank[b.strength]);
}

export const interestHandlers: Record<string, (deps: Deps, p: Record<string, unknown>) => Promise<void>> = {
  'shortlist.added': async (deps, p) => {
    const userId = String(p.userId);
    const who = (await choiceOf(deps.db, userId)) ? await accountFacts(deps, userId) : null;
    if (who) await keep(deps, { id: userId, emailDomain: who.emailDomain }, await listingById(deps.db, String(p.listingId)), 'shortlist');
  },
};

export async function sweepInterest(deps: Pick<Deps, 'db' | 'now'>): Promise<number> {
  const gone = await deps.db.delete(interestVisits).where(lt(interestVisits.day, shiftDay(localDay(deps.now(), 'UTC'), -INTEREST.days))).returning({ day: interestVisits.day });
  return gone.length;
}

export async function interestExport(db: Db, userId: string) {
  const [share, rows] = await Promise.all([choiceOf(db, userId), db.select().from(interestVisits).where(eq(interestVisits.userId, userId)).orderBy(asc(interestVisits.day))]);
  const names = new Map((await listingsByIds(db, [...new Set(rows.map((r) => r.listingId))])).map((l) => [l.id, l.name]));
  return { shareMyCompanysInterest: share ?? false, visits: rows.map((r) => ({ day: r.day, product: names.get(r.listingId) ?? '', page: r.kind, company: r.domain })) };
}

export async function forgetInterest(tx: Db, userId: string): Promise<void> {
  await tx.delete(interestVisits).where(eq(interestVisits.userId, userId));
  await tx.delete(interestChoices).where(eq(interestChoices.userId, userId));
}
