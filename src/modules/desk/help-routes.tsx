/** Help feedback (H01): support reads every “No” and marks it read. */
import { Hono } from 'hono';
import type { AppEnv } from '../../platform/http/context';
import { csrfToken } from '../../platform/http/middleware';
import { renderDesk } from '../../views/desk';
import { feedbackScores, markRead, recentNo } from '../help';
import { requireStaff } from '../staff';
import { HelpFeedbackPage } from './help-views';
import { SAFETY, shell } from './shell';

export function helpDeskRoutes() {
  const r = new Hono<AppEnv>();
  const only = requireStaff(SAFETY);

  r.get('/help-feedback', only, async (c) => {
    const deps = c.var.deps;
    const [items, scores] = await Promise.all([recentNo(deps.db), feedbackScores(deps.db, deps.now())]);
    const done = c.req.query('done');
    const note = done === 'read' ? 'Marked read.' : done === 'gone' ? 'That answer is gone.' : undefined;
    return renderDesk(c, 'Help feedback', <HelpFeedbackPage items={items} scores={scores} csrf={csrfToken(c)} site={deps.config.siteUrl} done={note} />, { shell: await shell(c, '/help-feedback') });
  });

  r.post('/help-feedback/:id/read', only, async (c) => {
    const id = c.req.param('id');
    const ok = /^[0-9a-f-]{36}$/.test(id) && (await markRead(c.var.deps.db, id));
    return c.redirect(`/help-feedback?done=${ok ? 'read' : 'gone'}`, 303);
  });

  return r;
}
