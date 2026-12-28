/** Reported questions and answers: a moderator keeps a post up, or removes it with a reason (C28). */
import { Hono } from 'hono';
import { type FieldError, str } from '../../platform/forms';
import type { AppEnv, Ctx } from '../../platform/http/context';
import { csrfToken } from '../../platform/http/middleware';
import { renderDesk } from '../../views/desk';
import { isPostId, keepPost, NO_REMOVE, type PostCase, type PostKind, postCase, postRef, removePost, type RemoveForm, newPosts, reportedCount, reportedPosts } from '../community';
import { personFor } from '../identity';
import { requireStaff } from '../staff';
import { QuestionCasePage, QuestionReportsPage } from './question-views';
import { DECIDERS, shell } from './shell';

const DONE: Record<string, (ref: string) => string> = {
  kept: (r) => `${r} stays up. Its reports are closed.`,
  removed: (r) => `${r} is down. Its writer has an email with the reason.`,
  gone: (r) => `${r} was already decided.`,
};

const kindOf = (v: string | undefined): PostKind | null => (v === 'question' || v === 'answer' ? v : null);

export function questionDeskRoutes() {
  const r = new Hono<AppEnv>();
  const only = requireStaff(DECIDERS);

  r.get('/questions', only, async (c) => {
    const deps = c.var.deps;
    const [items, total, fresh] = await Promise.all([reportedPosts(deps), reportedCount(deps), newPosts(deps)]);
    const kind = kindOf(c.req.query('k'));
    const id = c.req.query('r');
    const done = kind && isPostId(id) ? DONE[c.req.query('done') ?? '']?.(postRef(kind, id)) : undefined;
    return renderDesk(c, 'Questions and answers', <QuestionReportsPage items={items} total={total} fresh={fresh} done={done} />, { shell: await shell(c, '/questions') });
  });

  async function found(c: Ctx): Promise<PostCase | null> {
    const kind = kindOf(c.req.param('kind'));
    const id = c.req.param('id');
    return kind && isPostId(id) ? postCase(c.var.deps, kind, id) : null;
  }

  async function casePage(c: Ctx, p: PostCase, form: RemoveForm = NO_REMOVE, errors: FieldError[] = []) {
    // Who wrote it, even when the page says "A member": a moderator can't judge a post for a business without that.
    const writer = await personFor(c.var.deps, (p.answer ?? p.question).authorId);
    return renderDesk(c, p.ref, <QuestionCasePage found={p} writer={writer} site={c.var.deps.config.siteUrl} csrf={csrfToken(c)} form={form} errors={errors} />, {
      shell: await shell(c, '/questions'),
      status: errors.length ? 422 : 200,
    });
  }

  const after = (c: Ctx, p: PostCase, what: keyof typeof DONE) => c.redirect(`/questions?done=${what}&k=${p.kind}&r=${(p.answer ?? p.question).publicId}`, 303);

  r.get('/questions/:kind/:id', only, async (c) => {
    const p = await found(c);
    return p ? casePage(c, p) : c.notFound();
  });

  r.post('/questions/:kind/:id/keep', only, async (c) => {
    const p = await found(c);
    if (!p) return c.notFound();
    return after(c, p, await keepPost(c.var.deps, c.var.staff!.memberId, p));
  });

  r.post('/questions/:kind/:id/remove', only, async (c) => {
    const p = await found(c);
    if (!p) return c.notFound();
    const body = await c.req.parseBody();
    const form = { reason: str(body, 'reason', 20), note: str(body, 'note', 3000) };
    const res = await removePost(c.var.deps, c.var.staff!.memberId, p, form);
    if (res.kind === 'invalid') return casePage(c, p, form, res.errors);
    return after(c, p, res.kind);
  });

  return r;
}
