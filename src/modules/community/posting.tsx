/** What product questions and the community share: the name a post shows, page numbers, and reporting a post. */
import type { Hono } from 'hono';
import type { Child } from 'hono/jsx';
import { type FieldError, str } from '../../platform/forms';
import type { AppEnv, Ctx, Viewer } from '../../platform/http/context';
import { csrfToken } from '../../platform/http/middleware';
import { displayNameFor } from '../../platform/text';
import { notFound, StatusPage } from '../../views/errors';
import { render } from '../../views/render';
import { LinkButton } from '../../views/ui';
import { requireViewer, withViewer } from '../identity';
import { isPostId, QA } from './domain';
import * as repo from './repo';
import { report, type Writer } from './service';
import type { PostKind } from './tables';
import { ReportPostPage } from './views';

/** "?page=2" as a number. "?page=1" and anything odd read as 1. */
export const pageOf = (v: string | undefined): number => (/^[1-9][0-9]{0,3}$/.test(v ?? '') ? Number(v) : 1);

/** The name a post shows: the one the person chose for reviews. */
export const postName = (v: Viewer) => displayNameFor(v.displayName ?? '', v.displayStyle) || 'Member';

export const writerOf = (v: Viewer, o: Pick<Writer, 'company' | 'anonymous' | 'mayHide'> = {}): Writer => ({ id: v.id, name: postName(v), createdAt: v.createdAt, ...o });

export interface Reported {
  q: repo.QuestionRow;
  /** Where this question's forms go. */
  base: string;
  /** The question's page. */
  path: string;
  /** The page that says thanks: one that knows who is reading. */
  done: string;
  crumbs: (last: string) => Child;
}

/** Reports on the question at `at` and on its answers: anyone signed in, once per post, except its writer. */
export function mountReports(r: Hono<AppEnv>, at: string, find: (c: Ctx, suffix: string) => Promise<Reported | Response>): void {
  type Post = { kind: PostKind; id: string; publicId: string; authorId: string; body: string; by: string };
  type Found = { t: Reported; post: Post };

  async function findPost(c: Ctx, kind: PostKind): Promise<Found | Response> {
    const answerId = c.req.param('answerId');
    const t = await find(c, kind === 'answer' ? `/answers/${answerId}/report` : '/report');
    if (t instanceof Response) return t;
    const { q } = t;
    if (kind === 'question') return { t, post: { kind, id: q.id, publicId: q.publicId, authorId: q.authorId, body: q.body, by: `Asked by ${q.authorName}` } };
    const a = isPostId(answerId) ? await repo.answerByPublicId(c.var.deps.db, answerId) : undefined;
    if (!a || a.questionId !== q.id || a.status !== 'live') return notFound(c);
    return { t, post: { kind, id: a.id, publicId: a.publicId, authorId: a.authorId, body: a.body, by: `Answer by ${a.authorName}` } };
  }

  const META = (kind: PostKind) => ({ title: `Report a ${kind} | NaiView`, robots: 'noindex, nofollow' as const });
  const hash = (post: Post) => (post.kind === 'answer' ? `#a-${post.publicId}` : '');

  function page(c: Ctx, { t, post }: Found, reason = '', errors: FieldError[] = [], status: 200 | 422 | 429 = errors.length ? 422 : 200) {
    return render(
      c,
      META(post.kind),
      <ReportPostPage
        kind={post.kind}
        crumbs={t.crumbs(`Report this ${post.kind}`)}
        body={post.body}
        by={post.by}
        action={post.kind === 'question' ? `${t.base}/report` : `${t.base}/answers/${post.publicId}/report`}
        back={t.path + hash(post)}
        reason={reason}
        errors={errors}
        csrf={csrfToken(c)}
      />,
      status,
    );
  }

  const notice = (c: Ctx, { t, post }: Found, why: 'own' | 'already') =>
    render(
      c,
      META(post.kind),
      <StatusPage icon="info" tone="teal" title={why === 'own' ? `This is your ${post.kind}` : `You reported this ${post.kind}`} actions={<LinkButton href={t.path}>Back to the question</LinkButton>}>
        <p class="sub">{why === 'own' ? `You can’t report your own ${post.kind}.` : 'A moderator will look at it. You can report each post once.'}</p>
      </StatusPage>,
      why === 'own' ? 403 : 200,
    );

  for (const kind of ['question', 'answer'] as const) {
    const path = kind === 'question' ? `${at}/report` : `${at}/answers/:answerId/report`;
    r.get(path, withViewer, requireViewer(), async (c) => {
      const f = await findPost(c, kind);
      if (f instanceof Response) return f;
      const v = c.var.viewer!;
      if (f.post.authorId === v.id) return notice(c, f, 'own');
      if (await repo.reportBy(c.var.deps.db, f.post.id, v.id)) return notice(c, f, 'already');
      return page(c, f);
    });
    r.post(path, withViewer, requireViewer(), async (c) => {
      const f = await findPost(c, kind);
      if (f instanceof Response) return f;
      const reason = str(await c.req.parseBody(), 'reason', 20);
      const res = await report(c.var.deps, kind, f.post, c.var.viewer!.id, reason);
      if (res === 'own' || res === 'already') return notice(c, f, res);
      if (res === 'too_many') return page(c, f, reason, [{ field: 'reason', message: `You can send ${QA.reportsPerDay} reports a day. Try again tomorrow.` }], 429);
      if (typeof res === 'object') return page(c, f, reason, res.errors);
      return c.redirect(`${f.t.done}?done=reported${hash(f.post)}`, 303);
    });
  }
}
