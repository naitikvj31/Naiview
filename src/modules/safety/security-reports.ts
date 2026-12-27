/** Security reports from the trust center (J10): kept for the security team, acknowledged by email when one is given. */
import { and, count, desc, eq, isNotNull, lt } from 'drizzle-orm';
import { uuidv7 } from '../../platform/crypto';
import type { Deps } from '../../platform/deps';
import type { Handler } from '../../platform/events';
import { audit, emit, hitLimit } from '../../platform/store';
import { emailDate, sendEmail } from '../../views/email/send';
import { SEC_REPORT, securityAnswerBy, securityRef, type SecurityReportValues } from './security-domain';
import { securityReports } from './tables';

const DAY = 86_400_000;

/**
 * The report's number, or null when this connection sent too many. Anyone can type any address, so one address gets
 * J10 at most 3 times a day and the form can't be used to flood an inbox.
 */
export async function reportSecurity(deps: Deps, ip: string, v: SecurityReportValues): Promise<number | null> {
  const now = deps.now();
  if (!(await hitLimit(deps.db, `security-report:${await deps.keys.hash('ip', ip)}`, SEC_REPORT.perHour, 3600, now)).ok) return null;
  const ack = !!v.email && (await hitLimit(deps.db, `security-ack:${await deps.keys.hash('email', v.email)}`, SEC_REPORT.acksPerAddressPerDay, 86_400, now)).ok;
  const emailEnc = v.email ? await deps.keys.encrypt(v.email) : null;
  return deps.db.transaction(async (tx) => {
    const [row] = await tx
      .insert(securityReports)
      .values({ id: uuidv7(), title: v.title, body: v.body, place: v.place, emailEnc, createdAt: now, dueAt: securityAnswerBy(now) })
      .returning({ id: securityReports.id, number: securityReports.number });
    if (ack) await emit(tx, 'safety.security_reported', { id: row!.id }, now);
    return row!.number;
  });
}

/** For the confirmation the sender sees: only when it is due, never what was sent. */
export async function securityReportDue(deps: Deps, n: number): Promise<Date | null> {
  const [r] = await deps.db.select({ dueAt: securityReports.dueAt }).from(securityReports).where(eq(securityReports.number, n)).limit(1);
  return r?.dueAt ?? null;
}

export interface SecurityReportView {
  number: number;
  title: string;
  body: string;
  place: string | null;
  email: string | null;
  status: 'open' | 'closed';
  note: string | null;
  closedBy: string | null;
  createdAt: Date;
  dueAt: Date;
  closedAt: Date | null;
}

type Row = typeof securityReports.$inferSelect;
const view = async (deps: Deps, r: Row): Promise<SecurityReportView> => ({
  number: r.number,
  title: r.title,
  body: r.body,
  place: r.place,
  email: r.emailEnc ? await deps.keys.decrypt(r.emailEnc) : null,
  status: r.status,
  note: r.note,
  closedBy: r.closedBy,
  createdAt: r.createdAt,
  dueAt: r.dueAt,
  closedAt: r.closedAt,
});

/** For the desk menu and filters. */
export async function securityReportCounts(deps: Deps): Promise<{ open: number; closed: number }> {
  const rows = await deps.db.select({ status: securityReports.status, n: count() }).from(securityReports).groupBy(securityReports.status);
  const n = (s: 'open' | 'closed') => Number(rows.find((r) => r.status === s)?.n ?? 0);
  return { open: n('open'), closed: n('closed') };
}

/** For the desk, newest first. */
export async function securityReportList(deps: Deps, show: 'open' | 'closed', limit = 100): Promise<SecurityReportView[]> {
  const rows = await deps.db.select().from(securityReports).where(eq(securityReports.status, show)).orderBy(desc(securityReports.createdAt)).limit(limit);
  return Promise.all(rows.map((r) => view(deps, r)));
}

export async function securityReportByNumber(deps: Deps, n: number): Promise<SecurityReportView | null> {
  const [r] = await deps.db.select().from(securityReports).where(eq(securityReports.number, n)).limit(1);
  return r ? view(deps, r) : null;
}

/** Closing sends nothing: the team writes to the reporter itself. False when someone closed it first. */
export async function closeSecurityReport(deps: Deps, staffId: string, n: number, note: string): Promise<boolean> {
  const now = deps.now();
  return deps.db.transaction(async (tx) => {
    const rows = await tx
      .update(securityReports)
      .set({ status: 'closed', note, closedBy: staffId, closedAt: now })
      .where(and(eq(securityReports.number, n), eq(securityReports.status, 'open')))
      .returning({ number: securityReports.number });
    if (!rows.length) return false;
    await audit(tx, { actorKind: 'staff', actorId: staffId, action: 'safety.security_report_closed', target: securityRef(n) }, now);
    return true;
  });
}

/** Daily: the reporter's email 30 days after closing, the report a year after. Open ones stay. */
export async function sweepSecurityReports(deps: Deps): Promise<{ securityReports: number; securityReportEmails: number }> {
  const now = deps.now().getTime();
  const gone = await deps.db
    .delete(securityReports)
    .where(and(eq(securityReports.status, 'closed'), lt(securityReports.closedAt, new Date(now - SEC_REPORT.keepDays * DAY))))
    .returning({ id: securityReports.id });
  const forgot = await deps.db
    .update(securityReports)
    .set({ emailEnc: null })
    .where(and(eq(securityReports.status, 'closed'), isNotNull(securityReports.emailEnc), lt(securityReports.closedAt, new Date(now - SEC_REPORT.emailDays * DAY))))
    .returning({ id: securityReports.id });
  return { securityReports: gone.length, securityReportEmails: forgot.length };
}

export const securityReportHandlers: Record<string, Handler> = {
  // J10: the case number, and a first reply within 3 working days.
  'safety.security_reported': async (deps, p) => {
    const [r] = await deps.db.select().from(securityReports).where(eq(securityReports.id, String(p.id))).limit(1);
    if (!r?.emailEnc) return;
    await sendEmail(deps, await deps.keys.decrypt(r.emailEnc), 'J10', { firstName: 'there', caseId: securityRef(r.number), title: r.title, due: emailDate(r.dueAt) });
  },
};
