/**
 * Questions and answers on product pages. The pages hold forms, so they are never cached, and they stay open to
 * search engines once they have something to read. Every check runs again on POST.
 */
import { Hono } from 'hono';
import { bool, type FieldError, str } from '../../platform/forms';
import type { AppEnv, Ctx } from '../../platform/http/context';
import { csrfToken } from '../../platform/http/middleware';
import { hostBelongsTo, safeNextPath } from '../../platform/text';
import { forbidden, notFound } from '../../views/errors';
import { absUrl, render } from '../../views/render';
import { isListed, isPublicListing, listingById, listingBySlug, type ListingRow, slugRedirect } from '../catalog';
import { recipientOf, requireViewer, withViewer } from '../identity';
import { liveReviewersOf } from '../reviews';
import { breadcrumbLd, cut, INDEX, isNewAccount, isPostId, listDescription, listTitle, NO_QUESTION, QA, qaPageLd, questionDescription, questionTitle } from './domain';
import * as repo from './repo';
import { type CommunityFeeds, ownListings, questionPath } from './about';
import { hubRoutes } from './hub-routes';
import { mountReports, pageOf, postName, writerOf } from './posting';
import { accept, answer, ask } from './service';
import { crumbs, QuestionPage, QuestionsPage, type Standing } from './views';

const signInFor = (path: string) => `/signin?as=member&next=${encodeURIComponent(safeNextPath(path))}`;

export function communityRoutes(feeds: CommunityFeeds) {
  const r = new Hono<AppEnv>();

  /** Old slugs and merged listings answer 301 to the current page; drafts are 404. Suspended ones open, read-only. */
  async function findListing(c: Ctx, suffix: string): Promise<ListingRow | Response> {
    const db = c.var.deps.db;
    const slug = c.req.param('slug') ?? '';
    const l = await listingBySlug(db, slug);
    if (!l) {
      const moved = await slugRedirect(db, slug);
      return moved && c.req.method === 'GET' ? c.redirect(`/products/${moved}${suffix}`, 301) : notFound(c);
    }
    if (l.state === 'merged' && l.mergedInto) {
      const target = await listingById(db, l.mergedInto);
      return target && isPublicListing(target) && c.req.method === 'GET' ? c.redirect(`/products/${target.slug}${suffix}`, 301) : notFound(c);
    }
    return isPublicListing(l) ? l : notFound(c);
  }

  /** A live question of this listing, from the address. */
  async function findQuestion(c: Ctx, suffix = ''): Promise<{ l: ListingRow; q: repo.QuestionRow } | Response> {
    const id = c.req.param('id');
    if (!isPostId(id)) return notFound(c);
    const found = await findListing(c, `/questions/${id}${suffix}`);
    if (found instanceof Response) return found;
    const q = await repo.questionByPublicId(c.var.deps.db, id);
    if (!q || q.status !== 'live') return notFound(c);
    if (q.listingId !== found.id) {
      const owner = q.listingId ? await listingById(c.var.deps.db, q.listingId) : undefined;
      return owner && isPublicListing(owner) && c.req.method === 'GET' ? c.redirect(`${questionPath(owner.slug, q.publicId)}${suffix}`, 301) : notFound(c);
    }
    return { l: found, q };
  }

  async function standing(c: Ctx, l: ListingRow): Promise<Standing> {
    const v = c.var.viewer;
    if (!isListed(l)) return { kind: 'closed' };
    if (!v) return { kind: 'guest' };
    if (v.kind !== 'member') return { kind: 'staff' };
    const deps = c.var.deps;
    if (await feeds.speaksFor(deps, v.id, l)) return { kind: 'business' };
    // Someone at the company, or on its team without a role that answers for it, is not a buyer here.
    if (hostBelongsTo(v.emailDomain, l.websiteDomain)) return { kind: 'insider', why: 'domain' };
    if (l.vendorId && (await feeds.teams(deps, v.id)).includes(l.vendorId)) return { kind: 'insider', why: 'team' };
    const own = await ownListings(deps, feeds, v);
    return { kind: 'member', mayHide: !own.team.length && !own.domain.length && !isNewAccount(v.createdAt, deps.now()) };
  }

  const crumbLd = (c: Ctx, l: ListingRow, extra: { name: string; path: string }[] = []) =>
    breadcrumbLd(c.var.deps.config.siteUrl, [
      { name: 'Home', path: '/' },
      { name: `${l.name} reviews`, path: `/products/${l.slug}/reviews` },
      { name: 'Questions', path: `/products/${l.slug}/questions` },
      ...extra,
    ]);

  async function listPage(c: Ctx, l: ListingRow, page: number, o: { form?: typeof NO_QUESTION; errors?: FieldError[]; status?: 200 | 403 | 422 | 429 } = {}) {
    const deps = c.var.deps;
    const v = c.var.viewer;
    const [{ items, total }, can] = await Promise.all([repo.questionsPage(deps.db, l.id, l.vendorId, page, QA.perPage), standing(c, l)]);
    const pages = Math.max(1, Math.ceil(total / QA.perPage));
    if (page > pages) return notFound(c);
    const path = `/products/${l.slug}/questions`;
    return render(
      c,
      {
        title: listTitle(l.name, page),
        description: listDescription(l.name, l.companyName, total),
        canonical: absUrl(c, page > 1 ? `${path}?page=${page}` : path),
        robots: isListed(l) && INDEX.list(total) ? 'index, follow' : 'noindex, follow',
        jsonLd: [crumbLd(c, l)],
      },
      <QuestionsPage
        listing={l}
        items={items}
        total={total}
        page={page}
        pages={pages}
        can={can}
        signIn={signInFor(path)}
        emailDomain={v?.emailDomain ?? ''}
        name={v ? postName(v) : ''}
        csrf={can.kind === 'member' ? csrfToken(c) : null}
        form={o.form ?? NO_QUESTION}
        errors={o.errors ?? []}
      />,
      o.status ?? 200,
    );
  }

  r.get('/products/:slug/questions', withViewer, async (c) => {
    const found = await findListing(c, '/questions');
    if (found instanceof Response) return found;
    const q = c.req.query('page');
    const page = pageOf(q);
    if (q !== undefined && page === 1) return c.redirect(`/products/${found.slug}/questions`, 301);
    return listPage(c, found, page);
  });

  r.post('/products/:slug/questions', withViewer, requireViewer(), async (c) => {
    const found = await findListing(c, '/questions');
    if (found instanceof Response) return found;
    const v = c.var.viewer!;
    const can = await standing(c, found);
    if (can.kind !== 'member') return listPage(c, found, 1, { status: 403 });
    const body = await c.req.parseBody();
    const form = { question: str(body, 'question', 1000), details: str(body, 'details', 5000), anonymous: bool(body, 'anonymous') };
    const res = await ask(c.var.deps, { about: { listing: found }, by: writerOf(v, { anonymous: form.anonymous, mayHide: can.mayHide }), form });
    if (res.kind === 'invalid') return listPage(c, found, 1, { form, errors: res.errors, status: 422 });
    if (res.kind === 'too_many') {
      return listPage(c, found, 1, { form, errors: [{ field: 'question', message: res.message }], status: 429 });
    }
    return c.redirect(`${questionPath(found.slug, res.publicId)}?done=asked`, 303);
  });

  async function questionPage(c: Ctx, l: ListingRow, q: repo.QuestionRow, o: { answer?: string; anonymous?: boolean; errors?: FieldError[]; status?: 200 | 403 | 422 | 429 } = {}) {
    const deps = c.var.deps;
    const v = c.var.viewer;
    const answers = await repo.liveAnswersOf(deps.db, q);
    const writers = [...new Set(answers.map((a) => a.authorId))];
    const [reviewed, can, mine, reported] = await Promise.all([
      liveReviewersOf(deps.db, l.id, v ? [...writers, v.id] : writers),
      standing(c, l),
      v ? repo.answerBy(deps.db, q.id, v.id) : Promise.resolve(undefined),
      v ? repo.reportedBy(deps.db, [q.id, ...answers.map((a) => a.id)], v.id) : Promise.resolve(new Set<string>()),
    ]);
    const done = await doneNote(c, q, mine, reported);
    const path = questionPath(l.slug, q.publicId);
    const site = deps.config.siteUrl;
    const accepted = answers.find((a) => a.id === q.acceptedAnswerId);
    const ld = answers.map((a) => ({ text: a.body, at: a.createdAt, author: a.authorName, url: `${site}${path}#a-${a.publicId}`, id: a.id }));
    const writes = (can.kind === 'member' || can.kind === 'business') && q.authorId !== v?.id && !mine;
    return render(
      c,
      {
        title: questionTitle(q.body, l.name),
        description: questionDescription(l.name, l.companyName, answers.length, (accepted ?? answers[0])?.body ?? null),
        canonical: absUrl(c, path),
        robots: isListed(l) && INDEX.question(answers.length) ? 'index, follow' : 'noindex, follow',
        ogType: 'article',
        jsonLd: [
          crumbLd(c, l, [{ name: cut(q.body, 60), path }]),
          ...(answers.length
            ? [qaPageLd({ name: q.body, text: q.details ? `${q.body}\n\n${q.details}` : q.body, at: q.createdAt, author: q.authorName, url: `${site}${path}` }, ld, ld.find((a) => a.id === accepted?.id) ?? null)]
            : []),
        ],
      },
      <QuestionPage
        listing={l}
        question={q}
        answers={answers}
        reviewed={reviewed}
        can={can}
        viewerId={v?.id ?? null}
        mine={mine}
        reported={reported}
        signIn={signInFor(path)}
        emailDomain={v?.emailDomain ?? ''}
        name={v ? postName(v) : ''}
        csrf={writes || (v?.id === q.authorId && answers.length > 0) ? csrfToken(c) : null}
        answer={o.answer ?? ''}
        anonymous={o.anonymous ?? false}
        errors={o.errors ?? []}
        done={done}
      />,
      o.status ?? 200,
    );
  }

  /** What just happened, told once. The address holds only a code, and only the person it is about sees its words. */
  async function doneNote(c: Ctx, q: repo.QuestionRow, mine: repo.AnswerRow | undefined, reported: Set<string>): Promise<string | undefined> {
    const v = c.var.viewer;
    if (!v) return undefined;
    const done = c.req.query('done');
    if (done === 'asked' && q.authorId === v.id) {
      const to = await recipientOf(c.var.deps, v.id);
      return to?.answerEmails ? 'Your question is up. We’ll email you when someone answers.' : 'Your question is up. Answers show here.';
    }
    if (done === 'answered' && mine?.status === 'live') return 'Your answer is up. Thanks for sharing what you know.';
    if (done === 'accepted' && q.authorId === v.id && q.acceptedAnswerId) return 'Thanks. That answer now shows first.';
    if (done === 'reported' && reported.size) return 'Thanks for the report. A moderator will look at it.';
    return undefined;
  }

  r.get('/products/:slug/questions/:id', withViewer, async (c) => {
    const t = await findQuestion(c);
    return t instanceof Response ? t : questionPage(c, t.l, t.q);
  });

  r.post('/products/:slug/questions/:id/answers', withViewer, requireViewer(), async (c) => {
    const t = await findQuestion(c);
    if (t instanceof Response) return t;
    const v = c.var.viewer!;
    const can = await standing(c, t.l);
    if (can.kind !== 'member' && can.kind !== 'business') return questionPage(c, t.l, t.q, { status: 403 });
    const body = await c.req.parseBody();
    const text = str(body, 'answer', 5000);
    const anonymous = bool(body, 'anonymous');
    const by = writerOf(v, { anonymous, mayHide: can.kind === 'member' && can.mayHide });
    const res = await answer(c.var.deps, { question: t.q, by, vendorId: can.kind === 'business' ? t.l.vendorId : null, body: text });
    const path = questionPath(t.l.slug, t.q.publicId);
    if (res.kind === 'invalid') return questionPage(c, t.l, t.q, { answer: text, anonymous, errors: res.errors, status: 422 });
    if (res.kind === 'too_many') {
      return questionPage(c, t.l, t.q, { answer: text, anonymous, errors: [{ field: 'answer', message: res.message }], status: 429 });
    }
    return c.redirect(res.kind === 'ok' ? `${path}?done=answered#a-${res.publicId}` : path, 303);
  });

  r.post('/products/:slug/questions/:id/accept', withViewer, requireViewer(), async (c) => {
    const t = await findQuestion(c);
    if (t instanceof Response) return t;
    if (t.q.authorId !== c.var.viewer!.id) return forbidden(c);
    const id = str(await c.req.parseBody(), 'answer', 20);
    const res = isPostId(id) ? await accept(c.var.deps, t.q, c.var.viewer!.id, id) : 'gone';
    const path = questionPath(t.l.slug, t.q.publicId);
    return c.redirect(res === 'gone' ? path : `${path}?done=accepted#a-${id}`, 303);
  });

  mountReports(r, '/products/:slug/questions/:id', async (c, suffix) => {
    const t = await findQuestion(c, suffix);
    if (t instanceof Response) return t;
    const path = questionPath(t.l.slug, t.q.publicId);
    return { q: t.q, base: path, path, done: path, crumbs: (last) => crumbs(t.l, last) };
  });
  r.route('/', hubRoutes(feeds));

  return r;
}
