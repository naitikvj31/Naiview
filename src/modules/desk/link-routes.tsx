/** Review link bursts (section 37): the Trust desk reads what a paused link brought in and marks it checked. */
import { Hono } from 'hono';
import type { AppEnv } from '../../platform/http/context';
import { csrfToken } from '../../platform/http/middleware';
import { renderDesk } from '../../views/desk';
import { burstList, markBurstChecked } from '../invites';
import { requireStaff } from '../staff';
import { LinkBurstsPage } from './link-views';
import { DECIDERS, shell } from './shell';

const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

export function linkBurstRoutes() {
  const r = new Hono<AppEnv>();
  const only = requireStaff(DECIDERS);

  r.get('/review-links', only, async (c) => {
    const done = c.req.query('done');
    const note = done === 'checked' ? 'Marked checked.' : done === 'gone' ? 'Someone already checked that one.' : undefined;
    return renderDesk(c, 'Review link bursts', <LinkBurstsPage items={await burstList(c.var.deps)} done={note} csrf={csrfToken(c)} />, { shell: await shell(c, '/review-links') });
  });

  r.post('/review-links/:id/checked', only, async (c) => {
    const id = c.req.param('id');
    const ok = ID.test(id) && (await markBurstChecked(c.var.deps, c.var.staff!.memberId, id));
    return c.redirect(`/review-links?done=${ok ? 'checked' : 'gone'}`, 303);
  });

  return r;
}
