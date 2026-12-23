/** Trust Map questions from the public (G02): the research team answers by email, and fixes a map when its data was wrong. */
import { Hono } from 'hono';
import { str } from '../../platform/forms';
import { type AppEnv, type Ctx, EDGE_TAG } from '../../platform/http/context';
import { csrfToken } from '../../platform/http/middleware';
import { renderDesk } from '../../views/desk';
import { checkFix, closeMapQuestion, mapQuestionCounts, mapQuestionList } from '../discovery';
import { requireStaff } from '../staff';
import { type FixError, MapQuestionsPage } from './map-views';
import { RESEARCH, shell } from './shell';

const DONE: Record<string, string> = {
  closed: 'Marked done. Reply to the person by email if you haven’t.',
  fixed: 'Map rebuilt, with your note on it. Reply to the person by email.',
  gone: 'Someone already marked that one done.',
};

async function page(c: Ctx, fixError?: FixError, status: 200 | 422 = 200) {
  const show = c.req.query('show') === 'done' ? 'done' : 'open';
  const [items, counts] = await Promise.all([mapQuestionList(c.var.deps, show), mapQuestionCounts(c.var.deps.db)]);
  const done = DONE[c.req.query('done') ?? ''];
  return renderDesk(c, 'Trust Map questions', <MapQuestionsPage items={items} counts={counts} show={show} csrf={csrfToken(c)} done={done} fixError={fixError} />, {
    shell: await shell(c, '/map-questions'),
    status,
  });
}

export function mapQuestionRoutes() {
  const r = new Hono<AppEnv>();
  const only = requireStaff(RESEARCH);

  r.get('/map-questions', only, (c) => page(c));

  r.post('/map-questions/:id/done', only, async (c) => {
    const closed = await closeMapQuestion(c.var.deps, c.var.staff!.memberId, c.req.param('id'), null);
    return c.redirect(`/map-questions?done=${closed ? 'closed' : 'gone'}`, 303);
  });

  r.post('/map-questions/:id/fix', only, async (c) => {
    const deps = c.var.deps;
    const id = c.req.param('id');
    const value = str(await c.req.parseBody(), 'note', 2000);
    const checked = checkFix(value);
    if (!checked.ok) return page(c, { id, message: checked.message, value }, 422);
    const categoryId = await closeMapQuestion(deps, c.var.staff!.memberId, id, checked.note);
    if (!categoryId) return c.redirect('/map-questions?done=gone', 303);
    await deps.edge.purge([EDGE_TAG.category(categoryId)]);
    return c.redirect('/map-questions?done=fixed', 303);
  });

  return r;
}
