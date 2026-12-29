/** Commerce use cases: resolve /go/ links, count clicks, manage a seller's website links. */
import { and, count, desc, eq, gt, gte, inArray, ne, sql } from 'drizzle-orm';
import { randomId, uuidv7 } from '../../platform/crypto';
import type { Db } from '../../platform/db/client';
import type { Deps } from '../../platform/deps';
import { audit } from '../../platform/store';
import { hostBelongsTo } from '../../platform/text';
import { type ListingRow, listingById } from '../catalog';
import { conversionCounts } from './conversions';
import { provedDomain } from '../vendors';
import { classifyClick, countryName, deviceClass, deviceLabel, FROM_LABEL, type FromPage, fromPage, LINK_ALPHABET, taggedUrl, type ValidLink, type Visits, VISITS } from './domain';
import { lastDays } from '../../platform/zone';
import { blockedDomains, clicks, leads, type LinkPurpose, outboundLinks } from './tables';

export type LinkRow = typeof outboundLinks.$inferSelect;

/** Each listing's live link for one button (Visit website by default), for all countries. A paused one isn't offered: it ends on "not answering". */
export async function visitLinks(db: Db, listingIds: string[], purpose: LinkPurpose = 'visit_website'): Promise<Map<string, string>> {
  if (listingIds.length === 0) return new Map();
  const rows = await db
    .select({ id: outboundLinks.id, listingId: outboundLinks.listingId })
    .from(outboundLinks)
    .where(and(inArray(outboundLinks.listingId, listingIds), eq(outboundLinks.purpose, purpose), eq(outboundLinks.country, 'ALL'), eq(outboundLinks.status, 'active')));
  return new Map(rows.map((r) => [r.listingId, r.id]));
}

export type GoCase =
  | { kind: 'missing' }
  | { kind: 'stopped'; listing: ListingRow }
  | { kind: 'paused'; listing: ListingRow }
  | { kind: 'unproved'; listing: ListingRow; url: string }
  | { kind: 'proved'; listing: ListingRow; url: string };

async function domainBlocked(db: Db, host: string): Promise<boolean> {
  const rows = await db.select({ d: blockedDomains.domain }).from(blockedDomains);
  return rows.some((r) => hostBelongsTo(host, r.d));
}

/**
 * The five cases a buyer can meet (section 84). The address comes only from a saved link id:
 * there is no way to make /go/ send anyone to an address of their choosing.
 */
export async function resolveGo(
  deps: Deps,
  linkId: string,
  visit: { from: FromPage; country: string | null; tracked: boolean; userAgent: string; purposeHeader: string | null; secPurpose: string | null; visitorHash: string },
): Promise<GoCase & { target?: string }> {
  const { db } = deps;
  const base = (await db.select().from(outboundLinks).where(eq(outboundLinks.id, linkId)).limit(1))[0];
  if (!base) return { kind: 'missing' };
  const listing = await listingById(db, base.listingId);
  if (!listing || listing.state === 'merged' || listing.state === 'draft') return { kind: 'missing' };

  // A link for the visitor's own country wins over "All countries".
  let link = base;
  if (visit.country && base.country === 'ALL') {
    const local = (
      await db
        .select()
        .from(outboundLinks)
        .where(and(eq(outboundLinks.listingId, base.listingId), eq(outboundLinks.purpose, base.purpose), eq(outboundLinks.country, visit.country), ne(outboundLinks.status, 'stopped')))
        .limit(1)
    )[0];
    if (local) link = local;
  }

  const host = new URL(link.url).hostname;
  if (link.status === 'stopped' || listing.state === 'suspended' || listing.state === 'discontinued' || (await domainBlocked(db, host))) return { kind: 'stopped', listing };
  if (link.status === 'paused') return { kind: 'paused', listing };

  const proved = await provedDomain(deps, listing.vendorId);
  const isProved = !!proved && hostBelongsTo(host, proved);
  const now = deps.now();
  const cls = classifyClick({ userAgent: visit.userAgent, purpose: visit.purposeHeader, secPurpose: visit.secPurpose });
  let counted = cls.counted;
  let reason: string | null = cls.counted ? null : cls.reason;
  if (counted) {
    const recent = await db
      .select({ n: count() })
      .from(clicks)
      .where(and(eq(clicks.linkId, link.id), eq(clicks.visitorHash, visit.visitorHash), gt(clicks.createdAt, new Date(now.getTime() - 30_000))));
    if ((recent[0]?.n ?? 0) > 0) {
      counted = false;
      reason = 'repeat';
    }
  }
  const tracked = visit.tracked && isProved;
  const clickId = tracked ? `c_${randomId(8, LINK_ALPHABET)}` : null;
  await db.insert(clicks).values({
    id: uuidv7(now.getTime()),
    clickId,
    linkId: link.id,
    listingId: listing.id,
    fromPage: visit.from,
    counted,
    notCountedReason: reason,
    tracked,
    deviceClass: cls.counted ? deviceClass(visit.userAgent) : 'bot',
    country: visit.country,
    visitorHash: visit.visitorHash,
    createdAt: now,
  });

  if (!isProved) return { kind: 'unproved', listing, url: link.url };
  const target = clickId
    ? taggedUrl(link.url, { from: visit.from, purpose: link.purpose, clickId, sponsored: link.sponsored, campaign: link.campaign })
    : link.url;
  return { kind: 'proved', listing, url: target };
}

export async function linksOf(db: Db, listingId: string): Promise<LinkRow[]> {
  return db.select().from(outboundLinks).where(eq(outboundLinks.listingId, listingId)).orderBy(desc(outboundLinks.createdAt));
}

export async function createLink(deps: Deps, listing: ListingRow, actorId: string, v: ValidLink): Promise<string> {
  const now = deps.now();
  const id = `lnk_${randomId(6, LINK_ALPHABET)}`;
  await deps.db.transaction(async (tx) => {
    await tx.insert(outboundLinks).values({ id, listingId: listing.id, purpose: v.purpose, country: v.country, url: v.url, campaign: v.campaign, createdBy: actorId, createdAt: now, updatedAt: now });
    await audit(tx, { actorId, actorKind: 'user', action: 'link.created', target: `listing:${listing.id}`, detail: { linkId: id, purpose: v.purpose, country: v.country } }, now);
  });
  return id;
}

export async function stopLink(deps: Deps, listing: ListingRow, actorId: string, linkId: string): Promise<boolean> {
  const now = deps.now();
  return deps.db.transaction(async (tx) => {
    const rows = await tx
      .update(outboundLinks)
      .set({ status: 'stopped', updatedAt: now })
      .where(and(eq(outboundLinks.id, linkId), eq(outboundLinks.listingId, listing.id), ne(outboundLinks.status, 'stopped')))
      .returning({ id: outboundLinks.id });
    if (rows.length === 0) return false;
    await audit(tx, { actorId, actorKind: 'user', action: 'link.stopped', target: `listing:${listing.id}`, detail: { linkId } }, now);
    return true;
  });
}

/** Visits in the last 30 days per link: all, and counted after checks (screen C02). */
export async function clickCounts(deps: Deps, listingId: string): Promise<Map<string, { all: number; counted: number }>> {
  const since = new Date(deps.now().getTime() - 30 * 86_400_000);
  const rows = await deps.db
    .select({ linkId: clicks.linkId, counted: clicks.counted, n: count() })
    .from(clicks)
    .where(and(eq(clicks.listingId, listingId), gt(clicks.createdAt, since)))
    .groupBy(clicks.linkId, clicks.counted);
  const out = new Map<string, { all: number; counted: number }>();
  for (const r of rows) {
    const e = out.get(r.linkId) ?? { all: 0, counted: 0 };
    e.all += r.n;
    if (r.counted) e.counted += r.n;
    out.set(r.linkId, e);
  }
  return out;
}

/** Buyer interest for the Trust Map: counted visits from NaiView plus demo and pricing requests, per listing, since a date. */
export async function interestSince(db: Db, listingIds: string[], since: Date): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  if (listingIds.length === 0) return out;
  const [visits, asks] = await Promise.all([
    db.select({ id: clicks.listingId, n: count() }).from(clicks).where(and(inArray(clicks.listingId, listingIds), eq(clicks.counted, true), gte(clicks.createdAt, since))).groupBy(clicks.listingId),
    db.select({ id: leads.listingId, n: count() }).from(leads).where(and(inArray(leads.listingId, listingIds), gte(leads.createdAt, since))).groupBy(leads.listingId),
  ]);
  for (const r of [...visits, ...asks]) out.set(r.id, (out.get(r.id) ?? 0) + Number(r.n));
  return out;
}

/** What the business dashboard (screen S03) shows about buyers: counted visits and requests, now and the 30 days before. */
export interface BuyerActivity {
  visits30: number;
  visitsPrev30: number;
  requests30: number;
  /** Requests nobody on the team has marked yet. */
  unanswered: number;
}

export async function buyerActivity(db: Db, listingId: string, now: Date): Promise<BuyerActivity> {
  const d30 = new Date(now.getTime() - 30 * 86_400_000);
  const d60 = new Date(now.getTime() - 60 * 86_400_000);
  const [[v], [l]] = await Promise.all([
    db
      .select({ now: sql<number>`count(*) filter (where ${clicks.createdAt} >= ${d30})::int`, before: sql<number>`count(*) filter (where ${clicks.createdAt} < ${d30})::int` })
      .from(clicks)
      .where(and(eq(clicks.listingId, listingId), eq(clicks.counted, true), gte(clicks.createdAt, d60))),
    db
      .select({ recent: sql<number>`count(*) filter (where ${leads.createdAt} >= ${d30})::int`, open: sql<number>`count(*) filter (where ${leads.status} = 'new')::int` })
      .from(leads)
      .where(eq(leads.listingId, listingId)),
  ]);
  return { visits30: Number(v?.now ?? 0), visitsPrev30: Number(v?.before ?? 0), requests30: Number(l?.recent ?? 0), unanswered: Number(l?.open ?? 0) };
}

/** The visits report (screen C02): the last 30 days in the business's chosen zone, from six small grouped counts. */
export async function visitsOf(deps: Deps, listingId: string, zone: string): Promise<Visits> {
  const { days, starts } = lastDays(deps.now(), VISITS.days, zone);
  const db = deps.db;
  const inWindow = and(eq(clicks.listingId, listingId), gte(clicks.createdAt, new Date(starts[0]!)));
  const counted = and(inWindow, eq(clicks.counted, true));
  // Quarter hours: every zone's day starts on one, so each falls wholly inside a day.
  const quarter = sql<number>`floor(extract(epoch from ${clicks.createdAt}) / 900)::bigint`;
  const [quarters, reasons, pages, countries, devices, led] = await Promise.all([
    db.select({ q: quarter, counted: clicks.counted, n: count() }).from(clicks).where(inWindow).groupBy(quarter, clicks.counted).orderBy(quarter),
    db.select({ reason: clicks.notCountedReason, n: count() }).from(clicks).where(and(inWindow, eq(clicks.counted, false))).groupBy(clicks.notCountedReason),
    db.select({ k: clicks.fromPage, n: count() }).from(clicks).where(counted).groupBy(clicks.fromPage),
    db.select({ k: clicks.country, n: count() }).from(clicks).where(counted).groupBy(clicks.country),
    db.select({ k: clicks.deviceClass, n: count() }).from(clicks).where(counted).groupBy(clicks.deviceClass),
    conversionCounts(db, listingId, new Date(starts[0]!)),
  ]);
  const list = days.map((day) => ({ day, all: 0, counted: 0 }));
  let i = 0;
  for (const r of quarters) {
    const at = Number(r.q) * 900_000;
    while (i < list.length - 1 && at >= starts[i + 1]!) i++;
    if (at < starts[i]! || at >= starts[i + 1]!) continue;
    list[i]!.all += r.n;
    if (r.counted) list[i]!.counted += r.n;
  }
  const notCounted = { bot: 0, prefetch: 0, repeat: 0 };
  for (const r of reasons) if (r.reason === 'bot' || r.reason === 'prefetch' || r.reason === 'repeat') notCounted[r.reason] += r.n;
  const ranked = (rows: { k: string | null; n: number }[], label: (k: string | null) => string): [string, number][] => {
    const m = new Map<string, number>();
    for (const r of rows) m.set(label(r.k), (m.get(label(r.k)) ?? 0) + r.n);
    return [...m].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  };
  return {
    zone,
    days,
    all: list.reduce((t, d) => t + d.all, 0),
    counted: list.reduce((t, d) => t + d.counted, 0),
    notCounted,
    perDay: list,
    byPage: ranked(pages, (k) => FROM_LABEL[fromPage(k ?? undefined)]),
    byCountry: ranked(countries, countryName),
    byDevice: ranked(devices, (k) => deviceLabel(k ?? '')),
    led,
  };
}
