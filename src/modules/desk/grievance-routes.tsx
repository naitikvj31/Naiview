/** Grievances (Y07): the trust lead decides each within 15 days, and the person gets the decision by email. */
import { Hono } from 'hono';
import { str } from '../../platform/forms';
import type { AppEnv, Ctx } from '../../platform/http/context';
import { csrfToken } from '../../platform/http/middleware';
import { charCount, tidyText } from '../../platform/text';
import { renderDesk } from '../../views/desk';
import { notFound } from '../../views/errors';
import { decideGrievance, GRIEVANCE, grievanceByCase, grievanceCounts, grievanceList } from '../safety';
import { requireStaff } from '../staff';
import { GrievanceCasePage, GrievancesPage } from './grievance-views';
import { GRIEVANCES, shell } from './shell';

const DONE: Record<string, string> = { sent: 'Decision sent. They have it by email.', gone: 'Someone already decided that one.' };

export function grievanceRoutes() {
  const r = new Hono<AppEnv>();
  const only = requireStaff(GRIEVANCES);

  r.get('/grievances', only, async (c) => {
    const show = c.req.query('show') === 'decided' ? 'decided' : 'open';
    const [items, counts] = await Promise.all([grievanceList(c.var.deps, show), grievanceCounts(c.var.deps)]);
    return renderDesk(c, 'Grievances', <GrievancesPage items={items} counts={counts} show={show} now={c.var.deps.now()} done={DONE[c.req.query('done') ?? '']} />, {
      shell: await shell(c, '/grievances'),
    });
  });

  const casePage = async (c: Ctx, o: { decision?: string; errors?: { field: string; message: string }[] } = {}) => {
    const g = await grievanceByCase(c.var.deps, c.req.param('caseId') ?? '');
    if (!g) return notFound(c);
    return renderDesk(c, g.caseId, <GrievanceCasePage g={g} now={c.var.deps.now()} siteUrl={c.var.deps.config.siteUrl} decision={o.decision ?? ''} errors={o.errors ?? []} csrf={csrfToken(c)} />, {
      shell: await shell(c, '/grievances'),
      status: o.errors?.length ? 422 : 200,
    });
  };

  r.get('/grievances/:caseId', only, (c) => casePage(c));

  r.post('/grievances/:caseId/decide', only, async (c) => {
    const decision = tidyText(str(await c.req.parseBody(), 'decision', GRIEVANCE.decisionMax * 4));
    const n = charCount(decision);
    if (n < GRIEVANCE.decisionMin || n > GRIEVANCE.decisionMax) {
      return casePage(c, { decision, errors: [{ field: 'decision', message: `Use ${GRIEVANCE.decisionMin} to ${GRIEVANCE.decisionMax} characters.` }] });
    }
    const ok = await decideGrievance(c.var.deps, c.var.staff!.memberId, c.req.param('caseId'), decision);
    return c.redirect(`/grievances?done=${ok ? 'sent' : 'gone'}`, 303);
  });

  return r;
}
