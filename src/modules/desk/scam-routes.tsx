/** Scam reports from the public (Y06): support reads them and marks them done. */
import { Hono } from 'hono';
import type { AppEnv } from '../../platform/http/context';
import { csrfToken } from '../../platform/http/middleware';
import { renderDesk } from '../../views/desk';
import { closeScamReport, scamReportCounts, scamReportList } from '../safety';
import { requireStaff } from '../staff';
import { ScamReportsPage } from './scam-views';
import { SAFETY, shell } from './shell';

export function scamRoutes() {
  const r = new Hono<AppEnv>();
  const only = requireStaff(SAFETY);

  r.get('/scam-reports', only, async (c) => {
    const show = c.req.query('show') === 'done' ? 'done' : 'open';
    const [items, counts] = await Promise.all([scamReportList(c.var.deps, show), scamReportCounts(c.var.deps)]);
    const done = c.req.query('done');
    const note = done === 'closed' ? 'Marked done.' : done === 'gone' ? 'Someone already marked that one done.' : undefined;
    return renderDesk(c, 'Scam reports', <ScamReportsPage items={items} counts={counts} show={show} csrf={csrfToken(c)} done={note} />, { shell: await shell(c, '/scam-reports') });
  });

  r.post('/scam-reports/:id/done', only, async (c) => {
    const ok = await closeScamReport(c.var.deps, c.var.staff!.memberId, c.req.param('id'));
    return c.redirect(`/scam-reports?done=${ok ? 'closed' : 'gone'}`, 303);
  });

  return r;
}
