/** Scam checks and reports. */
import { and, count, desc, eq, lt } from 'drizzle-orm';
import { uuidv7 } from '../../platform/crypto';
import type { Deps } from '../../platform/deps';
import { audit, hitLimit } from '../../platform/store';
import { activeStaffByEmail } from '../staff';
import { DOMAIN, readPasted, SCAM, type Verdict, verdictOf } from './domain';
import { scamReports } from './tables';

const DAY = 86_400_000;
const ipKey = (deps: Deps, ip: string) => deps.keys.hash('ip', ip);

/** Null when this connection checked too often. */
export async function check(deps: Deps, ip: string, pasted: string): Promise<Verdict | null> {
  if (!(await hitLimit(deps.db, `scam-check:${await ipKey(deps, ip)}`, SCAM.checksPerHour, 3600, deps.now())).ok) return null;
  const v = verdictOf(readPasted(pasted), DOMAIN);
  if (v.kind !== 'ask-staff') return v;
  // Says only that the address is real: a name and role would let anyone map the team from guessed addresses.
  return (await activeStaffByEmail(deps, v.email)) ? { kind: 'staff' } : { kind: 'ours-unknown', address: v.email };
}

/** The report’s number, or null when this connection sent too many. */
export async function report(deps: Deps, ip: string, r: { text: string; email: string | null; asked: string[] }): Promise<number | null> {
  const now = deps.now();
  if (!(await hitLimit(deps.db, `scam-report:${await ipKey(deps, ip)}`, SCAM.reportsPerHour, 3600, now)).ok) return null;
  const [row] = await deps.db
    .insert(scamReports)
    .values({ id: uuidv7(), body: r.text, asked: r.asked, emailEnc: r.email ? await deps.keys.encrypt(r.email) : null, createdAt: now })
    .returning({ number: scamReports.number });
  return row!.number;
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

/** Daily: reports go a year after they were sent. */
export async function sweepSafety(deps: Deps): Promise<{ scamReports: number }> {
  const gone = await deps.db.delete(scamReports).where(lt(scamReports.createdAt, new Date(deps.now().getTime() - SCAM.keepDays * DAY))).returning({ id: scamReports.id });
  return { scamReports: gone.length };
}
