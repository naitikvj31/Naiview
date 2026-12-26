/** Review links (section 37): shareable links and QR codes, what they count, and the burst that pauses one. */
import { and, count, desc, eq, gte, inArray, isNotNull, lte, ne, or, sql } from 'drizzle-orm';
import { uuidv7 } from '../../platform/crypto';
import type { Deps } from '../../platform/deps';
import { audit, emit, hitLimit } from '../../platform/store';
import { sendEmail } from '../../views/email/send';
import { listingById, type ListingRow } from '../catalog';
import { recipientOf } from '../identity';
import { liveAmong, markInvited, publicIdsOf } from '../reviews';
import { ownerIds } from '../vendors';
import { codePrefix, randomShareChars, SHARE, SHARE_CODE, SHARE_MSG, type ShareInput, type ShareKind, sigChars } from './domain';
import { shareLinkDays, shareLinkReviews, shareLinks } from './tables';

const DAY = 86_400_000;
export type ShareRow = typeof shareLinks.$inferSelect;

/** What a person opening the link meets. Full is for the cap, or an event link's day. */
export type ShareState = 'live' | 'paused' | 'ended' | 'full';

export interface ShareView extends ShareRow {
  kind: ShareKind;
  state: ShareState;
  opens: number;
  started: number;
  written: number;
  published: number;
}

const dayOf = (d: Date) => d.toISOString().slice(0, 10);
const startOfDay = (d: Date) => new Date(`${dayOf(d)}T00:00:00.000Z`);

async function signed(deps: Pick<Deps, 'keys'>, prefix: string, chars: string): Promise<string> {
  return sigChars(await deps.keys.hash('share-link', `${prefix}-${chars}`));
}

/** Whether a code is one NaiView made. A wrong one never reaches the database. */
export async function isOurCode(deps: Pick<Deps, 'keys'>, code: string): Promise<boolean> {
  return SHARE_CODE.test(code) && (await signed(deps, code.slice(0, 3), code.slice(4, 8))) === code.slice(8);
}

async function written(deps: Deps, ids: string[], since?: Date): Promise<Map<string, number>> {
  if (!ids.length) return new Map();
  const rows = await deps.db
    .select({ id: shareLinkReviews.linkId, n: count() })
    .from(shareLinkReviews)
    .where(and(inArray(shareLinkReviews.linkId, ids), since ? gte(shareLinkReviews.at, since) : undefined))
    .groupBy(shareLinkReviews.linkId);
  return new Map(rows.map((r) => [r.id, r.n]));
}

/** Live, paused, ended or full, from the row and how many reviews it has. */
function stateOf(link: ShareRow, total: number, today: number, now: Date): ShareState {
  if (link.status === 'ended' || link.expiresAt <= now) return 'ended';
  if (link.status === 'paused') return 'paused';
  if ((link.maxReviews !== null && total >= link.maxReviews) || (link.kind === 'event' && today >= SHARE.eventPerDay)) return 'full';
  return 'live';
}

async function stateNow(deps: Deps, link: ShareRow): Promise<ShareState> {
  const now = deps.now();
  const [all, today] = await Promise.all([written(deps, [link.id]), link.kind === 'event' ? written(deps, [link.id], startOfDay(now)) : Promise.resolve(new Map<string, number>())]);
  return stateOf(link, all.get(link.id) ?? 0, today.get(link.id) ?? 0, now);
}

// ---- The business's side --------------------------------------------------------------------------------

export async function createShareLink(deps: Deps, o: { listing: ListingRow; vendorId: string; by: string }, input: ShareInput): Promise<{ kind: 'ok'; link: ShareRow } | { kind: 'refused'; message: string }> {
  const now = deps.now();
  const [open] = await deps.db
    .select({ n: count() })
    .from(shareLinks)
    .where(and(eq(shareLinks.listingId, o.listing.id), ne(shareLinks.status, 'ended'), sql`${shareLinks.expiresAt} > ${now.toISOString()}::timestamptz`));
  if ((open?.n ?? 0) >= SHARE.liveMax) return { kind: 'refused', message: SHARE_MSG.tooMany };
  const prefix = codePrefix(o.listing.name);
  for (let i = 0; i < 5; i++) {
    const chars = randomShareChars();
    const row = {
      id: uuidv7(now.getTime()),
      listingId: o.listing.id,
      vendorId: o.vendorId,
      createdBy: o.by,
      name: input.name,
      kind: input.kind,
      code: `${prefix}-${chars}${await signed(deps, prefix, chars)}`,
      maxReviews: input.maxReviews,
      createdAt: now,
      expiresAt: new Date(now.getTime() + input.days * DAY),
    };
    const made = await deps.db.transaction(async (tx) => {
      const [link] = await tx.insert(shareLinks).values(row).onConflictDoNothing({ target: shareLinks.code }).returning();
      if (link) await audit(tx, { actorId: o.by, actorKind: 'user', action: 'invites.link_created', target: `share-link:${link.id}`, detail: { kind: link.kind, days: input.days } }, now);
      return link;
    });
    if (made) return { kind: 'ok', link: made };
  }
  throw new Error('no free review link code after 5 tries');
}

/** Every link of a product, newest first, with its counts. */
export async function shareLinksOf(deps: Deps, listingId: string): Promise<ShareView[]> {
  const now = deps.now();
  const links = await deps.db.select().from(shareLinks).where(eq(shareLinks.listingId, listingId)).orderBy(desc(shareLinks.createdAt)).limit(200);
  const ids = links.map((l) => l.id);
  if (!ids.length) return [];
  const [days, all, today, reviews] = await Promise.all([
    deps.db
      .select({ id: shareLinkDays.linkId, opens: sql<number>`coalesce(sum(${shareLinkDays.opens}), 0)::int`, started: sql<number>`coalesce(sum(${shareLinkDays.started}), 0)::int` })
      .from(shareLinkDays)
      .where(inArray(shareLinkDays.linkId, ids))
      .groupBy(shareLinkDays.linkId),
    written(deps, ids),
    written(deps, ids, startOfDay(now)),
    deps.db.select({ id: shareLinkReviews.reviewId, link: shareLinkReviews.linkId }).from(shareLinkReviews).where(inArray(shareLinkReviews.linkId, ids)),
  ]);
  const live = new Set(await liveAmong(deps.db, reviews.map((r) => r.id)));
  const published = new Map<string, number>();
  for (const r of reviews) if (live.has(r.id)) published.set(r.link, (published.get(r.link) ?? 0) + 1);
  const byDay = new Map(days.map((d) => [d.id, d]));
  return links.map((l) => ({
    ...l,
    kind: l.kind as ShareKind,
    state: stateOf(l, all.get(l.id) ?? 0, today.get(l.id) ?? 0, now),
    opens: byDay.get(l.id)?.opens ?? 0,
    started: byDay.get(l.id)?.started ?? 0,
    written: all.get(l.id) ?? 0,
    published: published.get(l.id) ?? 0,
  }));
}

/** The tiles at the top: live links, and opens, starts and published reviews in 30 days. */
export async function shareTotals(deps: Deps, listingId: string, views: ShareView[]): Promise<{ live: number; opens: number; started: number; published: number }> {
  const since = new Date(deps.now().getTime() - 30 * DAY);
  const ids = views.map((v) => v.id);
  if (!ids.length) return { live: 0, opens: 0, started: 0, published: 0 };
  const [[d], recent] = await Promise.all([
    deps.db
      .select({ opens: sql<number>`coalesce(sum(${shareLinkDays.opens}), 0)::int`, started: sql<number>`coalesce(sum(${shareLinkDays.started}), 0)::int` })
      .from(shareLinkDays)
      .where(and(inArray(shareLinkDays.linkId, ids), gte(shareLinkDays.day, dayOf(since)))),
    deps.db.select({ id: shareLinkReviews.reviewId }).from(shareLinkReviews).where(and(inArray(shareLinkReviews.linkId, ids), gte(shareLinkReviews.at, since))),
  ]);
  return {
    live: views.filter((v) => v.state === 'live' || v.state === 'full').length,
    opens: d?.opens ?? 0,
    started: d?.started ?? 0,
    published: (await liveAmong(deps.db, recent.map((r) => r.id))).length,
  };
}

export async function shareLinkOf(deps: Deps, listingId: string, id: string): Promise<ShareView | null> {
  return (await shareLinksOf(deps, listingId)).find((l) => l.id === id) ?? null;
}

export type ShareAction = 'pause' | 'resume' | 'end' | 'keep';

/** Pause, resume or end a link, or keep one a burst paused. Returns false when it was already in that state. */
export async function setShareStatus(deps: Deps, link: ShareRow, by: string, action: ShareAction): Promise<boolean> {
  const now = deps.now();
  const set = {
    pause: { status: 'paused' as const, pausedBy: 'business', pausedAt: now },
    resume: { status: 'live' as const, pausedBy: null, pausedAt: null },
    keep: { pausedBy: 'business' },
    end: { status: 'ended' as const, endedAt: now },
  }[action];
  const from = {
    pause: eq(shareLinks.status, 'live'),
    resume: eq(shareLinks.status, 'paused'),
    keep: and(eq(shareLinks.status, 'paused'), eq(shareLinks.pausedBy, 'burst')),
    end: ne(shareLinks.status, 'ended'),
  }[action];
  const verb = { pause: 'paused', resume: 'resumed', keep: 'kept_paused', end: 'ended' }[action];
  return deps.db.transaction(async (tx) => {
    const done = await tx
      .update(shareLinks)
      .set(set)
      .where(and(eq(shareLinks.id, link.id), from, action === 'end' ? undefined : sql`${shareLinks.expiresAt} > ${now.toISOString()}::timestamptz`))
      .returning({ id: shareLinks.id });
    if (done.length) await audit(tx, { actorId: by, actorKind: 'user', action: `invites.link_${verb}`, target: `share-link:${link.id}` }, now);
    return done.length > 0;
  });
}

// ---- The person who opens it ----------------------------------------------------------------------------

export async function shareByCode(deps: Deps, code: string): Promise<{ link: ShareRow; listing: ListingRow; state: ShareState } | null> {
  const [link] = await deps.db.select().from(shareLinks).where(eq(shareLinks.code, code)).limit(1);
  const listing = link ? await listingById(deps.db, link.listingId) : undefined;
  if (!link || !listing) return null;
  return { link, listing, state: await stateNow(deps, link) };
}

/**
 * Counts an open. Past 20 a minute from one network the link slows down for that network; a burst of 40 in ten
 * minutes pauses it for everyone and tells the Trust desk. The network is a keyed hash, kept a day at most.
 */
export async function noteOpen(deps: Deps, link: ShareRow, network: string): Promise<'ok' | 'slow' | 'paused'> {
  const now = deps.now();
  const burst = await hitLimit(deps.db, `share-burst:${link.id}:${network}`, SHARE.burst, SHARE.burstWindowSec, now);
  if (!burst.ok) {
    if (link.status === 'live') await pauseForBurst(deps, link, burst.count);
    return 'paused';
  }
  if (!(await hitLimit(deps.db, `share-open:${link.id}:${network}`, SHARE.opensPerMinute, 60, now)).ok) return 'slow';
  await bump(deps, link.id, now, 'opens');
  return 'ok';
}

export async function noteStart(deps: Deps, link: ShareRow, network: string): Promise<void> {
  const now = deps.now();
  if ((await hitLimit(deps.db, `share-start:${link.id}:${network}`, SHARE.startsPer10Min, 600, now)).ok) await bump(deps, link.id, now, 'started');
}

async function bump(deps: Deps, linkId: string, now: Date, what: 'opens' | 'started') {
  const col = what === 'opens' ? shareLinkDays.opens : shareLinkDays.started;
  await deps.db
    .insert(shareLinkDays)
    .values({ linkId, day: dayOf(now), [what]: 1 })
    .onConflictDoUpdate({ target: [shareLinkDays.linkId, shareLinkDays.day], set: { [what]: sql`${col} + 1` } });
}

async function pauseForBurst(deps: Deps, link: ShareRow, opens: number) {
  const now = deps.now();
  await deps.db.transaction(async (tx) => {
    const done = await tx
      .update(shareLinks)
      .set({ status: 'paused', pausedBy: 'burst', pausedAt: now, burstAt: now, burstOpens: opens })
      .where(and(eq(shareLinks.id, link.id), eq(shareLinks.status, 'live')))
      .returning({ id: shareLinks.id });
    if (!done.length) return;
    await audit(tx, { actorId: null, actorKind: 'system', action: 'invites.link_burst', target: `share-link:${link.id}`, detail: { opens } }, now);
    await emit(tx, 'invites.link_burst', { linkId: link.id, opens }, now);
  });
}

export const shareHandlers: Record<string, (deps: Deps, p: Record<string, unknown>) => Promise<void>> = {
  // G22, to every owner, unless someone has already resumed or kept the link.
  'invites.link_burst': async (deps, p) => {
    const link = await shareById(deps, String(p.linkId));
    if (!link || link.status !== 'paused' || link.pausedBy !== 'burst') return;
    const listing = await listingById(deps.db, link.listingId);
    if (!listing) return;
    for (const id of await ownerIds(deps, link.vendorId)) {
      const to = await recipientOf(deps, id);
      if (!to) continue;
      await sendEmail(deps, to.email, 'G22', {
        firstName: to.firstName,
        business: listing.companyName,
        product: listing.name,
        linkName: link.name,
        opens: Number(p.opens),
        minutes: SHARE.burstWindowSec / 60,
        linkPath: `/business/listings/${listing.slug}/review-links/${link.id}`,
      });
    }
  },
};

/**
 * A review sent from a review link counts for it, and shows “Invited by the business”, only while the link works:
 * not paused, ended or full.
 */
export async function attachReview(deps: Deps, link: ShareRow, reviewId: string): Promise<void> {
  if ((await stateNow(deps, link)) !== 'live') return;
  const took = await deps.db.insert(shareLinkReviews).values({ reviewId, linkId: link.id, at: deps.now() }).onConflictDoNothing().returning({ id: shareLinkReviews.reviewId });
  if (took.length) await markInvited(deps, reviewId, link.id);
}

export async function shareById(deps: Deps, id: string): Promise<ShareRow | null> {
  return (await deps.db.select().from(shareLinks).where(eq(shareLinks.id, id)).limit(1))[0] ?? null;
}

/** Hourly: links past their last day end. */
export async function endShareLinks(deps: Deps): Promise<number> {
  const now = deps.now();
  const gone = await deps.db
    .update(shareLinks)
    .set({ status: 'ended', endedAt: now })
    .where(and(ne(shareLinks.status, 'ended'), lte(shareLinks.expiresAt, now)))
    .returning({ id: shareLinks.id });
  return gone.length;
}

// ---- The Trust desk -------------------------------------------------------------------------------------

export interface BurstView {
  link: ShareRow;
  listing: { name: string; slug: string; companyName: string } | null;
  reviews: { publicId: string; status: string }[];
}

const unchecked = and(isNotNull(shareLinks.burstAt), or(sql`${shareLinks.checkedAt} is null`, sql`${shareLinks.checkedAt} < ${shareLinks.burstAt}`));

export async function burstCount(deps: Deps): Promise<number> {
  const [row] = await deps.db.select({ n: count() }).from(shareLinks).where(unchecked);
  return row?.n ?? 0;
}

/** Links a burst paused that nobody on the desk has checked yet, with the reviews written through each in the day before. */
export async function burstList(deps: Deps): Promise<BurstView[]> {
  const links = await deps.db.select().from(shareLinks).where(unchecked).orderBy(desc(shareLinks.burstAt)).limit(100);
  return Promise.all(
    links.map(async (link) => {
      const [l, rows] = await Promise.all([
        listingById(deps.db, link.listingId),
        deps.db
          .select({ id: shareLinkReviews.reviewId })
          .from(shareLinkReviews)
          .where(and(eq(shareLinkReviews.linkId, link.id), gte(shareLinkReviews.at, new Date(link.burstAt!.getTime() - DAY))))
          .orderBy(desc(shareLinkReviews.at))
          .limit(20),
      ]);
      return { link, listing: l ? { name: l.name, slug: l.slug, companyName: l.companyName } : null, reviews: await publicIdsOf(deps.db, rows.map((r) => r.id)) };
    }),
  );
}

export async function markBurstChecked(deps: Deps, staffId: string, linkId: string): Promise<boolean> {
  const now = deps.now();
  return deps.db.transaction(async (tx) => {
    const done = await tx
      .update(shareLinks)
      .set({ checkedAt: now, checkedBy: staffId })
      .where(and(eq(shareLinks.id, linkId), unchecked))
      .returning({ id: shareLinks.id });
    if (done.length) await audit(tx, { actorId: staffId, actorKind: 'staff', action: 'invites.burst_checked', target: `share-link:${linkId}` }, now);
    return done.length > 0;
  });
}
