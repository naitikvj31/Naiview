/** Security reports from the trust center (J10): the security team reads each one and closes it with a note. */
import { Hono } from 'hono';
import { str } from '../../platform/forms';
import type { AppEnv, Ctx } from '../../platform/http/context';
import { csrfToken } from '../../platform/http/middleware';
import { renderDesk } from '../../views/desk';
import { checkClose, closeSecurityReport, securityRef, securityReportByNumber, securityReportCounts, securityReportList } from '../safety';
import { namesOf, requireStaff } from '../staff';
import { SecurityReportPage, SecurityReportsPage } from './security-report-views';
import { SECURITY, shell } from './shell';

const NUMBER = /^[1-9][0-9]{0,8}$/;
/** Read a little past the limit, so a too-long note gets its message instead of being cut. */
const NOTE_INPUT = 2000;

export function securityReportRoutes() {
  const r = new Hono<AppEnv>();
  const only = requireStaff(SECURITY);

  r.get('/security-reports', only, async (c) => {
    const show = c.req.query('show') === 'closed' ? 'closed' : 'open';
    const [items, counts] = await Promise.all([securityReportList(c.var.deps, show), securityReportCounts(c.var.deps)]);
    const done = c.req.query('done') === 'closed' ? 'Closed.' : undefined;
    return renderDesk(c, 'Security reports', <SecurityReportsPage items={items} counts={counts} show={show} now={c.var.deps.now()} done={done} />, { shell: await shell(c, '/security-reports') });
  });

  const reportPage = async (c: Ctx, n: number, o: { note?: string; error?: string } = {}) => {
    const report = await securityReportByNumber(c.var.deps, n);
    if (!report) return c.notFound();
    const closer = report.closedBy ? ((await namesOf(c.var.deps, [report.closedBy])).get(report.closedBy) ?? null) : null;
    const errors = o.error ? [{ field: 'note', message: o.error }] : [];
    return renderDesk(c, securityRef(n), <SecurityReportPage r={report} closer={closer} now={c.var.deps.now()} csrf={csrfToken(c)} note={o.note ?? ''} errors={errors} />, {
      shell: await shell(c, '/security-reports'),
      status: errors.length ? 422 : 200,
    });
  };

  r.get('/security-reports/:n', only, (c) => (NUMBER.test(c.req.param('n')) ? reportPage(c, Number(c.req.param('n'))) : c.notFound()));

  r.post('/security-reports/:n/close', only, async (c) => {
    if (!NUMBER.test(c.req.param('n'))) return c.notFound();
    const n = Number(c.req.param('n'));
    const note = str(await c.req.parseBody(), 'note', NOTE_INPUT);
    const checked = checkClose(note);
    if (!checked.ok) return reportPage(c, n, { note, error: checked.error });
    const closed = await closeSecurityReport(c.var.deps, c.var.staff!.memberId, n, checked.note);
    return c.redirect(closed ? '/security-reports?done=closed' : `/security-reports/${n}`, 303);
  });

  return r;
}
