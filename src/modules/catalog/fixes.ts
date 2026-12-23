/**
 * Listing fixes (K06, G11, G12): a buyer says a fact on a product page is wrong and shows where they saw the right one.
 * The business gets 7 days to fix it or say it's right; then, or straight away for a page nobody has claimed, the desk
 * checks the source. When the buyer was right, the product page carries NaiView's checked note until the business
 * updates its details.
 */
import { and, asc, desc, eq, inArray, isNotNull, lte, or, sql } from 'drizzle-orm';
import { randomBytes, uuidv7 } from '../../platform/crypto';
import type { Db } from '../../platform/db/client';
import type { FieldError } from '../../platform/forms';
import { charCount, formatUsd, tidyText } from '../../platform/text';
import type { ListingRow } from './repo';
import { listingFixes } from './tables';

export const FIX = {
  /** Days the business has before the desk checks. */
  days: 7,
  valueMin: 2,
  valueMax: 200,
  sourceMax: 500,
  answerMin: 20,
  answerMax: 300,
  perDay: 5,
} as const;

export const FIX_FIELDS = [
  ['price', 'Price'],
  ['features', 'Features'],
  ['company', 'Company details'],
  ['other', 'Something else'],
] as const;
export type FixField = (typeof FIX_FIELDS)[number][0];
export const FIX_FIELD_LABEL: Record<FixField, string> = Object.fromEntries(FIX_FIELDS) as Record<FixField, string>;

export type FixRow = typeof listingFixes.$inferSelect;

export interface FixForm {
  product: string;
  field: string;
  value: string;
  source: string;
}

export interface FixInput {
  field: FixField;
  suggested: string;
  sourceUrl: string;
}

const PRICE = /^\$?\s*(\d{1,6})(?:\.(\d{1,2}))?$/;

/** Checks the form. A price is a number of US dollars, like 6 or 6.50; anything else is short text. */
export function checkFix(f: FixForm): { ok: true; value: FixInput } | { ok: false; errors: FieldError[] } {
  const errors: FieldError[] = [];
  const field = FIX_FIELDS.find(([k]) => k === f.field)?.[0];
  if (!f.product) errors.push({ field: 'product', message: 'Choose the product.' });
  if (!field) errors.push({ field: 'field', message: 'Choose what is wrong.' });
  const value = tidyText(f.value).replace(/\s+/g, ' ');
  let suggested = value;
  if (field === 'price') {
    const m = PRICE.exec(value);
    if (!m) errors.push({ field: 'value', message: 'Enter the price in US dollars, like 6 or 6.50.' });
    else suggested = formatUsd(Number(m[1]) * 100 + Number((m[2] ?? '').padEnd(2, '0')));
  } else {
    const n = charCount(value);
    if (n < FIX.valueMin || n > FIX.valueMax) errors.push({ field: 'value', message: `Say what it should say in ${FIX.valueMin} to ${FIX.valueMax} characters.` });
  }
  const source = f.source.trim();
  let url: URL | null = null;
  try {
    url = new URL(source);
  } catch {
    url = null;
  }
  if (!url || url.protocol !== 'https:' || !url.hostname.includes('.') || source.length > FIX.sourceMax) {
    errors.push({ field: 'source', message: 'Paste the link where you saw it, starting with https://' });
  }
  if (errors.length || !field || !url) return { ok: false, errors };
  return { ok: true, value: { field, suggested, sourceUrl: url.toString() } };
}

/** What the page shows now for that field, so the business and the desk see both side by side. */
function shownNow(l: ListingRow, field: FixField): string | null {
  if (field === 'price') {
    const plans = l.pricing?.plans ?? [];
    const priced = plans.filter((p) => p.priceCents !== null).sort((a, b) => a.priceCents! - b.priceCents!);
    const low = priced[0];
    if (!low) return plans.length ? 'Custom quote' : null;
    return low.priceCents === 0 ? `Free (${low.name})` : `${formatUsd(low.priceCents!)} ${low.unit}`.trim();
  }
  const a = l.attributes;
  if (field === 'features') return (a.features ?? []).join(', ').slice(0, 300) || null;
  if (field === 'company') return [a.founded ? `Founded ${a.founded}` : '', a.teamSize ? `${a.teamSize} people` : ''].filter(Boolean).join(' · ') || null;
  return null;
}

/** F- and four letters or digits, without the ones that look alike. */
function newRef(): string {
  const abc = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  return `F-${[...randomBytes(4)].map((b) => abc[b % abc.length]).join('')}`;
}

export const isFixRef = (s: string) => /^F-[A-Z2-9]{4}$/.test(s);

/** Saves a suggestion. 'twice': this person already has one open on this field of this listing. */
export async function addFix(db: Db, l: ListingRow, userId: string, input: FixInput, now: Date): Promise<FixRow | 'twice'> {
  const [open] = await db
    .select({ id: listingFixes.id })
    .from(listingFixes)
    .where(and(eq(listingFixes.listingId, l.id), eq(listingFixes.userId, userId), eq(listingFixes.field, input.field), inArray(listingFixes.status, ['open', 'kept'])))
    .limit(1);
  if (open) return 'twice';
  // Nobody to answer for an unclaimed page, so the desk checks it straight away.
  const dueAt = l.vendorId ? new Date(now.getTime() + FIX.days * 86_400_000) : now;
  for (let i = 0; i < 5; i++) {
    const [row] = await db
      .insert(listingFixes)
      .values({ id: uuidv7(now.getTime()), ref: newRef(), listingId: l.id, userId, field: input.field, shown: shownNow(l, input.field), suggested: input.suggested, sourceUrl: input.sourceUrl, dueAt, createdAt: now })
      .onConflictDoNothing({ target: listingFixes.ref })
      .returning();
    if (row) return row;
  }
  throw new Error('no free fix reference');
}

export async function fixByRef(db: Db, ref: string): Promise<FixRow | undefined> {
  return isFixRef(ref) ? (await db.select().from(listingFixes).where(eq(listingFixes.ref, ref)).limit(1))[0] : undefined;
}

export async function fixById(db: Db, id: string): Promise<FixRow | undefined> {
  return (await db.select().from(listingFixes).where(eq(listingFixes.id, id)).limit(1))[0];
}

/** The business's answer, while the suggestion is still theirs to answer. */
export async function answerFix(db: Db, id: string, by: string, answer: 'fixed' | 'kept', note: string | null, now: Date): Promise<boolean> {
  const rows = await db
    .update(listingFixes)
    .set({ status: answer, answeredBy: by, answer: note, answeredAt: now })
    .where(and(eq(listingFixes.id, id), eq(listingFixes.status, 'open')))
    .returning({ id: listingFixes.id });
  return rows.length === 1;
}

/** What the desk checks: past the business's 7 days, or answered "it's right". */
const deskWhere = (now: Date) => or(and(eq(listingFixes.status, 'open'), lte(listingFixes.dueAt, now)), eq(listingFixes.status, 'kept'));

export async function fixesToCheck(db: Db, now: Date, limit = 100): Promise<FixRow[]> {
  return db.select().from(listingFixes).where(deskWhere(now)).orderBy(asc(listingFixes.dueAt)).limit(limit);
}

export async function fixesToCheckCount(db: Db, now: Date): Promise<number> {
  const [r] = await db.select({ n: sql<number>`count(*)` }).from(listingFixes).where(deskWhere(now));
  return Number(r?.n ?? 0);
}

/** The desk's decision. A right suggestion puts the checked note on the product page. */
export async function decideFix(db: Db, id: string, by: string, right: boolean, note: string | null, now: Date): Promise<FixRow | null> {
  const [row] = await db
    .update(listingFixes)
    .set({ status: right ? 'changed' : 'right', decidedBy: by, decidedAt: now, note: right ? note : null, noteShown: right })
    .where(and(eq(listingFixes.id, id), deskWhere(now)))
    .returning();
  return row ?? null;
}

/** NaiView's checked notes on a product page. */
export async function checkedNotes(db: Db, listingId: string): Promise<Pick<FixRow, 'field' | 'note' | 'decidedAt'>[]> {
  return db
    .select({ field: listingFixes.field, note: listingFixes.note, decidedAt: listingFixes.decidedAt })
    .from(listingFixes)
    .where(and(eq(listingFixes.listingId, listingId), eq(listingFixes.noteShown, true), isNotNull(listingFixes.note)))
    .orderBy(desc(listingFixes.decidedAt))
    .limit(4);
}

/** The business updated its details, so its own words replace our notes. */
export async function clearCheckedNotes(db: Db, listingId: string): Promise<number> {
  return (await db.update(listingFixes).set({ noteShown: false }).where(and(eq(listingFixes.listingId, listingId), eq(listingFixes.noteShown, true))).returning({ id: listingFixes.id })).length;
}

/** Open suggestions for a business's listings, for its dashboard. */
export async function openFixesFor(db: Db, listingIds: string[]): Promise<FixRow[]> {
  if (!listingIds.length) return [];
  return db.select().from(listingFixes).where(and(inArray(listingFixes.listingId, listingIds), eq(listingFixes.status, 'open'))).orderBy(asc(listingFixes.dueAt)).limit(50);
}

/** A person's own suggestions, for their data download. */
export async function fixesBy(db: Db, userId: string): Promise<FixRow[]> {
  return db.select().from(listingFixes).where(eq(listingFixes.userId, userId)).orderBy(asc(listingFixes.createdAt));
}

/** When an account goes, its suggestions stay for the listing's sake but no longer point to anyone. */
export async function forgetFixer(db: Db, userId: string): Promise<number> {
  return (await db.update(listingFixes).set({ userId: null }).where(eq(listingFixes.userId, userId)).returning({ id: listingFixes.id })).length;
}
