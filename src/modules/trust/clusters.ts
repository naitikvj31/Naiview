/**
 * Fraud signals: clusters (F02). Accounts tied by one network or one device in the last 30 days. Shared networks are
 * normal: offices, colleges and mobile networks put many people behind one address. A cluster matters when its accounts
 * review the same product close together, so those come first. Nothing here hides or rejects a review: acting on a
 * ring takes a second trust lead (rings.ts).
 */
import { lt } from 'drizzle-orm';
import type { FieldError } from '../../platform/forms';
import type { Db } from '../../platform/db/client';
import type { Deps } from '../../platform/deps';
import { audit } from '../../platform/store';
import { charCount } from '../../platform/text';
import { clusterNotes, type ringCases } from './tables';

export const CLUSTERS = { windowDays: 30, networkAccounts: 3, deviceAccounts: 2, sameProductDays: 7, noteMin: 10, noteMax: 300, keepNoteDays: 60 };

export const NORMAL_REASONS = [
  ['office', 'An office or co-working space'],
  ['college', 'A college or school'],
  ['mobile', 'A mobile network'],
  ['household', 'One household or a shared computer'],
  ['other', 'Something else'],
] as const;
type Reason = (typeof NORMAL_REASONS)[number][0];
export type ClusterKind = 'network' | 'device';

/** A review written from a network or device that other accounts used too. */
export interface SharedReview {
  publicId: string;
  listingId: string;
  authorId: string;
  displayName: string;
  rating: number;
  status: string;
  createdAt: Date;
  ipPrefixHash: string | null;
  deviceHash: string | null;
  /** An appeal against its last decision waits: the appeal decides it, not a ring action. */
  appealing?: boolean;
}

type Note = typeof clusterNotes.$inferSelect;
type Ring = typeof ringCases.$inferSelect;

export interface Cluster {
  kind: ClusterKind;
  hash: string;
  ref: string;
  accounts: number;
  reviews: SharedReview[];
  /** Reviews per product, most first. */
  products: { listingId: string; n: number }[];
  held: number;
  live: number;
  /** Two of its accounts reviewed one product within 7 days of each other. */
  sameProduct: boolean;
  last: Date;
  note: Note | null;
  /** Its newest ring case, waiting or decided (O04). */
  ring: Ring | null;
  /** ring: approved and carried out since its last review. */
  state: 'look' | 'shared' | 'ring' | 'normal';
}

const HELD = new Set(['submitted', 'screening', 'needs_info', 'in_review', 'flagged']);
const DAY = 86_400_000;
const ORDER = { look: 0, shared: 1, ring: 2, normal: 3 };

export const clusterRef = (kind: ClusterKind, hash: string) => `${kind === 'network' ? 'N' : 'D'}-${hash.slice(0, 6).toUpperCase()}`;

function sameProductClose(rows: SharedReview[]): boolean {
  const byListing = new Map<string, SharedReview[]>();
  for (const r of rows) byListing.set(r.listingId, [...(byListing.get(r.listingId) ?? []), r]);
  for (const list of byListing.values()) {
    const sorted = [...list].sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
    for (let i = 0; i < sorted.length; i++)
      for (let j = i + 1; j < sorted.length && sorted[j]!.createdAt.getTime() - sorted[i]!.createdAt.getTime() <= CLUSTERS.sameProductDays * DAY; j++)
        if (sorted[j]!.authorId !== sorted[i]!.authorId) return true;
  }
  return false;
}

/** What a cluster's reviews have in common beyond the link itself (O04): the other signal, timing and stars. */
export interface ClusterEvidence {
  /** Most accounts that also share the other signal: a device inside a network cluster, a network inside a device one. 0 below two. */
  alsoShared: number;
  /** From the first review to the last. */
  spanMs: number;
  /** Per product, most reviews first: how many gave 4 or 5 stars, and how many 1 or 2. */
  stars: { listingId: string; n: number; high: number; low: number }[];
}

export function clusterEvidence(c: Cluster): ClusterEvidence {
  const other = new Map<string, Set<string>>();
  for (const r of c.reviews) {
    const k = c.kind === 'network' ? r.deviceHash : r.ipPrefixHash;
    if (k) other.set(k, (other.get(k) ?? new Set<string>()).add(r.authorId));
  }
  const most = Math.max(0, ...[...other.values()].map((s) => s.size));
  const times = c.reviews.map((r) => r.createdAt.getTime());
  return {
    alsoShared: most >= 2 ? most : 0,
    spanMs: times.length ? Math.max(...times) - Math.min(...times) : 0,
    stars: c.products.map((p) => {
      const rs = c.reviews.filter((r) => r.listingId === p.listingId);
      return { listingId: p.listingId, n: rs.length, high: rs.filter((r) => r.rating >= 4).length, low: rs.filter((r) => r.rating <= 2).length };
    }),
  };
}

/** Groups the reviews by network and by device; a review can be in one of each. */
export function findClusters(rows: SharedReview[], notes: Note[], rings: Ring[] = []): Cluster[] {
  const noteOf = new Map(notes.map((n) => [`${n.kind}:${n.hash}`, n]));
  const ringOf = new Map(rings.map((r) => [`${r.kind}:${r.hash}`, r]));
  const groups = new Map<string, { kind: ClusterKind; hash: string; rows: SharedReview[] }>();
  for (const r of rows) {
    for (const [kind, hash] of [['network', r.ipPrefixHash], ['device', r.deviceHash]] as const) {
      if (!hash) continue;
      const key = `${kind}:${hash}`;
      const g = groups.get(key) ?? { kind, hash, rows: [] };
      g.rows.push(r);
      groups.set(key, g);
    }
  }
  const out: Cluster[] = [];
  for (const [key, g] of groups) {
    const accounts = new Set(g.rows.map((r) => r.authorId)).size;
    if (accounts < (g.kind === 'network' ? CLUSTERS.networkAccounts : CLUSTERS.deviceAccounts)) continue;
    const counts = new Map<string, number>();
    for (const r of g.rows) counts.set(r.listingId, (counts.get(r.listingId) ?? 0) + 1);
    const reviews = [...g.rows].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
    const last = reviews[0]!.createdAt;
    const note = noteOf.get(key) ?? null;
    const ring = ringOf.get(key) ?? null;
    const sameProduct = sameProductClose(g.rows);
    // A review after the note or the ring's approval opens the cluster again; the newer of the two closed it.
    const normalAt = note && note.at >= last ? note.at.getTime() : -1;
    const ringAt = ring?.state === 'approved' && ring.decidedAt && ring.decidedAt >= last ? ring.decidedAt.getTime() : -1;
    out.push({
      kind: g.kind,
      hash: g.hash,
      ref: clusterRef(g.kind, g.hash),
      accounts,
      reviews,
      products: [...counts].map(([listingId, n]) => ({ listingId, n })).sort((a, b) => b.n - a.n),
      held: g.rows.filter((r) => HELD.has(r.status)).length,
      live: g.rows.filter((r) => r.status === 'published').length,
      sameProduct,
      last,
      note,
      ring,
      state: ringAt > normalAt ? 'ring' : normalAt >= 0 ? 'normal' : sameProduct ? 'look' : 'shared',
    });
  }
  return out.sort((a, b) => ORDER[a.state] - ORDER[b.state] || b.accounts - a.accounts || b.last.getTime() - a.last.getTime());
}

export async function clusterNoteRows(db: Db): Promise<Note[]> {
  return db.select().from(clusterNotes);
}

export function checkClusterNote(form: { reason?: string; note?: string }): FieldError[] {
  const errors: FieldError[] = [];
  if (!NORMAL_REASONS.some(([k]) => k === form.reason)) errors.push({ field: 'reason', message: 'Choose what this network or device is.' });
  const n = charCount((form.note ?? '').trim());
  if (n < CLUSTERS.noteMin || n > CLUSTERS.noteMax) errors.push({ field: 'note', message: `Write ${CLUSTERS.noteMin} to ${CLUSTERS.noteMax} characters on what you checked. You have ${n}.` });
  return errors;
}

/** The Trust desk found it ordinary. Audited; a later review from it opens it again. */
export async function markClusterNormal(deps: Pick<Deps, 'db' | 'now'>, staffId: string, kind: ClusterKind, hash: string, form: { reason: string; note: string }): Promise<void> {
  const now = deps.now();
  const row = { kind, hash, reason: form.reason as Reason, note: form.note.trim(), staffId, at: now };
  await deps.db.transaction(async (tx) => {
    await tx.insert(clusterNotes).values(row).onConflictDoUpdate({ target: [clusterNotes.kind, clusterNotes.hash], set: { reason: row.reason, note: row.note, staffId, at: now } });
    await audit(tx, { actorKind: 'staff', actorId: staffId, action: 'trust.cluster_normal', target: clusterRef(kind, hash), detail: { reason: row.reason } }, now);
  });
}

/** Hourly: notes go 60 days after they were written. */
export async function sweepClusterNotes(db: Db, now: Date): Promise<number> {
  const gone = await db.delete(clusterNotes).where(lt(clusterNotes.at, new Date(now.getTime() - CLUSTERS.keepNoteDays * DAY))).returning({ k: clusterNotes.kind });
  return gone.length;
}

export const reasonLabel = (r: string): string => NORMAL_REASONS.find(([k]) => k === r)?.[1] ?? r;
