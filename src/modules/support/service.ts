/** Support cases (H02 to H04): opening one, the conversation both ways, the desk's work, emails and housekeeping. */
import { and, asc, desc, eq, inArray, isNotNull, isNull, lt, lte, or, type SQL, sql } from 'drizzle-orm';
import { randomId, randomToken, uuidv7 } from '../../platform/crypto';
import type { Deps } from '../../platform/deps';
import type { FieldError } from '../../platform/forms';
import { audit, emit, hitLimit } from '../../platform/store';
import { currentZone } from '../../platform/zone';
import { emailDate, emailMoment, sendEmail } from '../../views/email/send';
import { personFor, recipientOf } from '../identity';
import { contactOf, namesOf } from '../staff';
import { businessesOf } from '../vendors';
import { type Business, checkNewCase, describeFile, dueFrom, FILE_MIME, FILES, type FileKind, fileKindOf, NEEDS_PRODUCT, type NewCase, type Status, SUPPORT, TEAM_LABEL } from './domain';
import { caseFiles, cases, messages } from './tables';

type Row = typeof cases.$inferSelect;
const DAY = 86_400_000;
const MIN = 60_000;

export const businessesFor = (deps: Pick<Deps, 'db'>, userId: string): Promise<Business[]> => businessesOf(deps, userId);

export type Opened = { kind: 'opened'; ref: string; dueAt: Date } | { kind: 'invalid'; errors: FieldError[] } | { kind: 'limited' };

type Checked = { bytes: Uint8Array<ArrayBuffer>; kind: FileKind };

/** Reads and checks the files. Returns what is wrong with them, or the files to store. */
async function checkFiles(picked: File[]): Promise<string | Checked[]> {
  if (picked.length > FILES.max) return `Attach up to ${FILES.max} files.`;
  if (picked.some((f) => f.size > FILES.maxBytes)) return 'Each file must be under 10 MB.';
  const out: Checked[] = [];
  for (const f of picked) {
    const bytes = new Uint8Array(await f.arrayBuffer());
    const kind = fileKindOf(bytes);
    if (!kind) return 'We can open only PDF, PNG, JPG and TXT files.';
    if (kind === 'pdf' && new TextDecoder('latin1').decode(bytes).includes('/Encrypt')) return 'A PDF asks for a password, so we can’t open it. Attach a screenshot of it instead.';
    out.push({ bytes, kind });
  }
  return out;
}

export async function openCase(deps: Deps, userId: string, c: NewCase, picked: File[] = []): Promise<Opened> {
  const now = deps.now();
  const businesses = c.as === 'business' ? await businessesOf(deps, userId) : [];
  const errors = checkNewCase(c, businesses);
  const checked = await checkFiles(picked);
  if (typeof checked === 'string') errors.push({ field: 'files', message: checked });
  if (errors.length || typeof checked === 'string') return { kind: 'invalid', errors };
  if (!(await hitLimit(deps.db, `support-open:${userId}`, SUPPORT.perDay, 86_400, now)).ok) return { kind: 'limited' };
  const biz = c.as === 'business' ? (businesses.find((b) => b.vendorId === c.vendorId) ?? null) : null;
  const product = biz && NEEDS_PRODUCT.has(c.topic) ? (biz.products.find((p) => p.id === c.productId)?.name ?? null) : null;
  const dueAt = dueFrom(now, c.urgent !== null);
  const sealed: { kind: FileKind; size: number; storeKey: string; keyBox: string }[] = [];
  try {
    for (const f of checked) {
      const box = await deps.keys.sealFile(f.bytes);
      const storeKey = randomToken(24);
      sealed.push({ kind: f.kind, size: f.bytes.length, storeKey, keyBox: box.keyBox });
      await deps.files.put(storeKey, box.sealed);
    }
    return await deps.db.transaction(async (tx) => {
      for (;;) {
        const id = uuidv7(now.getTime());
        const ref = `C-${randomId(6, '0123456789')}`;
        const [row] = await tx
          .insert(cases)
          .values({
            id, ref, userId, vendorId: biz?.vendorId ?? null, business: biz?.name ?? null, product, topic: c.topic, subject: c.subject, urgent: c.urgent,
            status: 'open', statusAt: now, dueAt, zone: currentZone(), createdAt: now,
          })
          .onConflictDoNothing({ target: cases.ref })
          .returning({ id: cases.id });
        if (!row) continue;
        await tx.insert(messages).values({ id: uuidv7(now.getTime()), caseId: id, author: 'requester', body: c.body, createdAt: now });
        if (sealed.length) await tx.insert(caseFiles).values(sealed.map((f) => ({ id: uuidv7(now.getTime()), caseId: id, ...f, createdAt: now })));
        await audit(tx, { actorKind: 'user', actorId: userId, action: 'support.opened', target: ref, detail: { topic: c.topic, urgent: c.urgent, files: sealed.length } }, now);
        await emit(tx, 'support.opened', { id }, now);
        return { kind: 'opened', ref, dueAt };
      }
    });
  } catch (err) {
    for (const f of sealed) await deps.files.delete(f.storeKey).catch(() => undefined);
    throw err;
  }
}

const isLate = (r: Pick<Row, 'status' | 'dueAt'>, now: Date) => r.status === 'open' && !!r.dueAt && r.dueAt < now;
/** A solved case can be reopened until this moment; after it the case is as good as closed. */
const reopenUntil = (r: Pick<Row, 'status' | 'statusAt'>) => (r.status === 'solved' ? new Date(r.statusAt.getTime() + SUPPORT.reopenDays * DAY) : null);
const firstWord = (name: string) => name.split(/\s+/)[0] ?? name;

export interface CaseLine {
  ref: string;
  subject: string;
  topic: string;
  status: Status;
  late: boolean;
  urgent: string | null;
  business: string | null;
  team: string | null;
  dueAt: Date | null;
  createdAt: Date;
  statusAt: Date;
  manager: boolean;
}

const lineOf = (r: Row, now: Date): CaseLine => ({
  ref: r.ref, subject: r.subject, topic: r.topic, status: r.status, late: isLate(r, now), urgent: r.urgent, business: r.business, team: r.team,
  dueAt: r.dueAt, createdAt: r.createdAt, statusAt: r.statusAt, manager: !!r.managerAt,
});

interface Message {
  author: 'requester' | 'staff' | 'note';
  name: string;
  body: string;
  at: Date;
}

export interface CaseView extends CaseLine {
  product: string | null;
  rating: number | null;
  ratingText: string | null;
  managerWhy: string | null;
  reopenUntil: Date | null;
  messages: Message[];
  /** What the person attached when they wrote in, as "PDF, 210 KB". */
  files: { id: string; label: string }[];
}

async function viewOf(deps: Deps, r: Row, requester: string, notes: boolean): Promise<CaseView> {
  const now = deps.now();
  const rows = (await deps.db.select().from(messages).where(eq(messages.caseId, r.id)).orderBy(asc(messages.createdAt), asc(messages.id))).filter((m) => notes || m.author !== 'note');
  const names = await namesOf(deps, [...new Set(rows.flatMap((m) => (m.staffId ? [m.staffId] : [])))]);
  const files = await deps.db
    .select({ id: caseFiles.id, kind: caseFiles.kind, size: caseFiles.size })
    .from(caseFiles)
    .where(eq(caseFiles.caseId, r.id))
    .orderBy(asc(caseFiles.createdAt), asc(caseFiles.id));
  return {
    ...lineOf(r, now),
    files: files.map((f) => ({ id: f.id, label: describeFile(f) })),
    product: r.product,
    rating: r.rating,
    ratingText: r.ratingText,
    managerWhy: r.managerWhy,
    reopenUntil: reopenUntil(r),
    messages: rows.map((m) => ({
      author: m.author,
      name: m.author === 'requester' ? requester : `${firstWord(names.get(m.staffId ?? '') ?? 'NaiView')}${m.author === 'note' ? ', internal note' : ', NaiView Support'}`,
      body: m.body,
      at: m.createdAt,
    })),
  };
}

export async function myCases(deps: Deps, userId: string): Promise<CaseLine[]> {
  const now = deps.now();
  return (await deps.db.select().from(cases).where(eq(cases.userId, userId)).orderBy(desc(cases.createdAt)).limit(200)).map((r) => lineOf(r, now));
}

const mine = async (deps: Deps, userId: string, ref: string): Promise<Row | undefined> =>
  /^C-\d{6}$/.test(ref) ? (await deps.db.select().from(cases).where(and(eq(cases.ref, ref), eq(cases.userId, userId))).limit(1))[0] : undefined;

export async function myCase(deps: Deps, userId: string, ref: string): Promise<CaseView | null> {
  const r = await mine(deps, userId, ref);
  return r ? viewOf(deps, r, 'You', false) : null;
}

export type Replied = { kind: 'sent'; reopened: boolean } | { kind: 'closed' } | { kind: 'limited' } | { kind: 'gone' };

/**
 * The person writes on their case. A waiting case opens again with a new reply time; a solved one reopens, within 7
 * days; a closed one takes no more replies. On an open case the reply time we already gave stays.
 */
export async function requesterReply(deps: Deps, userId: string, ref: string, body: string): Promise<Replied> {
  const now = deps.now();
  const r = await mine(deps, userId, ref);
  if (!r) return { kind: 'gone' };
  const until = reopenUntil(r);
  if (r.status === 'closed' || (until && until < now)) return { kind: 'closed' };
  if (!(await hitLimit(deps.db, `support-reply:${userId}`, SUPPORT.repliesPerHour, 3600, now)).ok) return { kind: 'limited' };
  const reopened = r.status === 'solved';
  const dueAt = r.status === 'open' && r.dueAt ? r.dueAt : dueFrom(now, !!r.urgent);
  await deps.db.transaction(async (tx) => {
    await tx.insert(messages).values({ id: uuidv7(now.getTime()), caseId: r.id, author: 'requester', body, createdAt: now });
    await tx
      .update(cases)
      .set({ status: 'open', statusAt: r.status === 'open' ? r.statusAt : now, dueAt, remindedAt: null, warnedAt: r.status === 'open' ? r.warnedAt : null, askedRatingAt: null })
      .where(eq(cases.id, r.id));
    await audit(tx, { actorKind: 'user', actorId: userId, action: reopened ? 'support.reopened' : 'support.replied', target: r.ref }, now);
    if (reopened) await emit(tx, 'support.reopened', { id: r.id }, now);
    if (r.agentId) await emit(tx, 'support.requester_replied', { id: r.id, body }, now);
  });
  return { kind: 'sent', reopened };
}

/** Once per case, after it is solved. */
export async function rateCase(deps: Deps, userId: string, ref: string, rating: number, text: string): Promise<boolean> {
  const now = deps.now();
  const r = await mine(deps, userId, ref);
  if (!r || r.rating !== null || (r.status !== 'solved' && r.status !== 'closed')) return false;
  await deps.db.transaction(async (tx) => {
    await tx.update(cases).set({ rating, ratingText: text || null, ratedAt: now }).where(eq(cases.id, r.id));
    await audit(tx, { actorKind: 'user', actorId: userId, action: 'support.rated', target: r.ref, detail: { rating } }, now);
  });
  return true;
}

/** Only once the reply time has passed, and once. */
export async function askManager(deps: Deps, userId: string, ref: string, why: string): Promise<boolean> {
  const now = deps.now();
  const r = await mine(deps, userId, ref);
  if (!r || !isLate(r, now) || r.managerAt) return false;
  await deps.db.transaction(async (tx) => {
    await tx.update(cases).set({ managerAt: now, managerWhy: why }).where(eq(cases.id, r.id));
    await audit(tx, { actorKind: 'user', actorId: userId, action: 'support.manager_asked', target: r.ref }, now);
  });
  return true;
}

// ---- The desk ----------------------------------------------------------------------------------------

export type DeskShow = 'open' | 'urgent' | 'late' | 'manager' | 'mine' | 'waiting' | 'solved' | 'closed';
export const DESK_SHOWS: DeskShow[] = ['open', 'urgent', 'late', 'manager', 'mine', 'waiting', 'solved', 'closed'];

/** `staffId` counts the cases they answered that are still open or waiting. */
export async function deskCounts(deps: Deps, staffId: string | null = null): Promise<Record<DeskShow, number>> {
  const now = deps.now();
  const [row] = await deps.db
    .select({
      open: sql<number>`count(*) filter (where ${cases.status} = 'open')`,
      urgent: sql<number>`count(*) filter (where ${cases.status} = 'open' and ${cases.urgent} is not null)`,
      mine: sql<number>`count(*) filter (where ${cases.status} in ('open','waiting') and ${cases.agentId} = ${staffId})`,
      late: sql<number>`count(*) filter (where ${cases.status} = 'open' and ${cases.dueAt} < ${now})`,
      manager: sql<number>`count(*) filter (where ${cases.status} = 'open' and ${cases.managerAt} is not null)`,
      waiting: sql<number>`count(*) filter (where ${cases.status} = 'waiting')`,
      solved: sql<number>`count(*) filter (where ${cases.status} = 'solved')`,
      closed: sql<number>`count(*) filter (where ${cases.status} = 'closed')`,
    })
    .from(cases);
  return Object.fromEntries(DESK_SHOWS.map((k) => [k, Number(row?.[k] ?? 0)])) as Record<DeskShow, number>;
}

const WHERE: Partial<Record<DeskShow, (now: Date, staffId: string | null) => SQL | undefined>> = {
  urgent: () => and(eq(cases.status, 'open'), isNotNull(cases.urgent)),
  late: (now) => and(eq(cases.status, 'open'), lt(cases.dueAt, now)),
  manager: () => and(eq(cases.status, 'open'), isNotNull(cases.managerAt)),
  mine: (_, staffId) => (staffId ? and(inArray(cases.status, ['open', 'waiting']), eq(cases.agentId, staffId)) : sql`false`),
};

/** Cases still owed a reply: urgent first, then by reply time. The rest newest first. */
/** A queue line, with the name of whoever has the case. */
export type DeskLine = CaseLine & { agent: string | null };

export async function deskList(deps: Deps, show: DeskShow, o: { staffId?: string | null; limit?: number } = {}): Promise<DeskLine[]> {
  const now = deps.now();
  const where = WHERE[show]?.(now, o.staffId ?? null) ?? eq(cases.status, show as Status);
  const limit = o.limit ?? 100;
  const order = ['open', 'urgent', 'late', 'manager', 'mine'].includes(show) ? [sql`${cases.urgent} is null`, asc(cases.dueAt)] : [desc(cases.statusAt)];
  const rows = await deps.db.select().from(cases).where(where).orderBy(...order).limit(limit);
  const names = await namesOf(deps, [...new Set(rows.flatMap((r) => (r.agentId ? [r.agentId] : [])))]);
  return rows.map((r) => ({ ...lineOf(r, now), agent: r.agentId ? (names.get(r.agentId) ?? null) : null }));
}

export interface DeskCase extends CaseView {
  vendorId: string | null;
  requester: { name: string; emailMasked: string; since: Date } | null;
  urgentWhy: string | null;
  agent: string | null;
}

const byRef = async (deps: Pick<Deps, 'db'>, ref: string): Promise<Row | undefined> =>
  /^C-\d{6}$/.test(ref) ? (await deps.db.select().from(cases).where(eq(cases.ref, ref)).limit(1))[0] : undefined;

/** What the desk sees. The address stays masked until someone gives a reason, and that is logged. */
export async function deskCase(deps: Deps, ref: string): Promise<DeskCase | null> {
  const r = await byRef(deps, ref);
  if (!r) return null;
  const person = await personFor(deps, r.userId);
  const name = person?.name ?? 'A deleted account';
  const view = await viewOf(deps, r, name, true);
  const agent = r.agentId ? ((await namesOf(deps, [r.agentId])).get(r.agentId) ?? null) : null;
  return { ...view, vendorId: r.vendorId, requester: person ? { name, emailMasked: person.emailMasked, since: person.createdAt } : null, urgentWhy: r.urgent, agent };
}

export async function revealContact(deps: Deps, staffId: string, ref: string, why: string): Promise<string | null> {
  const r = await byRef(deps, ref);
  const to = r ? await recipientOf(deps, r.userId) : null;
  if (!r || !to) return null;
  await audit(deps.db, { actorKind: 'staff', actorId: staffId, action: 'support.contact_shown', target: r.ref, detail: { why } }, deps.now());
  return to.email;
}

export type After = 'open' | 'waiting' | 'solved';

/** The reply goes to the person by email (J02, J03 or J05) and on their case page. */
/** Security decides an account takeover: support can't mark one solved until it has been passed to them. */
const securityDecides = (r: Row) => r.urgent === 'takeover' && r.team !== 'security';

export async function staffReply(deps: Deps, staffId: string, ref: string, body: string, after: After): Promise<'sent' | 'closed' | 'gone' | 'security'> {
  const now = deps.now();
  const r = await byRef(deps, ref);
  if (!r) return 'gone';
  if (r.status === 'closed') return 'closed';
  if (after === 'solved' && securityDecides(r)) return 'security';
  await deps.db.transaction(async (tx) => {
    const messageId = uuidv7(now.getTime());
    await tx.insert(messages).values({ id: messageId, caseId: r.id, author: 'staff', staffId, body, createdAt: now });
    await tx
      .update(cases)
      .set({
        status: after, statusAt: now, dueAt: after === 'open' ? dueFrom(now, !!r.urgent) : null, agentId: staffId, firstReplyAt: r.firstReplyAt ?? now,
        remindedAt: null, warnedAt: null, askedRatingAt: null,
      })
      .where(eq(cases.id, r.id));
    await audit(tx, { actorKind: 'staff', actorId: staffId, action: 'support.staff_replied', target: r.ref, detail: { after } }, now);
    await emit(tx, 'support.replied', { id: r.id, messageId, after }, now);
  });
  return 'sent';
}

/** A note only staff see: no email, no change to the case or its reply time. */
export async function addNote(deps: Deps, staffId: string, ref: string, body: string): Promise<boolean> {
  const now = deps.now();
  const r = await byRef(deps, ref);
  if (!r || r.status === 'closed') return false;
  await deps.db.transaction(async (tx) => {
    await tx.insert(messages).values({ id: uuidv7(now.getTime()), caseId: r.id, author: 'note', staffId, body, createdAt: now });
    await audit(tx, { actorKind: 'staff', actorId: staffId, action: 'support.noted', target: r.ref }, now);
  });
  return true;
}

/** Passes the case to a specialist team (J08). It stays open, with the reply time it had. */
/** Only open or waiting cases move. A takeover goes to Security and nowhere else. */
export async function escalate(deps: Deps, staffId: string, ref: string, team: string, why: string): Promise<'passed' | 'gone' | 'not_open' | 'security'> {
  const now = deps.now();
  const r = await byRef(deps, ref);
  if (!r || !TEAM_LABEL[team]) return 'gone';
  if (r.status === 'closed' || r.status === 'solved') return 'not_open';
  if (r.urgent === 'takeover' && team !== 'security') return 'security';
  await deps.db.transaction(async (tx) => {
    await tx
      .update(cases)
      .set({ team, status: 'open', statusAt: r.status === 'open' ? r.statusAt : now, dueAt: r.dueAt ?? dueFrom(now, !!r.urgent) })
      .where(eq(cases.id, r.id));
    await audit(tx, { actorKind: 'staff', actorId: staffId, action: 'support.escalated', target: r.ref, detail: { team, why } }, now);
    await emit(tx, 'support.escalated', { id: r.id }, now);
  });
  return 'passed';
}

const isMovable = (r: Row) => r.status === 'open' || r.status === 'waiting';

/**
 * Gives a case to someone on the desk by name (J11). Replying takes a case too. The hour-before warning starts again,
 * so the new person gets it.
 */
export async function assignCase(deps: Deps, by: string, ref: string, to: string): Promise<'assigned' | 'same' | 'gone' | 'not_open'> {
  const now = deps.now();
  const r = await byRef(deps, ref);
  if (!r) return 'gone';
  if (!isMovable(r)) return 'not_open';
  if (r.agentId === to) return 'same';
  await deps.db.transaction(async (tx) => {
    await tx.update(cases).set({ agentId: to, warnedAt: null }).where(eq(cases.id, r.id));
    await audit(tx, { actorKind: 'staff', actorId: by, action: 'support.assigned', target: r.ref, detail: { from: r.agentId, to } }, now);
    if (to !== by) await emit(tx, 'support.assigned', { id: r.id }, now);
  });
  return 'assigned';
}

/** Everything someone has open or waiting goes to a teammate (J14), or back to the queue when `to` is null. */
export async function moveCases(deps: Deps, by: string, from: string, to: string | null): Promise<number> {
  const now = deps.now();
  return deps.db.transaction(async (tx) => {
    const moved = await tx
      .update(cases)
      .set({ agentId: to, warnedAt: null })
      .where(and(eq(cases.agentId, from), inArray(cases.status, ['open', 'waiting'])))
      .returning({ ref: cases.ref });
    if (!moved.length) return 0;
    const refs = moved.map((m) => m.ref);
    await audit(tx, { actorKind: 'staff', actorId: by, action: 'support.cases_moved', target: `staff:${from}`, detail: { to, cases: refs } }, now);
    if (to && to !== by) await emit(tx, 'support.cases_moved', { from, to, refs }, now);
    return moved.length;
  });
}

/** How many cases someone has open or waiting. */
export async function casesHeldBy(deps: Pick<Deps, 'db'>, staffId: string): Promise<number> {
  const [r] = await deps.db
    .select({ n: sql<number>`count(*)` })
    .from(cases)
    .where(and(eq(cases.agentId, staffId), inArray(cases.status, ['open', 'waiting'])));
  return Number(r?.n ?? 0);
}

/** This week's first replies (the median wait) and ratings. */
export async function deskStats(deps: Deps): Promise<{ firstReplyMs: number | null; rating: number | null; rated: number }> {
  const since = new Date(deps.now().getTime() - 7 * DAY);
  const [first] = await deps.db
    .select({ ms: sql<number | null>`percentile_cont(0.5) within group (order by extract(epoch from ${cases.firstReplyAt} - ${cases.createdAt}) * 1000)` })
    .from(cases)
    .where(and(isNotNull(cases.firstReplyAt), sql`${cases.firstReplyAt} >= ${since}`));
  const [rated] = await deps.db
    .select({ avg: sql<number | null>`avg(${cases.rating})`, n: sql<number>`count(*)` })
    .from(cases)
    .where(and(isNotNull(cases.rating), sql`${cases.ratedAt} >= ${since}`));
  return { firstReplyMs: first?.ms == null ? null : Number(first.ms), rating: rated?.avg == null ? null : Number(rated.avg), rated: Number(rated?.n ?? 0) };
}

// ---- Emails ------------------------------------------------------------------------------------------

async function caseById(deps: Deps, id: string): Promise<Row | undefined> {
  return (await deps.db.select().from(cases).where(eq(cases.id, id)).limit(1))[0];
}

/** The desk team works in India time, so emails to them show it. */
const TEAM_ZONE = 'Asia/Kolkata';
/** J14 lists this many cases; the queue has the rest. */
const MOVED_LISTED = 20;

async function agentName(deps: Deps, r: Row): Promise<string> {
  return r.agentId ? firstWord((await namesOf(deps, [r.agentId])).get(r.agentId) ?? 'Support') : 'Support';
}

/** The person's address and greeting, and the case's own facts. Null if the account is gone. */
async function toRequester(deps: Deps, id: string) {
  const r = await caseById(deps, id);
  const to = r ? await recipientOf(deps, r.userId) : null;
  if (!r || !to) return null;
  return { r, to, base: { firstName: to.firstName, caseId: r.ref, about: r.subject, agent: await agentName(deps, r) } };
}

export const caseHandlers: Record<string, (deps: Deps, p: Record<string, unknown>) => Promise<void>> = {
  'support.file_dropped': (deps, p) => deps.files.delete(String(p.storeKey)),
  'support.opened': async (deps, p) => {
    const c = await toRequester(deps, String(p.id));
    if (c?.r.dueAt) await sendEmail(deps, c.to.email, 'J01', { ...c.base, due: emailMoment(c.r.dueAt, c.r.zone) });
  },
  'support.replied': async (deps, p) => {
    const c = await toRequester(deps, String(p.id));
    const [m] = await deps.db.select().from(messages).where(eq(messages.id, String(p.messageId))).limit(1);
    if (!c || !m) return;
    if (p.after === 'waiting') await sendEmail(deps, c.to.email, 'J03', { ...c.base, ask: m.body });
    else if (p.after === 'solved') await sendEmail(deps, c.to.email, 'J05', { ...c.base, reply: m.body, reopenUntil: emailDate(new Date(m.createdAt.getTime() + SUPPORT.reopenDays * DAY), c.r.zone) });
    else await sendEmail(deps, c.to.email, 'J02', { ...c.base, reply: m.body });
  },
  'support.reopened': async (deps, p) => {
    const c = await toRequester(deps, String(p.id));
    if (c?.r.dueAt) await sendEmail(deps, c.to.email, 'J06', { ...c.base, due: emailMoment(c.r.dueAt, c.r.zone) });
  },
  'support.escalated': async (deps, p) => {
    const c = await toRequester(deps, String(p.id));
    if (c?.r.dueAt && c.r.team) await sendEmail(deps, c.to.email, 'J08', { ...c.base, team: TEAM_LABEL[c.r.team] ?? c.r.team, due: emailMoment(c.r.dueAt, c.r.zone) });
  },
  // J12: to whoever last replied, so the answer doesn't wait for someone to open the queue.
  'support.requester_replied': async (deps, p) => {
    const r = await caseById(deps, String(p.id));
    const agent = r?.agentId ? await contactOf(deps, r.agentId) : null;
    const person = r ? await personFor(deps, r.userId) : null;
    if (!r || !agent || !r.dueAt) return;
    await sendEmail(deps, agent.email, 'J12', { firstName: firstWord(agent.name), caseId: r.ref, from: person?.name ?? 'The customer', about: r.subject, reply: String(p.body), due: emailMoment(r.dueAt, TEAM_ZONE) });
  },
  'support.assigned': async (deps, p) => {
    const r = await caseById(deps, String(p.id));
    const agent = r?.agentId ? await contactOf(deps, r.agentId) : null;
    if (!r || !agent || !isMovable(r)) return;
    const person = await personFor(deps, r.userId);
    await sendEmail(deps, agent.email, 'J11', {
      firstName: firstWord(agent.name), caseId: r.ref, from: person?.name ?? 'The customer', about: r.subject, priority: r.urgent ? 'Urgent' : 'Normal',
      due: r.dueAt ? emailMoment(r.dueAt, TEAM_ZONE) : 'Once they answer',
    });
  },
  'support.cases_moved': async (deps, p) => {
    const to = await contactOf(deps, String(p.to));
    const refs = Array.isArray(p.refs) ? p.refs.map(String) : [];
    if (!to || !refs.length) return;
    const from = (await namesOf(deps, [String(p.from)])).get(String(p.from)) ?? 'A teammate';
    const rows = await deps.db.select({ ref: cases.ref, subject: cases.subject }).from(cases).where(inArray(cases.ref, refs)).orderBy(asc(cases.ref)).limit(MOVED_LISTED);
    const more = refs.length - rows.length;
    const list = rows.map((x) => `${x.ref} · ${x.subject}`);
    await sendEmail(deps, to.email, 'J14', { firstName: firstWord(to.name), from, count: refs.length, cases: more > 0 ? [...list, `And ${more} more in your queue`] : list });
  },
};

// ---- Housekeeping ------------------------------------------------------------------------------------

/**
 * Hourly. Waiting on the person: J04 after 3 days, closed after 10. Solved: J07 a day later, closed after 7. Open with
 * an agent: J13 an hour before the reply is due. Closed cases go after 2 years.
 */
export async function sweepCases(deps: Deps): Promise<{ supportReminders: number; supportClosed: number; supportWarned: number; supportDeleted: number; supportFilesDeleted: number }> {
  const now = deps.now();
  const t = now.getTime();
  let reminders = 0;
  let warned = 0;

  const toRemind = await deps.db
    .select()
    .from(cases)
    .where(and(eq(cases.status, 'waiting'), isNull(cases.remindedAt), lte(cases.statusAt, new Date(t - SUPPORT.remindDays * DAY))))
    .limit(200);
  for (const r of toRemind) {
    const to = await recipientOf(deps, r.userId);
    await deps.db.update(cases).set({ remindedAt: now }).where(eq(cases.id, r.id));
    if (to) {
      const closes = new Date(r.statusAt.getTime() + SUPPORT.closeWaitingDays * DAY);
      await sendEmail(deps, to.email, 'J04', { firstName: to.firstName, caseId: r.ref, about: r.subject, agent: await agentName(deps, r), closes: emailDate(closes, r.zone) });
      reminders++;
    }
  }

  const toRate = await deps.db
    .select()
    .from(cases)
    .where(and(eq(cases.status, 'solved'), isNull(cases.rating), isNull(cases.askedRatingAt), lte(cases.statusAt, new Date(t - SUPPORT.rateAfterHours * 3_600_000))))
    .limit(200);
  for (const r of toRate) {
    const to = await recipientOf(deps, r.userId);
    await deps.db.update(cases).set({ askedRatingAt: now }).where(eq(cases.id, r.id));
    if (to) await sendEmail(deps, to.email, 'J07', { firstName: to.firstName, caseId: r.ref, about: r.subject, agent: await agentName(deps, r) });
  }

  const toWarn = await deps.db
    .select()
    .from(cases)
    .where(and(eq(cases.status, 'open'), isNotNull(cases.agentId), isNull(cases.warnedAt), lte(cases.dueAt, new Date(t + SUPPORT.warnMinutes * MIN)), sql`${cases.dueAt} > ${now}`))
    .limit(200);
  for (const r of toWarn) {
    const agent = await contactOf(deps, r.agentId!);
    await deps.db.update(cases).set({ warnedAt: now }).where(eq(cases.id, r.id));
    if (!agent || !r.dueAt) continue;
    const person = await personFor(deps, r.userId);
    await sendEmail(deps, agent.email, 'J13', {
      firstName: firstWord(agent.name), caseId: r.ref, from: person?.name ?? 'The customer', about: r.subject, agent: agent.name,
      waiting: `Since ${emailMoment(r.statusAt, TEAM_ZONE)}`, due: emailMoment(r.dueAt, TEAM_ZONE),
    });
    warned++;
  }

  const closed = await deps.db
    .update(cases)
    .set({ status: 'closed', statusAt: now })
    .where(
      sql`(${cases.status} = 'waiting' and ${cases.statusAt} <= ${new Date(t - SUPPORT.closeWaitingDays * DAY)}) or (${cases.status} = 'solved' and ${cases.statusAt} <= ${new Date(t - SUPPORT.reopenDays * DAY)})`,
    )
    .returning({ id: cases.id });
  const filesGone = await deps.db.transaction((tx) =>
    dropFiles(tx, or(lt(caseFiles.createdAt, new Date(t - FILES.keepDays * DAY)), inArray(caseFiles.caseId, tx.select({ id: cases.id }).from(cases).where(eq(cases.status, 'closed')))), now),
  );
  const gone = await deps.db
    .delete(cases)
    .where(and(eq(cases.status, 'closed'), lt(cases.statusAt, new Date(t - SUPPORT.keepClosedDays * DAY))))
    .returning({ id: cases.id });
  return { supportReminders: reminders, supportClosed: closed.length, supportWarned: warned, supportDeleted: gone.length, supportFilesDeleted: filesGone };
}

// ---- Files -------------------------------------------------------------------------------------------

export interface OpenedFile {
  bytes: Uint8Array<ArrayBuffer>;
  contentType: string;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

async function readFile(deps: Deps, caseId: string, fileId: string): Promise<OpenedFile | null> {
  if (!UUID.test(fileId)) return null;
  const f = (await deps.db.select().from(caseFiles).where(and(eq(caseFiles.id, fileId), eq(caseFiles.caseId, caseId))).limit(1))[0];
  const sealed = f ? await deps.files.get(f.storeKey) : null;
  return f && sealed ? { bytes: await deps.keys.openFile(sealed, f.keyBox), contentType: FILE_MIME[f.kind] } : null;
}

/** The person opens a file they sent. */
export async function myFile(deps: Deps, userId: string, ref: string, fileId: string): Promise<OpenedFile | null> {
  const r = await mine(deps, userId, ref);
  return r ? readFile(deps, r.id, fileId) : null;
}

/** Support opens a file the person sent. Every opening goes in the audit log. */
export async function deskFile(deps: Deps, staffId: string, ref: string, fileId: string): Promise<OpenedFile | null> {
  const r = await byRef(deps, ref);
  const file = r ? await readFile(deps, r.id, fileId) : null;
  if (r && file) await deps.db.transaction((tx) => audit(tx, { actorKind: 'staff', actorId: staffId, action: 'support.file_opened', target: r.ref }, deps.now()));
  return file;
}

/** Deletes the rows, and with them the keys; the stored files follow through `support.file_dropped`. */
async function dropFiles(tx: Deps['db'], where: SQL | undefined, now: Date): Promise<number> {
  const gone = await tx.delete(caseFiles).where(where).returning({ storeKey: caseFiles.storeKey });
  for (const { storeKey } of gone) await emit(tx, 'support.file_dropped', { storeKey }, now);
  return gone.length;
}

// ---- Privacy -----------------------------------------------------------------------------------------

/** For the data download: every case and what was written on it. */
export async function casesForExport(deps: Deps, userId: string) {
  const rows = await deps.db.select().from(cases).where(eq(cases.userId, userId)).orderBy(asc(cases.createdAt));
  if (!rows.length) return [];
  const all = await deps.db.select().from(messages).where(inArray(messages.caseId, rows.map((r) => r.id))).orderBy(asc(messages.createdAt));
  const sent = await deps.db
    .select({ caseId: caseFiles.caseId, kind: caseFiles.kind, size: caseFiles.size })
    .from(caseFiles)
    .where(inArray(caseFiles.caseId, rows.map((r) => r.id)));
  return rows.map((r) => ({
    case: r.ref,
    about: r.subject,
    status: r.status,
    opened: r.createdAt.toISOString(),
    rating: r.rating,
    messages: all
      .filter((m) => m.caseId === r.id)
      .map((m) => ({ from: m.author === 'requester' ? 'You' : m.author === 'note' ? 'NaiView Support, internal note' : 'NaiView Support', text: m.body, at: m.createdAt.toISOString() })),
    files: sent.filter((f) => f.caseId === r.id).map((f) => describeFile(f)),
  }));
}

/** When the account is erased. Messages go with their cases; files go first, so their stored copies are deleted too. */
export async function forgetRequester(tx: Deps['db'], userId: string, now: Date): Promise<number> {
  await dropFiles(tx, inArray(caseFiles.caseId, tx.select({ id: cases.id }).from(cases).where(eq(cases.userId, userId))), now);
  return (await tx.delete(cases).where(eq(cases.userId, userId)).returning({ id: cases.id })).length;
}
