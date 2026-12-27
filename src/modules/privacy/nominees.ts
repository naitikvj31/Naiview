/**
 * Nominees (B07, B08; India's DPDP Act, section 14). A person names someone to use their data rights if they die or
 * can't act for themselves. The nominee asks from /account/privacy/act-as-nominee and sends proof; the desk checks it before acting.
 */
import { and, count, eq, gte, isNotNull, isNull, lt } from 'drizzle-orm';
import { randomId, uuidv7 } from '../../platform/crypto';
import type { Db } from '../../platform/db/client';
import type { Deps } from '../../platform/deps';
import type { Viewer } from '../../platform/http/context';
import { audit, emit, hitLimit } from '../../platform/store';
import { sendEmail } from '../../views/email/send';
import { accountIdOf, emailKeyOf, notify, recipientOf } from '../identity';
import { askLabel, DAY_MS, NOMINEE, type NomineeKind, type ProofType, proofTypeOf } from './domain';
import { nominees, privacyAsks } from './tables';

export interface Nominee {
  id: string;
  name: string;
  email: string;
  namedAt: Date;
}

type Result = { kind: 'ok' } | { kind: 'error'; field: string; message: string };

async function current(db: Db, userId: string) {
  return (await db.select().from(nominees).where(and(eq(nominees.userId, userId), isNull(nominees.endedAt))).limit(1))[0];
}

export async function nomineeOf(deps: Deps, userId: string): Promise<Nominee | null> {
  const n = await current(deps.db, userId);
  if (!n?.name || !n.emailEnc) return null;
  return { id: n.id, name: n.name, email: await deps.keys.decrypt(n.emailEnc), namedAt: n.namedAt };
}

/** Ends the current one: its name and email go now; the dates stay to count changes. */
async function endCurrent(tx: Db, userId: string, now: Date): Promise<string | null> {
  const [ended] = await tx
    .update(nominees)
    .set({ endedAt: now, name: null, emailEnc: null, emailHash: null })
    .where(and(eq(nominees.userId, userId), isNull(nominees.endedAt)))
    .returning({ id: nominees.id });
  return ended?.id ?? null;
}

export async function nameNominee(deps: Deps, viewer: Viewer, v: { name: string; email: string }): Promise<Result> {
  const now = deps.now();
  const hash = await deps.keys.hash('email', v.email);
  if (hash === (await emailKeyOf(deps, viewer.id))) return { kind: 'error', field: 'nomineeEmail', message: 'Name someone else: a nominee acts for you when you can’t.' };
  const since = new Date(now.getTime() - NOMINEE.windowDays * DAY_MS);
  const [recent] = await deps.db.select({ n: count() }).from(nominees).where(and(eq(nominees.userId, viewer.id), gte(nominees.namedAt, since)));
  if (Number(recent?.n ?? 0) >= NOMINEE.perWindow) return { kind: 'error', field: 'nomineeEmail', message: `You can name a nominee ${NOMINEE.perWindow} times in ${NOMINEE.windowDays} days. Try again later.` };
  const emailEnc = await deps.keys.encrypt(v.email);
  await deps.db.transaction(async (tx) => {
    await endCurrent(tx, viewer.id, now);
    const id = uuidv7(now.getTime());
    await tx.insert(nominees).values({ id, userId: viewer.id, name: v.name, emailEnc, emailHash: hash, namedAt: now });
    await audit(tx, { actorId: viewer.id, actorKind: 'user', action: 'nominee.named', target: `user:${viewer.id}` }, now);
    await emit(tx, 'privacy.nominee_named', { id, person: viewer.displayName ?? '' }, now);
  });
  return { kind: 'ok' };
}

export async function removeNominee(deps: Deps, viewer: Viewer): Promise<boolean> {
  const now = deps.now();
  return deps.db.transaction(async (tx) => {
    if (!(await endCurrent(tx, viewer.id, now))) return false;
    await audit(tx, { actorId: viewer.id, actorKind: 'user', action: 'nominee.removed', target: `user:${viewer.id}` }, now);
    return true;
  });
}

/** The B07 link that lets a nominee say no without an account. The signature is the only key. */
async function declinePath(deps: Deps, id: string): Promise<string> {
  return `/privacy/nominee/decline?t=${id}.${await deps.keys.sign('nominee-decline', id)}`;
}

export async function readDecline(deps: Deps, token: string): Promise<{ id: string; current: boolean } | null> {
  const m = /^([0-9a-f-]{36})\.([0-9a-f]{32})$/.exec(token);
  if (!m || !(await deps.keys.verify('nominee-decline', m[1]!, m[2]!))) return null;
  const [row] = await deps.db.select({ endedAt: nominees.endedAt }).from(nominees).where(eq(nominees.id, m[1]!)).limit(1);
  return { id: m[1]!, current: !!row && !row.endedAt };
}

/** The nominee says no. The person who named them is told on NaiView, so they can name someone else. */
export async function declineNominee(deps: Deps, id: string): Promise<void> {
  const now = deps.now();
  await deps.db.transaction(async (tx) => {
    const [row] = await tx.select().from(nominees).where(and(eq(nominees.id, id), isNull(nominees.endedAt))).limit(1);
    if (!row) return;
    await endCurrent(tx, row.userId, now);
    await audit(tx, { actorId: null, actorKind: 'system', action: 'nominee.declined', target: `user:${row.userId}` }, now);
    await notify(tx, row.userId, { key: `nominee-declined:${id}`, kind: 'account', text: `${row.name ?? 'Your nominee'} doesn’t want to be your nominee. You can name someone else.`, href: '/account/privacy#nominee' }, now);
  });
}

/**
 * A nominee asks to act. Whether that account exists, or named them, is never said: someone else sees the same page and
 * gets no email. Only the real nominee gets B08, and the request shows on their own privacy page.
 */
export async function askAsNominee(deps: Deps, viewer: Viewer, v: { email: string; kind: NomineeKind; body: string }): Promise<{ kind: 'sent' } | { kind: 'limit' }> {
  const now = deps.now();
  if (!(await hitLimit(deps.db, `nominee-ask:${viewer.id}`, NOMINEE.asksPerDay, 86_400, now)).ok) return { kind: 'limit' };
  const [subjectId, mine] = await Promise.all([accountIdOf(deps, v.email), emailKeyOf(deps, viewer.id)]);
  const named = subjectId && subjectId !== viewer.id && mine ? await current(deps.db, subjectId) : undefined;
  if (!named || named.emailHash !== mine) return { kind: 'sent' };
  await deps.db.transaction(async (tx) => {
    for (;;) {
      const ref = `PR-${randomId(6).toUpperCase()}`;
      const [row] = await tx
        .insert(privacyAsks)
        .values({ id: uuidv7(now.getTime()), ref, userId: viewer.id, aboutUserId: subjectId, kind: v.kind, body: v.body, createdAt: now, dueAt: new Date(now.getTime() + NOMINEE.replyDays * DAY_MS) })
        .onConflictDoNothing({ target: privacyAsks.ref })
        .returning({ id: privacyAsks.id });
      if (!row) continue;
      await audit(tx, { actorId: viewer.id, actorKind: 'user', action: 'nominee.asked', target: `user:${subjectId}`, detail: { ref, kind: v.kind } }, now);
      await emit(tx, 'privacy.nominee_asked', { id: row.id }, now);
      return;
    }
  });
  return { kind: 'sent' };
}

/** A request this person sent as a nominee, still open, for the proof page. */
export async function nomineeAskOf(db: Db, viewer: Viewer, ref: string) {
  if (!/^PR-[0-9A-Z]{6}$/.test(ref)) return null;
  const [a] = await db.select().from(privacyAsks).where(and(eq(privacyAsks.ref, ref), eq(privacyAsks.userId, viewer.id), isNotNull(privacyAsks.aboutUserId))).limit(1);
  return a ?? null;
}

/** Checks and seals the proof, replacing one sent before. The 30 days to answer start now. */
export async function saveNomineeProof(deps: Deps, viewer: Viewer, ref: string, file: File): Promise<string | null> {
  const now = deps.now();
  const a = await nomineeAskOf(deps.db, viewer, ref);
  if (!a || a.status !== 'open') return 'This request is already answered.';
  if (file.size > NOMINEE.proofMaxBytes) return 'This file is over 5 MB. Add a smaller one.';
  const bytes = new Uint8Array(await file.arrayBuffer());
  const type = proofTypeOf(bytes);
  if (!type) return 'We can open only PDF, JPG and PNG files.';
  if (!(await hitLimit(deps.db, `nominee-proof:${viewer.id}`, 10, 3600, now)).ok) return 'You’ve sent a lot of files. Try again in an hour.';
  const { sealed, keyBox } = await deps.keys.sealFile(bytes);
  const storeKey = `nominee-proof-${a.id}-${randomId(8)}`;
  await deps.files.put(storeKey, sealed);
  await deps.db.transaction(async (tx) => {
    if (a.proofKey) await emit(tx, 'privacy.copy_dropped', { storeKey: a.proofKey }, now);
    await tx
      .update(privacyAsks)
      .set({ proofKey: storeKey, proofBox: keyBox, proofType: type, proofSize: bytes.length, proofAt: now, dueAt: new Date(now.getTime() + NOMINEE.replyDays * DAY_MS) })
      .where(eq(privacyAsks.id, a.id));
    await audit(tx, { actorId: viewer.id, actorKind: 'user', action: 'nominee.proof_sent', target: a.ref }, now);
  });
  return null;
}

/** The proof, for the desk. Each opening is written to the audit log. */
export async function nomineeProof(deps: Deps, staffId: string, ref: string): Promise<{ bytes: Uint8Array<ArrayBuffer>; type: ProofType } | null> {
  const [a] = await deps.db.select().from(privacyAsks).where(eq(privacyAsks.ref, ref)).limit(1);
  if (!a?.proofKey || !a.proofBox || !a.proofType) return null;
  const sealed = await deps.files.get(a.proofKey);
  if (!sealed) return null;
  const bytes = await deps.keys.openFile(sealed, a.proofBox);
  await deps.db.transaction((tx) => audit(tx, { actorId: staffId, actorKind: 'staff', action: 'nominee.proof_opened', target: ref }, deps.now()));
  return { bytes, type: a.proofType as ProofType };
}

/** Their account is gone: their nominee and the asks they sent as one go with it. */
export async function forgetNominees(tx: Db, userId: string): Promise<void> {
  await tx.delete(nominees).where(eq(nominees.userId, userId));
}

export async function sweepNominees(db: Db, now: Date): Promise<number> {
  const old = new Date(now.getTime() - (NOMINEE.windowDays + 1) * DAY_MS);
  return (await db.delete(nominees).where(and(isNotNull(nominees.endedAt), lt(nominees.endedAt, old))).returning({ id: nominees.id })).length;
}

export async function nomineeExport(deps: Deps, userId: string) {
  const n = await nomineeOf(deps, userId);
  return n ? { name: n.name, email: n.email, namedOn: n.namedAt.toISOString() } : null;
}

export const nomineeHandlers: Record<string, (deps: Deps, p: Record<string, unknown>) => Promise<void>> = {
  'privacy.nominee_named': async (deps, p) => {
    const [row] = await deps.db.select().from(nominees).where(and(eq(nominees.id, String(p.id)), isNull(nominees.endedAt))).limit(1);
    if (!row?.name || !row.emailEnc) return;
    const owner = await recipientOf(deps, row.userId);
    const person = String(p.person || '') || owner?.firstName || 'A NaiView member';
    await sendEmail(deps, await deps.keys.decrypt(row.emailEnc), 'B07', { firstName: row.name.split(' ')[0]!, person, declinePath: await declinePath(deps, row.id) });
  },
  'privacy.nominee_asked': async (deps, p) => {
    const [a] = await deps.db.select().from(privacyAsks).where(eq(privacyAsks.id, String(p.id))).limit(1);
    const to = a ? await recipientOf(deps, a.userId) : null;
    const about = a?.aboutUserId ? await recipientOf(deps, a.aboutUserId) : null;
    if (!a || !to) return;
    await sendEmail(deps, to.email, 'B08', { firstName: to.firstName, person: about?.firstName ?? 'this person', ask: askLabel(a.kind), requestId: a.ref, proofPath: `/account/privacy/requests/${a.ref}/proof` });
  },
};
