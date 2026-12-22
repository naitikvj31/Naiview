/** Audit log (A08): trust leads and admins read the log, check the chain and download it. */
import { Hono } from 'hono';
import type { AppEnv, Ctx } from '../../platform/http/context';
import { csrfToken } from '../../platform/http/middleware';
import { audit, auditPage, type AuditRow, auditStaffIds, type AuditWho, hitLimit, lastAuditCheck, recordAuditCheck } from '../../platform/store';
import { toCsv } from '../../platform/text';
import { renderDesk } from '../../views/desk';
import { namesOf, requireStaff } from '../staff';
import { AUDIT_GROUPS, AUDIT_PERIODS, type AuditFilter, type AuditLine, AuditPage } from './audit-views';
import { AUDIT, shell } from './shell';

const PAGE = 100;
const CSV_MAX = 10_000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

function filterOf(c: Ctx): AuditFilter {
  const who = c.req.query('who') ?? '';
  const group = c.req.query('group') ?? '';
  const period = c.req.query('period') ?? '';
  return {
    who: who === 'user' || who === 'system' || who === 'staff' || UUID.test(who) ? who : '',
    group: AUDIT_GROUPS.some(([k]) => k === group) ? group : '',
    period: AUDIT_PERIODS.some(([k]) => k === period) ? period : '7',
  };
}

function queryOf(f: AuditFilter, now: Date) {
  const who: AuditWho = f.who === '' ? 'all' : f.who === 'user' || f.who === 'system' || f.who === 'staff' ? f.who : { staffId: f.who };
  const days = AUDIT_PERIODS.find(([k]) => k === f.period)?.[2] ?? null;
  return { who, prefixes: AUDIT_GROUPS.find(([k]) => k === f.group)?.[2] ?? [], since: days ? new Date(now.getTime() - days * 86_400_000) : null };
}

/** Members are shown by the start of their id, never by name or email; staff by name. */
async function linesOf(c: Ctx, rows: AuditRow[]): Promise<AuditLine[]> {
  const names = await namesOf(c.var.deps, [...new Set(rows.filter((r) => r.actorKind === 'staff' && r.actorId).map((r) => r.actorId!))]);
  return rows.map((r) => ({
    seq: r.seq,
    at: r.at,
    who: r.actorKind === 'staff' ? (names.get(r.actorId ?? '') ?? 'Staff') : r.actorKind === 'system' ? 'System' : r.actorId ? `Member ${r.actorId.slice(0, 8)}` : 'Visitor',
    action: r.action,
    target: r.target,
    detail: Object.keys(r.detail).length ? JSON.stringify(r.detail).slice(0, 300) : '',
    hash: r.hash,
  }));
}

export function auditRoutes() {
  const r = new Hono<AppEnv>();
  const only = requireStaff(AUDIT);

  r.get('/audit', only, async (c) => {
    const deps = c.var.deps;
    const f = filterOf(c);
    const before = Number(c.req.query('before'));
    const rows = await auditPage(deps.db, { ...queryOf(f, deps.now()), before: Number.isSafeInteger(before) && before > 0 ? before : null, limit: PAGE + 1 });
    const [check, staffIds] = await Promise.all([lastAuditCheck(deps.db), auditStaffIds(deps.db)]);
    const names = await namesOf(deps, [...staffIds, ...(check?.by ? [check.by] : [])]);
    const people: [string, string][] = [['staff', 'All staff'], ...[...staffIds].map((id) => [id, names.get(id) ?? 'Staff'] as [string, string]).sort((a, b) => a[1].localeCompare(b[1])), ['user', 'Members'], ['system', 'System']];
    const page = rows.slice(0, PAGE);
    const done = c.req.query('done');
    return renderDesk(
      c,
      'Audit log',
      <AuditPage
        lines={await linesOf(c, page)}
        filter={f}
        people={people}
        check={check ? { at: check.at, entries: check.entries, brokenSeq: check.brokenSeq, byName: check.by ? (names.get(check.by) ?? 'Staff') : null } : null}
        older={rows.length > PAGE ? page.at(-1)!.seq : null}
        csrf={csrfToken(c)}
        done={done === 'checked' ? 'Chain checked.' : done === 'wait' ? 'The chain was checked a moment ago. Try again in a few minutes.' : undefined}
      />,
      { shell: await shell(c, '/audit') },
    );
  });

  r.post('/audit/check', only, async (c) => {
    const deps = c.var.deps;
    const now = deps.now();
    // Checking reads the whole log, so a few times an hour is plenty.
    if (!(await hitLimit(deps.db, 'audit-check', 6, 3600, now)).ok) return c.redirect('/audit?done=wait', 303);
    const r = await recordAuditCheck(deps.db, c.var.staff!.memberId, now);
    await audit(deps.db, { actorId: c.var.staff!.memberId, actorKind: 'staff', action: 'audit.checked', target: 'audit_log', detail: { entries: r.entries, broken: r.brokenAt } }, now);
    return c.redirect('/audit?done=checked', 303);
  });

  r.get('/audit.csv', only, async (c) => {
    const deps = c.var.deps;
    const now = deps.now();
    const f = filterOf(c);
    const rows = await auditPage(deps.db, { ...queryOf(f, now), before: null, limit: CSV_MAX });
    const lines = await linesOf(c, rows);
    await audit(deps.db, { actorId: c.var.staff!.memberId, actorKind: 'staff', action: 'audit.exported', target: 'audit_log', detail: { ...f, rows: rows.length } }, now);
    const csv = toCsv([['Entry', 'Time (UTC)', 'Person', 'Action', 'Target', 'Detail', 'Hash'], ...lines.map((l) => [String(l.seq), l.at.toISOString(), l.who, l.action, l.target, l.detail, l.hash])]);
    c.header('Content-Type', 'text/csv; charset=utf-8');
    c.header('Content-Disposition', `attachment; filename="naiview-audit-${now.toISOString().slice(0, 10)}.csv"`);
    return c.body(csv);
  });

  return r;
}
