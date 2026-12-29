/**
 * Conversions (section 85): what a business says a click from NaiView led to. Reported by its own system or as a CSV
 * file. Each is tied to a click NaiView sent, so nothing about the buyer is ever needed.
 */
import { and, eq, gte, inArray, lt, sql, sum } from 'drizzle-orm';
import { uuidv7 } from '../../platform/crypto';
import type { Db } from '../../platform/db/client';
import type { Deps } from '../../platform/deps';
import { audit, hitLimit } from '../../platform/store';
import type { ListingRow } from '../catalog';
import { CONVERSION, CONVERSION_MSG, type ConversionInput, occurredAt, readConversions } from './domain';
import { clicks, type ConversionEvent, conversions } from './tables';

const DAY = 86_400_000;
const expired = (clickAt: Date, now: Date) => clickAt.getTime() < now.getTime() - CONVERSION.clickDays * DAY;

export type ConversionResult = { kind: 'counted' | 'again'; id: string; listingId: string } | { kind: 'missing' } | { kind: 'expired' } | { kind: 'invalid'; message: string };

/** One conversion from a business's own system. A click on anyone else's link is as unknown as a made-up one. */
export async function recordConversion(deps: Deps, o: { listingIds: string[]; apiKeyId: string; input: ConversionInput }): Promise<ConversionResult> {
  const now = deps.now();
  const { input } = o;
  if (!o.listingIds.length) return { kind: 'missing' };
  const [click] = await deps.db.select().from(clicks).where(and(eq(clicks.clickId, input.clickId), inArray(clicks.listingId, o.listingIds)));
  if (!click) return { kind: 'missing' };
  if (expired(click.createdAt, now)) return { kind: 'expired' };
  const when = occurredAt(input.occurred, click.createdAt, now);
  if (!when.ok) return { kind: 'invalid', message: when.message };
  return deps.db.transaction(async (tx) => {
    const id = uuidv7(now.getTime());
    const [row] = await tx
      .insert(conversions)
      .values({ id, clickId: input.clickId, listingId: click.listingId, event: input.event, valueCents: input.valueCents, occurredAt: when.at, reportedAt: now, via: 'api' })
      .onConflictDoNothing({ target: [conversions.clickId, conversions.event] })
      .returning({ id: conversions.id });
    if (!row) {
      const [first] = await tx.select({ id: conversions.id }).from(conversions).where(and(eq(conversions.clickId, input.clickId), eq(conversions.event, input.event)));
      return { kind: 'again' as const, id: first!.id, listingId: click.listingId };
    }
    await audit(tx, { actorId: null, actorKind: 'system', action: 'conversion.reported', target: `listing:${click.listingId}`, detail: { conversionId: id, event: input.event, apiKeyId: o.apiKeyId } }, now);
    return { kind: 'counted' as const, id, listingId: click.listingId };
  });
}

export type Upload = { kind: 'done'; counted: number; again: number; problems: { row: number; message: string }[] } | { kind: 'refused'; message: string; status: 422 | 429 };

/** A CSV of conversions. Good rows count and the others are listed; sending the same file again counts nothing twice. */
export async function uploadConversions(deps: Deps, listing: ListingRow, userId: string, text: string): Promise<Upload> {
  const now = deps.now();
  if (!(await hitLimit(deps.db, `conversions:${listing.id}`, CONVERSION.uploadsPerHour, 3600, now)).ok) return { kind: 'refused', message: `You can upload ${CONVERSION.uploadsPerHour} files an hour. Try again later.`, status: 429 };
  const file = readConversions(text);
  if (!file.ok) return { kind: 'refused', message: file.message, status: 422 };
  const problems = [...file.problems];
  const ids = [...new Set(file.rows.map((r) => r.clickId))];
  const found = ids.length ? await deps.db.select({ id: clicks.clickId, at: clicks.createdAt }).from(clicks).where(and(eq(clicks.listingId, listing.id), inArray(clicks.clickId, ids))) : [];
  const clickAt = new Map(found.map((c) => [c.id, c.at]));
  const values: (typeof conversions.$inferInsert)[] = [];
  for (const r of file.rows) {
    const at = clickAt.get(r.clickId);
    const when = at && !expired(at, now) ? occurredAt(r.occurred, at, now) : null;
    if (!at) problems.push({ row: r.row, message: CONVERSION_MSG.unknown });
    else if (!when) problems.push({ row: r.row, message: CONVERSION_MSG.old });
    else if (!when.ok) problems.push({ row: r.row, message: when.message });
    else values.push({ id: uuidv7(now.getTime()), clickId: r.clickId, listingId: listing.id, event: r.event, valueCents: r.valueCents, occurredAt: when.at, reportedAt: now, via: 'csv' });
  }
  const counted = values.length
    ? await deps.db.transaction(async (tx) => {
        const rows = await tx.insert(conversions).values(values).onConflictDoNothing({ target: [conversions.clickId, conversions.event] }).returning({ id: conversions.id });
        if (rows.length) await audit(tx, { actorId: userId, actorKind: 'user', action: 'conversion.uploaded', target: `listing:${listing.id}`, detail: { count: rows.length } }, now);
        return rows.length;
      })
    : 0;
  return { kind: 'done', counted, again: values.length - counted, problems: problems.sort((a, b) => a.row - b.row) };
}

/** What the report shows: how many of each since a moment, and what the paid ones were worth. */
export async function conversionCounts(db: Db, listingId: string, from: Date): Promise<Record<ConversionEvent, number> & { paidCents: number }> {
  const rows = await db
    .select({ event: conversions.event, n: sql<number>`count(*)`.mapWith(Number), cents: sum(conversions.valueCents).mapWith(Number) })
    .from(conversions)
    .where(and(eq(conversions.listingId, listingId), gte(conversions.occurredAt, from)))
    .groupBy(conversions.event);
  const of = (e: ConversionEvent) => rows.find((r) => r.event === e);
  return { trial_started: of('trial_started')?.n ?? 0, demo_booked: of('demo_booked')?.n ?? 0, paid: of('paid')?.n ?? 0, paidCents: of('paid')?.cents ?? 0 };
}

export async function sweepConversions(db: Db, now: Date): Promise<number> {
  return (await db.delete(conversions).where(lt(conversions.reportedAt, new Date(now.getTime() - CONVERSION.keepDays * DAY))).returning({ id: conversions.id })).length;
}
