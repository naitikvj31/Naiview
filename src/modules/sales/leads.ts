/** The pipeline (N01) and one lead (N02): who works which business, its next step, its notes and what its public pages say. */
import { and, asc, count, desc, eq, gte, ilike, inArray, isNotNull, lt, ne, notInArray, or, type SQL, sql, sum } from 'drizzle-orm';
import { randomId, uuidv7 } from '../../platform/crypto';
import type { Db } from '../../platform/db/client';
import type { Deps } from '../../platform/deps';
import { audit, auditTrail, type AuditRow } from '../../platform/store';
import { dayStart, localDay, TEAM_ZONE } from '../../platform/zone';
import { isPublicListing, listedAt } from '../catalog';
import { statsFor, toRanked } from '../discovery';
import { activeWith, SALES_ROLES } from '../staff';
import { addContactIn, holdContacts, leadTarget } from './contacts';
import { DAY_MS, isClosed, isManager, KEEP, type LostReason, mayWork, type NewContact, type NewLead, type PublicFacts, SALES, type Seller, type ImportRow, type Stage } from './domain';
import { salesLeads as leads, salesNotes as notes, salesProposals as proposals, salesTargets as targets } from './tables';

export type LeadRow = typeof leads.$inferSelect;

const staff = (id: string) => ({ actorId: id, actorKind: 'staff' as const });
const newRef = (prefix: string) => `${prefix}-${randomId(6).toUpperCase()}`;
const CLOSED: Stage[] = ['won', 'lost'];

/** Who a lead can go to. */
export const sellers = (deps: Pick<Deps, 'db'>) => activeWith(deps, SALES_ROLES);

async function insertLead(tx: Db, by: string, v: NewLead, now: Date): Promise<LeadRow | null> {
  const [row] = await tx
    .insert(leads)
    .values({ id: uuidv7(now.getTime()), ref: newRef('SL'), ...v, stage: 'new', ownerId: by, createdBy: by, createdAt: now, lastActivityAt: now })
    .onConflictDoNothing()
    .returning();
  if (row) await audit(tx, { ...staff(by), action: 'sales.lead_added', target: leadTarget(row.ref), detail: { valueCents: v.valueCents } }, now);
  return row ?? null;
}

/** Null when someone already works this business. */
export const addLead = (deps: Deps, me: Seller, v: NewLead): Promise<LeadRow | null> =>
  deps.db.transaction(async (tx) => {
    await holdContacts(tx);
    return insertLead(tx, me.id, v, deps.now());
  });

export const openLeadAt = async (db: Db, domain: string): Promise<LeadRow | null> =>
  (await db.select().from(leads).where(and(eq(leads.domain, domain), notInArray(leads.stage, CLOSED))).limit(1))[0] ?? null;

export type ImportSkip = 'stopped' | 'open';

/** One row each: a new lead with its first contact. A row on the do-not-contact list adds nothing at all. */
export async function importLeads(deps: Deps, me: Seller, rows: ImportRow[]): Promise<{ added: number; skipped: { row: number; why: ImportSkip }[] }> {
  const now = deps.now();
  return deps.db.transaction(async (tx) => {
    await holdContacts(tx);
    const skipped: { row: number; why: ImportSkip }[] = [];
    let added = 0;
    for (const r of rows) {
      const [open] = await tx.select({ id: leads.id }).from(leads).where(and(eq(leads.domain, r.lead.domain), notInArray(leads.stage, CLOSED))).limit(1);
      if (open) {
        skipped.push({ row: r.row, why: 'open' });
        continue;
      }
      // The savepoint takes the lead away again when its contact is refused.
      const done = await tx
        .transaction(async (sp) => {
          const lead = await insertLead(sp, me.id, r.lead, now);
          if (!lead) return 'open' as const;
          if ((await addContactIn(deps, sp, me.id, lead.id, r.contact, now)) !== 'ok') throw new Stopped();
          await audit(sp, { ...staff(me.id), action: 'sales.contact_added', target: leadTarget(lead.ref), detail: { source: r.contact.source, reason: r.contact.reason, imported: true } }, now);
          return 'added' as const;
        })
        .catch((err: unknown) => {
          if (err instanceof Stopped) return 'stopped' as const;
          throw err;
        });
      if (done === 'added') added++;
      else skipped.push({ row: r.row, why: done });
    }
    return { added, skipped };
  });
}
class Stopped extends Error {}

export const leadByRef = async (db: Db, ref: string): Promise<LeadRow | null> => (await db.select().from(leads).where(eq(leads.ref, ref)).limit(1))[0] ?? null;

/** Locks the lead when this person may work it. Every change to it goes through here. */
export async function holdLead(tx: Db, me: Seller, ref: string): Promise<LeadRow | null> {
  const [row] = await tx.select().from(leads).where(eq(leads.ref, ref)).limit(1).for('update');
  return row && mayWork(me, row) ? row : null;
}

const changeLead = async <T>(deps: Deps, me: Seller, ref: string, run: (tx: Db, lead: LeadRow, now: Date) => Promise<T>): Promise<T | 'gone'> =>
  deps.db.transaction(async (tx) => {
    const lead = await holdLead(tx, me, ref);
    return lead ? run(tx, lead, deps.now()) : 'gone';
  });

export const addContact = (deps: Deps, me: Seller, ref: string, v: NewContact) =>
  deps.db.transaction(async (tx) => {
    const now = deps.now();
    await holdContacts(tx);
    const lead = await holdLead(tx, me, ref);
    if (!lead) return 'gone' as const;
    const done = await addContactIn(deps, tx, me.id, lead.id, v, now);
    if (done !== 'ok') return done;
    await tx.update(leads).set({ lastActivityAt: now }).where(eq(leads.id, lead.id));
    await audit(tx, { ...staff(me.id), action: 'sales.contact_added', target: leadTarget(ref), detail: { source: v.source, reason: v.reason, email: v.emailConsent, phone: v.phoneConsent } }, now);
    return done;
  });

export const savePlan = (deps: Deps, me: Seller, ref: string, v: { valueCents: number; next: string | null; nextOn: string | null }) =>
  changeLead(deps, me, ref, async (tx, lead, now) => {
    await tx.update(leads).set({ ...v, lastActivityAt: now }).where(eq(leads.id, lead.id));
    await audit(tx, { ...staff(me.id), action: 'sales.lead_planned', target: leadTarget(ref), detail: { from: lead.valueCents, to: v.valueCents, nextOn: v.nextOn } }, now);
    return 'ok' as const;
  });

export const addNote = (deps: Deps, me: Seller, ref: string, body: string) =>
  changeLead(deps, me, ref, async (tx, lead, now) => {
    await tx.insert(notes).values({ id: uuidv7(now.getTime()), leadId: lead.id, authorId: me.id, bodyEnc: await deps.keys.encrypt(body), createdAt: now });
    await tx.update(leads).set({ lastActivityAt: now }).where(eq(leads.id, lead.id));
    await audit(tx, { ...staff(me.id), action: 'sales.note_added', target: leadTarget(ref) }, now);
    return 'ok' as const;
  });

export const moveStage = (deps: Deps, me: Seller, ref: string, stage: Stage, lostReason: LostReason | null) =>
  deps.db.transaction(async (tx) => {
    const now = deps.now();
    // Held like adding a lead, so reopening one can't cross with a new lead for the same business.
    await holdContacts(tx);
    const lead = await holdLead(tx, me, ref);
    if (!lead) return 'gone' as const;
    if (lead.stage === stage && lead.lostReason === lostReason) return 'ok' as const;
    if (stage === 'proposal_sent') {
      const [sent] = await tx.select({ id: proposals.id }).from(proposals).where(and(eq(proposals.leadId, lead.id), isNotNull(proposals.sentAt))).limit(1);
      if (!sent) return 'unsent' as const;
    }
    if (isClosed(lead.stage) && !isClosed(stage)) {
      const [other] = await tx.select({ id: leads.id }).from(leads).where(and(eq(leads.domain, lead.domain), ne(leads.id, lead.id), notInArray(leads.stage, CLOSED))).limit(1);
      if (other) return 'other' as const;
    }
    const closed = isClosed(stage);
    await tx
      .update(leads)
      .set({ stage, lostReason, closedAt: closed ? (lead.stage === stage ? lead.closedAt : now) : null, lastActivityAt: now, ...(stage === 'lost' ? { next: null, nextOn: null } : {}) })
      .where(eq(leads.id, lead.id));
    // A lost business must not find an offer it can still accept.
    if (stage === 'lost') await tx.update(proposals).set({ status: 'withdrawn' }).where(and(eq(proposals.leadId, lead.id), inArray(proposals.status, ['waiting', 'ready', 'sent'])));
    await audit(tx, { ...staff(me.id), action: 'sales.stage_changed', target: leadTarget(ref), detail: { from: lead.stage, to: stage, ...(lostReason ? { why: lostReason } : {}) } }, now);
    return 'ok' as const;
  });

/** A manager hands a lead to someone else on the sales team. */
export async function giveLead(deps: Deps, me: Seller, ref: string, to: string): Promise<'ok' | 'gone' | 'bad'> {
  if (!isManager(me)) return 'gone';
  if (!(await sellers(deps)).some((p) => p.id === to)) return 'bad';
  return changeLead(deps, me, ref, async (tx, lead, now) => {
    if (lead.ownerId === to) return 'ok' as const;
    await tx.update(leads).set({ ownerId: to }).where(eq(leads.id, lead.id));
    await audit(tx, { ...staff(me.id), action: 'sales.lead_given', target: leadTarget(ref), detail: { from: lead.ownerId, to } }, now);
    return 'ok' as const;
  });
}

// ---- The pipeline ----------------------------------------------------------------------------------------

export interface PipelineFilter {
  stage: Stage | 'open' | 'all';
  owner: string;
  next: 'late' | 'none' | '';
  q: string;
  page: number;
}

const like = (q: string) => `%${q.replace(/[\\%_]/g, (m) => `\\${m}`)}%`;

export async function pipeline(db: Db, f: PipelineFilter, today: string): Promise<{ rows: LeadRow[]; more: boolean; counts: Record<Stage, number> }> {
  const base: (SQL | undefined)[] = [
    f.owner ? eq(leads.ownerId, f.owner) : undefined,
    f.next === 'late' ? and(lt(leads.nextOn, today), notInArray(leads.stage, CLOSED)) : f.next === 'none' ? and(sql`${leads.nextOn} is null`, notInArray(leads.stage, CLOSED)) : undefined,
    f.q ? or(ilike(leads.company, like(f.q)), ilike(leads.domain, like(f.q))) : undefined,
  ];
  const stage = f.stage === 'all' ? undefined : f.stage === 'open' ? notInArray(leads.stage, CLOSED) : eq(leads.stage, f.stage);
  const [rows, per] = await Promise.all([
    db
      .select()
      .from(leads)
      .where(and(...base, stage))
      .orderBy(sql`${leads.nextOn} asc nulls last`, desc(leads.lastActivityAt), asc(leads.id))
      .limit(SALES.page + 1)
      .offset(f.page * SALES.page),
    db.select({ stage: leads.stage, n: count() }).from(leads).where(and(...base)).groupBy(leads.stage),
  ]);
  const counts: Record<Stage, number> = { new: 0, contacted: 0, demo_booked: 0, proposal_sent: 0, won: 0, lost: 0 };
  for (const p of per) counts[p.stage] = Number(p.n);
  return { rows: rows.slice(0, SALES.page), more: rows.length > SALES.page, counts };
}

/** The month where the team works, like 2026-12, and when it begins. */
function salesMonth(now: Date): { id: string; from: Date } {
  const id = localDay(now, TEAM_ZONE).slice(0, 7);
  return { id, from: new Date(dayStart(TEAM_ZONE, `${id}-01`)) };
}

export interface MonthPulse {
  month: string;
  /** Today included. */
  daysLeft: number;
  targetCents: number | null;
  /** New revenue a month from leads won this month. */
  wonCents: number;
  demos: number;
  /** Leads closed in the last 90 days, for the win rate and the average deal. */
  won90: number;
  lost90: number;
  won90Cents: number;
}

const RATE_DAYS = 90;

export async function monthPulse(db: Db, now: Date): Promise<MonthPulse> {
  const { id, from } = salesMonth(now);
  const today = localDay(now, TEAM_ZONE);
  const [y, m, d] = today.split('-').map(Number) as [number, number, number];
  const [[target], [won], [demos], closed] = await Promise.all([
    db.select().from(targets).where(eq(targets.month, id)).limit(1),
    db.select({ cents: sum(leads.valueCents) }).from(leads).where(and(eq(leads.stage, 'won'), gte(leads.closedAt, from))),
    db.select({ n: count() }).from(leads).where(eq(leads.stage, 'demo_booked')),
    db
      .select({ stage: leads.stage, n: count(), cents: sum(leads.valueCents) })
      .from(leads)
      .where(gte(leads.closedAt, new Date(now.getTime() - RATE_DAYS * DAY_MS)))
      .groupBy(leads.stage),
  ]);
  const of = (s: Stage) => closed.find((r) => r.stage === s);
  return {
    month: id,
    daysLeft: new Date(Date.UTC(y, m, 0)).getUTCDate() - d + 1,
    targetCents: target?.cents ?? null,
    wonCents: Number(won?.cents ?? 0),
    demos: Number(demos?.n ?? 0),
    won90: Number(of('won')?.n ?? 0),
    lost90: Number(of('lost')?.n ?? 0),
    won90Cents: Number(of('won')?.cents ?? 0),
  };
}

/** A manager sets this month's target. */
export async function setTarget(deps: Deps, me: Seller, cents: number): Promise<boolean> {
  if (!isManager(me)) return false;
  const now = deps.now();
  const month = salesMonth(now).id;
  await deps.db.transaction(async (tx) => {
    const [was] = await tx.select().from(targets).where(eq(targets.month, month)).limit(1).for('update');
    const row = { cents, setBy: me.id, setAt: now };
    await tx.insert(targets).values({ month, ...row }).onConflictDoUpdate({ target: targets.month, set: row });
    await audit(tx, { ...staff(me.id), action: 'sales.target_set', target: `sales_target:${month}`, detail: { from: was?.cents ?? null, to: cents } }, now);
  });
  return true;
}

// ---- One lead --------------------------------------------------------------------------------------------

const ACTIVITY = [
  'sales.lead_added', 'sales.lead_planned', 'sales.lead_given', 'sales.stage_changed', 'sales.note_added', 'sales.contact_added', 'sales.contact_deleted', 'sales.contact_stopped', 'sales.consent_changed',
  'sales.proposal_asked', 'sales.proposal_approved', 'sales.proposal_refused', 'sales.proposal_withdrawn', 'sales.proposal_sent', 'sales.proposal_accepted', 'sales.proposal_declined',
];
/** What happened on a lead, from the audit log, so there is one record of it. Oldest first. */
export const activityOf = (db: Db, ref: string): Promise<AuditRow[]> => auditTrail(db, leadTarget(ref), ACTIVITY, 40);

export interface NoteView {
  id: string;
  authorId: string;
  body: string;
  at: Date;
}

export async function notesOf(deps: Pick<Deps, 'db' | 'keys'>, leadId: string): Promise<NoteView[]> {
  const rows = await deps.db.select().from(notes).where(eq(notes.leadId, leadId)).orderBy(desc(notes.createdAt)).limit(200);
  return Promise.all(rows.map(async (n) => ({ id: n.id, authorId: n.authorId, body: await deps.keys.decrypt(n.bodyEnc), at: n.createdAt })));
}

export interface DealNote extends NoteView {
  company: string;
  ref: string;
}

/** Every deal note, newest first, for the trust lead. */
export async function allNotes(deps: Pick<Deps, 'db' | 'keys'>, page: number): Promise<{ notes: DealNote[]; more: boolean }> {
  const rows = await deps.db
    .select({ n: notes, company: leads.company, ref: leads.ref })
    .from(notes)
    .innerJoin(leads, eq(leads.id, notes.leadId))
    .orderBy(desc(notes.createdAt), desc(notes.id))
    .limit(SALES.page + 1)
    .offset(page * SALES.page);
  const out = await Promise.all(rows.slice(0, SALES.page).map(async ({ n, company, ref }) => ({ id: n.id, authorId: n.authorId, body: await deps.keys.decrypt(n.bodyEnc), at: n.createdAt, company, ref })));
  return { notes: out, more: rows.length > SALES.page };
}

/** “Why now”: only what anyone can see on the business's product pages. Read by website, so the pages hold nothing about sales. */
export async function publicFacts(db: Db, domain: string): Promise<PublicFacts[]> {
  const pages = (await listedAt(db, domain)).filter(isPublicListing);
  const stats = await statsFor(db, pages.map((l) => l.id));
  return pages.map((l) => {
    const r = toRanked(l, stats.get(l.id));
    return {
      name: l.name,
      slug: l.slug,
      claimed: l.state === 'claimed',
      reviews: r.count,
      average: r.avg,
      missing: [...(l.pricing?.plans.length ? [] : ['prices']), ...(l.logo ? [] : ['a logo']), ...(l.description ? [] : ['a description']), ...(l.attributes.features?.length ? [] : ['features'])],
    };
  });
}

/** Leads nobody touched for two years go, with their notes, contacts and proposals. */
export async function sweepLeads(db: Db, now: Date): Promise<number> {
  return db.transaction(async (tx) => {
    await holdContacts(tx);
    return (await tx.delete(leads).where(lt(leads.lastActivityAt, new Date(now.getTime() - KEEP.leadDays * DAY_MS))).returning({ id: leads.id })).length;
  });
}
