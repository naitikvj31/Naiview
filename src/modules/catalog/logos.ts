/**
 * A listing's logo: sent by the business, seen by the desk, then by buyers. Files sit in the file store like every other
 * one, encrypted with a key of their own, so a logo still waiting can't be read by anyone who gets at the store.
 */
import { and, asc, count, desc, eq, inArray, lt } from 'drizzle-orm';
import { randomToken, uuidv7 } from '../../platform/crypto';
import type { Db } from '../../platform/db/client';
import type { Deps } from '../../platform/deps';
import { cleanPicture, PICTURE_EXT, type PictureType } from '../../platform/picture';
import { audit, emit, hitLimit } from '../../platform/store';
import type { ListingRow } from './repo';
import { listingLogos, listings } from './tables';

export type LogoRow = typeof listingLogos.$inferSelect;

export const LOGO = {
  minSide: 64,
  maxSide: 512,
  /** The most a business may send. */
  maxBytes: 512 * 1024,
  /** The most we keep, once cleaned: every buyer who opens the page downloads it. */
  maxKept: 32 * 1024,
  /** What the page's script makes of any picture: sharp on a phone at the largest size a logo shows. */
  shrinkTo: 160,
  perDay: 10,
  keepAnswerDays: 90,
} as const;

const WHY: Record<string, string> = {
  type: 'Use a PNG, JPG or WebP picture. Other kinds, SVG included, aren’t accepted.',
  size: `Make it ${LOGO.minSide} to ${LOGO.maxSide} pixels on each side.`,
  shape: 'Make it square, with the same width and height.',
  broken: 'We couldn’t read this picture. Save it again as a PNG and try once more.',
  animated: 'Use a still picture. Animated ones aren’t accepted.',
};

export type LogoSent = { kind: 'sent' } | { kind: 'gone' } | { kind: 'refused'; message: string };

const FILE_GONE = { storeKey: null, keyBox: null } as const;
const dropFile = (tx: Db, storeKey: string | null, now: Date) => (storeKey ? emit(tx, 'listing.logo_dropped', { storeKey }, now) : undefined);

/** Checks, cleans and stores a logo for the desk. It replaces one still waiting; the live one stays until the answer. */
export async function sendLogo(deps: Deps, l: ListingRow, userId: string, file: File): Promise<LogoSent> {
  const now = deps.now();
  if (l.state !== 'claimed' || !l.vendorId) return { kind: 'gone' };
  const vendorId = l.vendorId;
  if (file.size > LOGO.maxBytes) return { kind: 'refused', message: 'This picture is over 512 KB. Save a smaller one.' };
  // Counted before the picture is read, because reading it is the work worth limiting.
  if (!(await hitLimit(deps.db, `logo:${l.id}`, LOGO.perDay, 86_400, now)).ok) return { kind: 'refused', message: `You’ve sent ${LOGO.perDay} logos today. Try again tomorrow.` };
  const read = await cleanPicture(new Uint8Array(await file.arrayBuffer()), LOGO);
  if (!read.ok) return { kind: 'refused', message: WHY[read.why]! };
  const { picture } = read;
  if (picture.bytes.length > LOGO.maxKept) {
    return { kind: 'refused', message: `This picture is ${Math.ceil(picture.bytes.length / 1024)} KB, and we keep logos under ${LOGO.maxKept / 1024} KB so your page stays fast. Save it at ${LOGO.shrinkTo} × ${LOGO.shrinkTo} pixels.` };
  }
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', picture.bytes));
  const name = `${[...digest.subarray(0, 16)].map((x) => x.toString(16).padStart(2, '0')).join('')}.${PICTURE_EXT[picture.type]}`;
  const { sealed, keyBox } = await deps.keys.sealFile(picture.bytes);
  const storeKey = randomToken(24);
  await deps.files.put(storeKey, sealed);
  try {
    const saved = await deps.db.transaction(async (tx) => {
      const [still] = await tx.select({ vendorId: listings.vendorId, state: listings.state }).from(listings).where(eq(listings.id, l.id)).for('update');
      if (still?.vendorId !== vendorId || still.state !== 'claimed') return false;
      const [old] = await tx.delete(listingLogos).where(and(eq(listingLogos.listingId, l.id), eq(listingLogos.status, 'waiting'))).returning({ storeKey: listingLogos.storeKey });
      if (old) await dropFile(tx, old.storeKey, now);
      const id = uuidv7(now.getTime());
      await tx.insert(listingLogos).values({ id, listingId: l.id, vendorId, askedBy: userId, file: name, contentType: picture.type, side: picture.width, size: picture.bytes.length, storeKey, keyBox, createdAt: now });
      await audit(tx, { actorId: userId, actorKind: 'user', action: 'listing.logo_asked', target: `listing:${l.id}`, detail: { id, file: name, size: picture.bytes.length } }, now);
      return true;
    });
    if (saved) return { kind: 'sent' };
    await deps.files.delete(storeKey);
    return { kind: 'gone' };
  } catch (err) {
    await deps.files.delete(storeKey);
    throw err;
  }
}

/** The business takes its logo down, and the one waiting with it. Its initials show from then on. */
export async function removeLogo(deps: Pick<Deps, 'db' | 'now'>, l: ListingRow, userId: string): Promise<boolean> {
  const now = deps.now();
  return deps.db.transaction(async (tx) => {
    const [still] = await tx.select({ vendorId: listings.vendorId }).from(listings).where(eq(listings.id, l.id)).for('update');
    if (!still || still.vendorId !== l.vendorId) return false;
    const gone = await tx.delete(listingLogos).where(and(eq(listingLogos.listingId, l.id), inArray(listingLogos.status, ['waiting', 'live']))).returning();
    if (!gone.length) return false;
    for (const g of gone) await dropFile(tx, g.storeKey, now);
    await audit(tx, { actorId: userId, actorKind: 'user', action: 'listing.logo_removed', target: `listing:${l.id}`, detail: { files: gone.map((g) => g.file) } }, now);
    if (gone.some((g) => g.status === 'live')) {
      await tx.update(listings).set({ logo: null }).where(eq(listings.id, l.id));
      await emit(tx, 'listing.changed', { listingId: l.id }, now);
    }
    return true;
  });
}

/** What a listing has: the live logo, the one waiting, and the desk's last no. */
export async function logosOf(db: Db, listingId: string): Promise<{ live: LogoRow | null; waiting: LogoRow | null; refused: LogoRow | null }> {
  const rows = await db.select().from(listingLogos).where(eq(listingLogos.listingId, listingId)).orderBy(desc(listingLogos.createdAt)).limit(20);
  const of = (status: LogoRow['status']) => rows.find((r) => r.status === status) ?? null;
  // An older no stops mattering once a newer logo was sent.
  const last = rows[0];
  return { live: of('live'), waiting: of('waiting'), refused: last && (last.status === 'refused' || last.status === 'taken_down') ? last : null };
}

export async function logoById(db: Db, id: string): Promise<LogoRow | undefined> {
  return (await db.select().from(listingLogos).where(eq(listingLogos.id, id)).limit(1))[0];
}

/** The approved logo behind a public address. A waiting one has no public address. */
export async function liveLogo(db: Db, file: string): Promise<LogoRow | undefined> {
  return (await db.select().from(listingLogos).where(and(eq(listingLogos.file, file), eq(listingLogos.status, 'live'))).limit(1))[0];
}

export async function readLogo(deps: Pick<Deps, 'files' | 'keys'>, x: LogoRow): Promise<{ bytes: Uint8Array<ArrayBuffer>; type: PictureType } | null> {
  const sealed = x.storeKey && x.keyBox ? await deps.files.get(x.storeKey) : null;
  return sealed ? { bytes: await deps.keys.openFile(sealed, x.keyBox!), type: x.contentType } : null;
}

export async function logosToDecide(db: Db, limit = 100): Promise<LogoRow[]> {
  return db.select().from(listingLogos).where(eq(listingLogos.status, 'waiting')).orderBy(asc(listingLogos.createdAt)).limit(limit);
}

export async function logosToDecideCount(db: Db): Promise<number> {
  return Number((await db.select({ n: count() }).from(listingLogos).where(eq(listingLogos.status, 'waiting')))[0]?.n ?? 0);
}

/** The desk's answer to a waiting logo. False when it was answered, replaced or taken back first, or can't go live any more. */
export async function decideLogo(deps: Pick<Deps, 'db' | 'now'>, x: LogoRow, by: string, answer: string | null): Promise<boolean> {
  const now = deps.now();
  return deps.db.transaction(async (tx) => {
    const [l] = await tx.select({ vendorId: listings.vendorId, state: listings.state }).from(listings).where(eq(listings.id, x.listingId)).for('update');
    const [row] = await tx.select().from(listingLogos).where(and(eq(listingLogos.id, x.id), eq(listingLogos.status, 'waiting'))).for('update');
    if (!l || !row) return false;
    const approve = answer === null;
    if (approve && (l.vendorId !== row.vendorId || l.state !== 'claimed')) return false;
    const [old] = await tx.select({ id: listingLogos.id, storeKey: listingLogos.storeKey }).from(listingLogos).where(and(eq(listingLogos.listingId, x.listingId), eq(listingLogos.status, 'live')));
    if (approve) {
      if (old) {
        await tx.delete(listingLogos).where(eq(listingLogos.id, old.id));
        await dropFile(tx, old.storeKey, now);
      }
      await tx.update(listings).set({ logo: row.file }).where(eq(listings.id, x.listingId));
      await emit(tx, 'listing.changed', { listingId: x.listingId }, now);
    } else await dropFile(tx, row.storeKey, now);
    await tx.update(listingLogos).set({ status: approve ? 'live' : 'refused', decidedBy: by, decidedAt: now, answer, ...(approve ? {} : FILE_GONE) }).where(eq(listingLogos.id, x.id));
    await audit(tx, { actorId: by, actorKind: 'staff', action: 'listing.logo_decided', target: `listing:${x.listingId}`, detail: { id: x.id, file: row.file, approved: approve } }, now);
    await emit(tx, 'listing.logo_decided', { id: x.id, replaced: !!old }, now);
    return true;
  });
}

/** The desk takes a live logo down, say when another brand complains. */
export async function takeLogoDown(deps: Pick<Deps, 'db' | 'now'>, x: LogoRow, by: string, answer: string): Promise<boolean> {
  const now = deps.now();
  const { listingId } = x;
  return deps.db.transaction(async (tx) => {
    await tx.select({ id: listings.id }).from(listings).where(eq(listings.id, listingId)).for('update');
    const [row] = await tx.select().from(listingLogos).where(and(eq(listingLogos.id, x.id), eq(listingLogos.status, 'live'))).for('update');
    if (!row) return false;
    await dropFile(tx, row.storeKey, now);
    await tx.update(listingLogos).set({ status: 'taken_down', decidedBy: by, decidedAt: now, answer, ...FILE_GONE }).where(eq(listingLogos.id, row.id));
    await tx.update(listings).set({ logo: null }).where(eq(listings.id, listingId));
    await audit(tx, { actorId: by, actorKind: 'staff', action: 'listing.logo_taken_down', target: `listing:${listingId}`, detail: { id: row.id, file: row.file, reason: answer } }, now);
    await emit(tx, 'listing.changed', { listingId }, now);
    await emit(tx, 'listing.logo_decided', { id: row.id }, now);
    return true;
  });
}

/** When an account goes, the logos it sent stay with the business but no longer point to anyone. */
export async function forgetLogoAsker(db: Db, userId: string): Promise<number> {
  return (await db.update(listingLogos).set({ askedBy: null }).where(eq(listingLogos.askedBy, userId)).returning({ id: listingLogos.id })).length;
}

export async function sweepLogos(deps: Pick<Deps, 'db' | 'now'>): Promise<number> {
  const old = new Date(deps.now().getTime() - LOGO.keepAnswerDays * 86_400_000);
  return (await deps.db.delete(listingLogos).where(and(inArray(listingLogos.status, ['refused', 'taken_down']), lt(listingLogos.decidedAt, old))).returning({ id: listingLogos.id })).length;
}

export const logoHandlers: Record<string, (deps: Deps, p: Record<string, unknown>) => Promise<void>> = {
  'listing.logo_dropped': (deps, p) => deps.files.delete(String(p.storeKey)),
};
