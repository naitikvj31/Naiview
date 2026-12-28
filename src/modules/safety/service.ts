/** Scam checks and reports, and complaints to the Grievance Officer. */
import { and, asc, count, desc, eq, gt, isNull, lt, lte } from 'drizzle-orm';
import { randomId, uuidv7 } from '../../platform/crypto';
import type { Deps } from '../../platform/deps';
import { audit, emit, hitLimit } from '../../platform/store';
import { emailDate, emailMoment, sendEmail } from '../../views/email/send';
import { activeStaffByEmail, activeWith, contactOf } from '../staff';
import { answerBy, DOMAIN, GRIEVANCE, GRIEVANCE_DESK, type Grievance, readPasted, reportNumber, SCAM, topicLabel, type Verdict, verdictOf } from './domain';
import { INCIDENT } from './incident-domain';
import { LEGAL } from './legal-domain';
import { legalNoticeHandlers, sweepLegalNotices } from './legal-notices';
import { securityReportHandlers, sweepSecurityReports } from './security-reports';
import { grievances, legalRequests, scamReports, securityIncidents } from './tables';

const DAY = 86_400_000;
/** The team works in India time, so its deadlines show in it. */
const TEAM_ZONE = 'Asia/Kolkata';
const firstWord = (name: string) => name.split(/\s+/)[0] || name;
const ipKey = (deps: Deps, ip: string) => deps.keys.hash('ip', ip);

/** Null when this connection checked too often. */
export async function check(deps: Deps, ip: string, pasted: string): Promise<Verdict | null> {
  if (!(await hitLimit(deps.db, `scam-check:${await ipKey(deps, ip)}`, SCAM.checksPerHour, 3600, deps.now())).ok) return null;
  const v = verdictOf(readPasted(pasted), DOMAIN);
  if (v.kind !== 'ask-staff') return v;
  // Says only that the address is real: a name and role would let anyone map the team from guessed addresses.
  return (await activeStaffByEmail(deps, v.email)) ? { kind: 'staff' } : { kind: 'ours-unknown', address: v.email };
}

/**
 * The report’s number, or null when this connection sent too many. A reporter who left an email gets J09; anyone can
 * type any address, so one address gets at most 3 a day and the form can't be used to flood an inbox.
 */
export async function report(deps: Deps, ip: string, r: { text: string; email: string | null; asked: string[] }): Promise<number | null> {
  const now = deps.now();
  if (!(await hitLimit(deps.db, `scam-report:${await ipKey(deps, ip)}`, SCAM.reportsPerHour, 3600, now)).ok) return null;
  const ack = !!r.email && (await hitLimit(deps.db, `scam-ack:${await deps.keys.hash('email', r.email)}`, SCAM.acksPerAddressPerDay, 86_400, now)).ok;
  const emailEnc = r.email ? await deps.keys.encrypt(r.email) : null;
  return deps.db.transaction(async (tx) => {
    const [row] = await tx.insert(scamReports).values({ id: uuidv7(), body: r.text, asked: r.asked, emailEnc, createdAt: now }).returning({ id: scamReports.id, number: scamReports.number });
    if (ack) await emit(tx, 'safety.scam_reported', { id: row!.id }, now);
    return row!.number;
  });
}

export interface ScamReportView {
  id: string;
  number: number;
  body: string;
  asked: string[];
  email: string | null;
  status: 'open' | 'done';
  createdAt: Date;
}

/** For the desk menu and filters. */
export async function scamReportCounts(deps: Deps): Promise<{ open: number; done: number }> {
  const rows = await deps.db.select({ status: scamReports.status, n: count() }).from(scamReports).groupBy(scamReports.status);
  const n = (s: 'open' | 'done') => Number(rows.find((r) => r.status === s)?.n ?? 0);
  return { open: n('open'), done: n('done') };
}

/** For the desk, newest first. */
export async function scamReportList(deps: Deps, show: 'open' | 'done', limit = 100): Promise<ScamReportView[]> {
  const rows = await deps.db.select().from(scamReports).where(eq(scamReports.status, show)).orderBy(desc(scamReports.createdAt)).limit(limit);
  return Promise.all(rows.map(async (r) => ({ id: r.id, number: r.number, body: r.body, asked: r.asked, email: r.emailEnc ? await deps.keys.decrypt(r.emailEnc) : null, status: r.status, createdAt: r.createdAt })));
}

export async function closeScamReport(deps: Deps, staffId: string, id: string): Promise<boolean> {
  const now = deps.now();
  return deps.db.transaction(async (tx) => {
    const rows = await tx.update(scamReports).set({ status: 'done', doneBy: staffId, doneAt: now }).where(and(eq(scamReports.id, id), eq(scamReports.status, 'open'))).returning({ number: scamReports.number });
    if (!rows.length) return false;
    await audit(tx, { actorKind: 'staff', actorId: staffId, action: 'safety.scam_report_done', target: `SC-${rows[0]!.number}` }, now);
    return true;
  });
}

// ---- Grievance Officer -------------------------------------------------------------------------------

export type Filed = { kind: 'filed'; caseId: string; dueAt: Date } | { kind: 'limited' };

/**
 * Anyone may complain, signed in or not, so the form can send B11 to any address: one network may send 3 an hour,
 * and one address gets at most 3 a day, so it can't be used to flood someone's inbox.
 */
export async function fileGrievance(deps: Deps, ip: string, g: Grievance): Promise<Filed> {
  const now = deps.now();
  if (!(await hitLimit(deps.db, `grievance:${await ipKey(deps, ip)}`, GRIEVANCE.perHour, 3600, now)).ok) return { kind: 'limited' };
  if (!(await hitLimit(deps.db, `grievance-to:${await deps.keys.hash('email', g.email)}`, GRIEVANCE.perAddressPerDay, 86_400, now)).ok) return { kind: 'limited' };
  const [nameEnc, emailEnc] = await Promise.all([deps.keys.encrypt(g.name), deps.keys.encrypt(g.email)]);
  const dueAt = new Date(now.getTime() + GRIEVANCE.days * DAY);
  return deps.db.transaction(async (tx) => {
    for (;;) {
      const caseId = `GR-${randomId(6).toUpperCase()}`;
      const [row] = await tx
        .insert(grievances)
        .values({ id: uuidv7(), caseId, topic: g.topic, link: g.link, body: g.body, nameEnc, emailEnc, createdAt: now, dueAt })
        .onConflictDoNothing({ target: grievances.caseId })
        .returning({ id: grievances.id });
      if (!row) continue;
      await audit(tx, { actorKind: 'system', actorId: null, action: 'safety.grievance_filed', target: caseId, detail: { topic: g.topic } }, now);
      await emit(tx, 'grievance.filed', { id: row.id }, now);
      return { kind: 'filed', caseId, dueAt };
    }
  });
}

export interface GrievanceView {
  id: string;
  caseId: string;
  topic: string;
  link: string;
  body: string;
  name: string;
  email: string;
  status: 'open' | 'decided';
  decision: string | null;
  createdAt: Date;
  dueAt: Date;
  decidedAt: Date | null;
}

async function viewOf(deps: Deps, r: typeof grievances.$inferSelect): Promise<GrievanceView> {
  const [name, email] = await Promise.all([deps.keys.decrypt(r.nameEnc), deps.keys.decrypt(r.emailEnc)]);
  return { id: r.id, caseId: r.caseId, topic: r.topic, link: r.link, body: r.body, name, email, status: r.status, decision: r.decision, createdAt: r.createdAt, dueAt: r.dueAt, decidedAt: r.decidedAt };
}

export async function grievanceCounts(deps: Deps): Promise<{ open: number; decided: number }> {
  const rows = await deps.db.select({ status: grievances.status, n: count() }).from(grievances).groupBy(grievances.status);
  const n = (s: 'open' | 'decided') => Number(rows.find((r) => r.status === s)?.n ?? 0);
  return { open: n('open'), decided: n('decided') };
}

/** Open ones by deadline, soonest first; decided ones newest first. */
export async function grievanceList(deps: Deps, show: 'open' | 'decided', limit = 100): Promise<GrievanceView[]> {
  const order = show === 'open' ? asc(grievances.dueAt) : desc(grievances.decidedAt);
  const rows = await deps.db.select().from(grievances).where(eq(grievances.status, show)).orderBy(order).limit(limit);
  return Promise.all(rows.map((r) => viewOf(deps, r)));
}

export async function grievanceByCase(deps: Deps, caseId: string): Promise<GrievanceView | null> {
  if (!/^GR-[0-9A-Z]{6}$/.test(caseId)) return null;
  const [row] = await deps.db.select().from(grievances).where(eq(grievances.caseId, caseId)).limit(1);
  return row ? viewOf(deps, row) : null;
}

/** False when someone already decided it. The decision goes to the person word for word, in B12. */
export async function decideGrievance(deps: Deps, staffId: string, caseId: string, decision: string): Promise<boolean> {
  const now = deps.now();
  return deps.db.transaction(async (tx) => {
    const rows = await tx
      .update(grievances)
      .set({ status: 'decided', decision, decidedBy: staffId, decidedAt: now })
      .where(and(eq(grievances.caseId, caseId), eq(grievances.status, 'open')))
      .returning({ id: grievances.id, dueAt: grievances.dueAt });
    const row = rows[0];
    if (!row) return false;
    await audit(tx, { actorKind: 'staff', actorId: staffId, action: 'safety.grievance_decided', target: caseId, detail: { late: now > row.dueAt } }, now);
    await emit(tx, 'grievance.decided', { id: row.id }, now);
    return true;
  });
}

const firstName = (name: string) => name.split(' ')[0] ?? name;

async function grievanceById(deps: Deps, id: string): Promise<GrievanceView | null> {
  const [row] = await deps.db.select().from(grievances).where(eq(grievances.id, id)).limit(1);
  return row ? viewOf(deps, row) : null;
}

export const safetyHandlers: Record<string, (deps: Deps, p: Record<string, unknown>) => Promise<void>> = {
  ...securityReportHandlers,
  ...legalNoticeHandlers,
  // K14: decided since, it says nothing.
  'grievance.due_soon': async (deps, p) => {
    const [g] = await deps.db.select().from(grievances).where(eq(grievances.id, String(p.id))).limit(1);
    if (!g || g.status !== 'open') return;
    for (const to of await officers(deps)) {
      await sendEmail(deps, to.email, 'K14', { firstName: firstWord(to.name), caseId: g.caseId, about: topicLabel(g.topic), due: emailDate(g.dueAt, TEAM_ZONE) });
    }
  },
  // K13: a court order or government notice starts a 36-hour clock; the person who logged it already knows.
  'legal.logged': async (deps, p) => {
    const [r] = await deps.db.select().from(legalRequests).where(eq(legalRequests.id, String(p.id))).limit(1);
    if (!r || r.status === 'answered') return;
    for (const to of await officers(deps, String(p.by))) {
      await sendEmail(deps, to.email, 'K13', {
        firstName: firstWord(to.name),
        from: r.sender,
        about: r.about,
        received: emailMoment(r.receivedAt, TEAM_ZONE),
        due: emailMoment(r.dueAt, TEAM_ZONE),
        path: `/legal-requests/${r.number}`,
      });
    }
  },
  // J09 Scam report received: a person answers by the next working day.
  'safety.scam_reported': async (deps, p) => {
    const [r] = await deps.db.select().from(scamReports).where(eq(scamReports.id, String(p.id))).limit(1);
    if (!r?.emailEnc || r.status !== 'open') return;
    await sendEmail(deps, await deps.keys.decrypt(r.emailEnc), 'J09', { firstName: 'there', caseId: reportNumber(r.number), due: emailDate(answerBy(r.createdAt)) });
  },
  // B11 Grievance received: the acknowledgement the IT Rules ask for within 24 hours, sent at once.
  'grievance.filed': async (deps, p) => {
    const g = await grievanceById(deps, String(p.id));
    if (g) await sendEmail(deps, g.email, 'B11', { firstName: firstName(g.name), caseId: g.caseId, about: topicLabel(g.topic), due: emailDate(g.dueAt) });
  },
  // B12 Grievance resolved: the decision, and where to appeal.
  'grievance.decided': async (deps, p) => {
    const g = await grievanceById(deps, String(p.id));
    if (g?.decision) await sendEmail(deps, g.email, 'B12', { firstName: firstName(g.name), caseId: g.caseId, decision: g.decision });
  },
};

/** Daily: scam reports go a year after they were sent; grievances a year after they were decided; security incidents 3 years after closing. Open ones stay. */
/** K14, once per grievance, two days before its 15-day limit. */
async function remindGrievances(deps: Deps): Promise<number> {
  const now = deps.now();
  const soon = new Date(now.getTime() + GRIEVANCE.remindDaysBefore * DAY);
  const due = await deps.db
    .select({ id: grievances.id })
    .from(grievances)
    .where(and(eq(grievances.status, 'open'), isNull(grievances.remindedAt), gt(grievances.dueAt, now), lte(grievances.dueAt, soon)))
    .limit(100);
  for (const g of due) {
    await deps.db.transaction(async (tx) => {
      const [marked] = await tx.update(grievances).set({ remindedAt: now }).where(and(eq(grievances.id, g.id), isNull(grievances.remindedAt))).returning({ id: grievances.id });
      if (marked) await emit(tx, 'grievance.due_soon', { id: g.id }, now);
    });
  }
  return due.length;
}

/** The Grievance Officer's addresses, leaving out whoever caused the email. */
async function officers(deps: Deps, except?: string): Promise<{ name: string; email: string }[]> {
  const people = await Promise.all((await activeWith(deps, GRIEVANCE_DESK)).filter((m) => m.id !== except).map((m) => contactOf(deps, m.id)));
  return people.filter((p) => p !== null);
}

export async function sweepSafety(deps: Deps): Promise<{
  scamReports: number;
  grievances: number;
  grievancesDueSoon: number;
  securityIncidents: number;
  legalRequests: number;
  legalFiles: number;
  claimantEmails: number;
  securityReports: number;
  securityReportEmails: number;
}> {
  const now = deps.now().getTime();
  // Before the requests go, so their files are deleted from the store, not just forgotten.
  const notices = await sweepLegalNotices(deps);
  const gone = await deps.db.delete(scamReports).where(lt(scamReports.createdAt, new Date(now - SCAM.keepDays * DAY))).returning({ id: scamReports.id });
  const decided = await deps.db
    .delete(grievances)
    .where(and(eq(grievances.status, 'decided'), lt(grievances.decidedAt, new Date(now - GRIEVANCE.keepDays * DAY))))
    .returning({ id: grievances.id });
  const closed = await deps.db
    .delete(securityIncidents)
    .where(and(eq(securityIncidents.state, 'closed'), lt(securityIncidents.closedAt, new Date(now - INCIDENT.keepDays * DAY))))
    .returning({ id: securityIncidents.id });
  const answered = await deps.db
    .delete(legalRequests)
    .where(lt(legalRequests.endedAt, new Date(now - LEGAL.keepDays * DAY)))
    .returning({ id: legalRequests.id });
  return {
    scamReports: gone.length,
    grievances: decided.length,
    grievancesDueSoon: await remindGrievances(deps),
    securityIncidents: closed.length,
    legalRequests: answered.length,
    ...notices,
    ...(await sweepSecurityReports(deps)),
  };
}
