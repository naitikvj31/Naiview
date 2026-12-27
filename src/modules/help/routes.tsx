/** Help center HTTP interface (screen H01). Pages carry a feedback form, so like the scam check they aren't cached. */
import { Hono } from 'hono';
import { str } from '../../platform/forms';
import { type AppEnv, type Ctx, clientIp, ipPrefix } from '../../platform/http/context';
import { csrfToken } from '../../platform/http/middleware';
import { notFound } from '../../views/errors';
import { absUrl, render } from '../../views/render';
import { type Article, articleBySlug, articleDescription, ARTICLES, checkFeedback, HELP, type Role, ROLES, searchArticles } from './domain';
import { statusNow } from '../status';
import * as svc from './service';
import { ArticlePage, FeedbackPage, HelpHome, type NoValues, PATH } from './views';

const NOINDEX = 'noindex, nofollow';
const BLANK: NoValues = { why: '', comment: '' };

function feedbackPage(c: Ctx, a: Article, o: { done?: 'yes' | 'no'; values?: NoValues; errors?: { field: string; message: string }[]; refused?: boolean } = {}, status: 200 | 422 | 429 = 200) {
  return render(
    c,
    { title: `Feedback on “${a.title}” | NaiView`, robots: NOINDEX },
    <FeedbackPage a={a} csrf={csrfToken(c)} done={o.done ?? null} values={o.values ?? BLANK} errors={o.errors ?? []} refused={o.refused} />,
    status,
  );
}

export function helpRoutes() {
  const r = new Hono<AppEnv>();

  r.get(PATH, async (c) => {
    const status = await statusNow(c.var.deps);
    const q = (c.req.query('q') ?? '').trim().slice(0, 100);
    const asked = c.req.query('for');
    const role: Role = (ROLES as readonly string[]).includes(asked ?? '') ? (asked as Role) : 'reviewers';
    const searching = q.length >= HELP.searchMin;
    const plain = !q && !asked;
    return render(
      c,
      {
        title: searching ? `“${q}” in Help | NaiView` : 'Help center for reviewers and businesses | NaiView',
        description: 'Short answers about writing and editing reviews, your data, and running your business page on NaiView.',
        canonical: absUrl(c, PATH),
        robots: plain ? 'index, follow' : NOINDEX,
      },
      <HelpHome status={status} role={role} q={q} results={searching ? searchArticles(q) : null} tooShort={q.length > 0 && !searching} items={ARTICLES.filter((a) => a.role === role)} />,
    );
  });

  r.get(`${PATH}/:slug`, (c) => {
    const a = articleBySlug(c.req.param('slug'));
    if (!a) return notFound(c);
    return render(c, { title: `${a.title} | NaiView`, description: articleDescription(a), canonical: absUrl(c, `${PATH}/${a.slug}`), robots: 'index, follow' }, <ArticlePage a={a} csrf={csrfToken(c)} />);
  });

  r.get(`${PATH}/:slug/feedback`, (c) => {
    const a = articleBySlug(c.req.param('slug'));
    if (!a) return notFound(c);
    const done = c.req.query('done');
    return feedbackPage(c, a, { done: done === 'yes' || done === 'no' ? done : undefined });
  });

  r.post(`${PATH}/:slug/feedback`, async (c) => {
    const a = articleBySlug(c.req.param('slug'));
    if (!a) return notFound(c);
    const body = await c.req.parseBody();
    const said = str(body, 'said', 3);
    const values: NoValues = { why: str(body, 'why', 20), comment: str(body, 'comment', HELP.commentMax * 4) };
    // A first “No” only opens the question; nothing is saved until it is answered.
    if (said === 'no' && !('why' in body) && !('comment' in body)) return c.redirect(`${PATH}/${a.slug}/feedback`, 303);
    if (said !== 'yes' && said !== 'no') return c.redirect(`${PATH}/${a.slug}`, 303);
    const checked = checkFeedback({ said, ...values });
    if (!checked.ok) return feedbackPage(c, a, { values, errors: checked.errors }, 422);
    const saved = await svc.saveFeedback(c.var.deps, ipPrefix(clientIp(c)), a.slug, checked.value);
    if (!saved) return feedbackPage(c, a, { values, refused: true }, 429);
    return c.redirect(`${PATH}/${a.slug}/feedback?done=${said}`, 303);
  });

  return r;
}
