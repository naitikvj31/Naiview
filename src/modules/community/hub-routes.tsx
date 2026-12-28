/**
 * The community's pages. The hub, category and question pages read no cookies, so Cloudflare keeps copies; each post
 * clears them. Asking, answering and marking an answer happen on signed-in pages beside them.
 */
import { Hono } from 'hono';
import { bool, type FieldError, str } from '../../platform/forms';
import { type AppEnv, type Ctx, cachePublic, EDGE_TAG, withReaderZone } from '../../platform/http/context';
import { csrfToken } from '../../platform/http/middleware';
import { forbidden, notFound } from '../../views/errors';
import { absUrl, render } from '../../views/render';
import { allCategories, type CategoryRow, categoryBySlug, isListed, listingById, listingsByIds, listingsNamed, type NeedRow, needById, needsOf } from '../catalog';
import { recipientOf, requireViewer, withViewer } from '../identity';
import { liveReviewPairs } from '../reviews';
import { aboutOf, type CommunityFeeds, questionPath, topicStanding } from './about';
import {
  breadcrumbLd, COMMUNITY_PATH, communityDescription, communityPath, communityTitle, cut, hubDescription, hubTitle, INDEX, isNewAccount, isPostId, namesTyped, QA, qaPageLd, tallyVotes, topicDescription, topicPath, topicTitle,
} from './domain';
import { type AnswerForm, AskPage, type AskForm, AskWherePage, FollowPage, FollowsPage, hubCrumbs, type HubLine, HubPage, type Named, NO_ANSWER, NO_ASK, TakePartPage, TopicQuestionPage, VotePage } from './hub-views';
import { FOLLOW, followList, isFollowing, setFollow } from './follow';
import { mountReports, pageOf, postName, writerOf } from './posting';
import * as repo from './repo';
import { accept, answer, ask, vote } from './service';
import { type FollowKind, MAX_PRODUCTS } from './tables';

const PRIVATE = 'noindex, nofollow' as const;
const HOME = { name: 'Home', path: '/' };
const HUB = { name: 'Community', path: COMMUNITY_PATH };

export function hubRoutes(feeds: CommunityFeeds) {
  const r = new Hono<AppEnv>();
  const signedIn = [withViewer, requireViewer(), withReaderZone] as const;

  /** Each question's line: what it is about, and its page. */
  async function linesOf(c: Ctx, rows: Awaited<ReturnType<typeof repo.hubPage>>, categories: CategoryRow[]): Promise<HubLine[]> {
    const ls = new Map((await listingsByIds(c.var.deps.db, [...new Set(rows.flatMap((x) => x.q.listingId ?? []))])).map((l) => [l.id, l]));
    const cs = new Map(categories.map((x) => [x.id, x]));
    return rows.flatMap((x) => {
      const l = ls.get(x.q.listingId ?? '');
      if (l) return [{ ...x, about: l.name, path: questionPath(l.slug, x.q.publicId) }];
      const cat = cs.get(x.q.categoryId ?? '');
      return cat ? [{ ...x, about: cat.name, path: communityPath(x.q) }] : [];
    });
  }

  async function hub(c: Ctx, category: CategoryRow | null) {
    const db = c.var.deps.db;
    const base = category ? topicPath(category.slug) : COMMUNITY_PATH;
    const page = pageOf(c.req.query('page'));
    if (c.req.query('page') !== undefined && page === 1) return c.redirect(base, 301);
    const waiting = c.req.query('show') === 'unanswered';
    const needs = category ? await needsOf(db, category.id) : [];
    const need = needs.find((n) => n.slug === c.req.query('need')) ?? null;
    const filter = { categoryId: category?.id, needId: need?.id };
    const [categories, total, unanswered, rows] = await Promise.all([
      allCategories(db),
      repo.hubCount(db, filter),
      repo.hubCount(db, { ...filter, unanswered: true }),
      repo.hubPage(db, { ...filter, unanswered: waiting }, page, QA.perPage),
    ]);
    const pages = Math.max(1, Math.ceil((waiting ? unanswered : total) / QA.perPage));
    if (page > pages) return notFound(c);
    const plain = Object.keys(c.req.query()).every((k) => k === 'page');
    cachePublic(c, 300, [EDGE_TAG.community, EDGE_TAG.lists]);
    return render(
      c,
      {
        title: category ? topicTitle(category.name, page) : hubTitle(page),
        description: category ? topicDescription(category.listName, total) : hubDescription(total),
        canonical: absUrl(c, plain && page > 1 ? `${base}?page=${page}` : base),
        robots: plain && INDEX.topic(total - unanswered) ? 'index, follow' : 'noindex, follow',
        jsonLd: [breadcrumbLd(c.var.deps.config.siteUrl, [HOME, HUB, ...(category ? [{ name: category.name, path: base }] : [])])],
      },
      <HubPage
        category={category}
        needs={needs}
        need={need}
        categories={categories}
        items={await linesOf(c, rows, categories)}
        total={total}
        unanswered={unanswered}
        waiting={waiting}
        page={page}
        pages={pages}
      />,
    );
  }

  r.get(COMMUNITY_PATH, (c) => hub(c, null));

  r.get('/community/topics/:slug', async (c) => {
    const category = await categoryBySlug(c.var.deps.db, c.req.param('slug'));
    return category ? hub(c, category) : notFound(c);
  });

  // ---- Asking ----

  async function askPage(c: Ctx, category: CategoryRow, o: { form?: AskForm; errors?: FieldError[]; status?: 200 | 403 | 422 | 429 } = {}) {
    const v = c.var.viewer!;
    const deps = c.var.deps;
    const [needs, can] = await Promise.all([needsOf(deps.db, category.id), topicStanding(deps, feeds, v, category.id)]);
    return render(
      c,
      { title: 'Ask a question | NaiView', robots: PRIVATE },
      <AskPage category={category} needs={needs} can={can} mayHide={mayHide(c, can)} name={postName(v)} csrf={csrfToken(c)} form={o.form ?? NO_ASK} errors={o.errors ?? []} />,
      o.status ?? 200,
    );
  }

  const mayHide = (c: Ctx, can: Awaited<ReturnType<typeof topicStanding>>) => can.kind === 'member' && !can.own.length && !isNewAccount(c.var.viewer!.createdAt, c.var.deps.now());

  r.get('/community/ask', ...signedIn, async (c) => {
    const slug = c.req.query('category');
    const category = slug ? await categoryBySlug(c.var.deps.db, slug) : undefined;
    if (category) return askPage(c, category);
    return render(c, { title: 'Ask a question | NaiView', robots: PRIVATE }, <AskWherePage categories={await allCategories(c.var.deps.db)} />);
  });

  r.post('/community/ask', ...signedIn, async (c) => {
    const deps = c.var.deps;
    const v = c.var.viewer!;
    const category = await categoryBySlug(deps.db, c.req.query('category') ?? '');
    if (!category) return notFound(c);
    const can = await topicStanding(deps, feeds, v, category.id);
    if (can.kind !== 'member') return askPage(c, category, { status: 403 });
    const body = await c.req.parseBody();
    const form: AskForm = { question: str(body, 'question', 1000), details: str(body, 'details', 5000), need: str(body, 'need', 80), choices: str(body, 'choices', 1000), anonymous: bool(body, 'anonymous') };
    const need = form.need ? (await needsOf(deps.db, category.id)).find((n) => n.slug === form.need) : undefined;
    if (form.need && !need) return askPage(c, category, { form, errors: [{ field: 'need', message: 'Choose a need from the list.' }], status: 422 });
    const res = await ask(deps, { about: { category, needId: need?.id ?? null }, by: writerOf(v, { company: can.company, anonymous: form.anonymous, mayHide: mayHide(c, can) }), form, choices: form.choices });
    if (res.kind === 'invalid') return askPage(c, category, { form, errors: res.errors, status: 422 });
    if (res.kind === 'too_many') return askPage(c, category, { form, errors: [{ field: 'question', message: res.message }], status: 429 });
    return c.redirect(`${COMMUNITY_PATH}/${res.publicId}/answer?done=asked`, 303);
  });

  // ---- One question ----

  interface Topic {
    q: repo.QuestionRow;
    category: CategoryRow;
  }

  /** A live category question by its code. A product's question moves to the product's own page. */
  async function findTopic(c: Ctx, publicId: string | undefined, suffix = ''): Promise<Topic | Response> {
    const db = c.var.deps.db;
    const q = isPostId(publicId) ? await repo.questionByPublicId(db, publicId) : undefined;
    if (!q || q.status !== 'live') return notFound(c);
    if (q.listingId) {
      const l = await listingById(db, q.listingId);
      return l && isListed(l) && c.req.method === 'GET' ? c.redirect(`${questionPath(l.slug, q.publicId)}${suffix}`, 301) : notFound(c);
    }
    const about = await aboutOf(db, q);
    return about?.category ? { q, category: about.category } : notFound(c);
  }

  async function threadOf(c: Ctx, { q, category }: Topic) {
    const db = c.var.deps.db;
    const [answers, need, votes] = await Promise.all([repo.liveAnswersOf(db, q), q.needId ? needById(db, q.needId) : undefined, q.choices ? repo.voteCounts(db, q.id) : []]);
    const ids = [...new Set(answers.flatMap((a) => a.products))];
    const named = answers.filter((a) => a.products.length && !a.anonymous);
    const [products, reviewed] = await Promise.all([listingsByIds(db, ids), liveReviewPairs(db, ids, [...new Set(named.map((a) => a.authorId))])]);
    return {
      about: { name: category.listName, path: communityPath(q), list: topicPath(category.slug), listing: null, category },
      category,
      need: (need ?? null) as NeedRow | null,
      question: q,
      answers,
      // A product taken off NaiView since isn't linked any more.
      products: products.filter(isListed).map((l): Named => ({ id: l.id, name: l.name, slug: l.slug })),
      reviewed,
      tally: tallyVotes(q.choices?.length ?? 0, votes),
    };
  }

  /** "k3m9x2pq-which-billing-app-works-offline": the code finds it, and other words go to the right address. */
  r.get('/community/:ref', async (c) => {
    const ref = c.req.param('ref');
    if (ref.length > 8 && ref[8] !== '-') return notFound(c);
    const t = await findTopic(c, ref.slice(0, 8));
    if (t instanceof Response) return t;
    const { q, category } = t;
    const path = communityPath(q);
    if (`${COMMUNITY_PATH}/${ref}` !== path) return c.redirect(path, 301);
    const thread = await threadOf(c, t);
    const { answers } = thread;
    const site = c.var.deps.config.siteUrl;
    const ld = answers.map((a) => ({ text: a.body, at: a.createdAt, author: a.authorName, url: `${site}${path}#a-${a.publicId}` }));
    const accepted = answers.findIndex((a) => a.id === q.acceptedAnswerId);
    cachePublic(c, 300, [EDGE_TAG.question(q.id), EDGE_TAG.category(category.id), EDGE_TAG.lists]);
    return render(
      c,
      {
        title: communityTitle(q.body, category.name),
        description: communityDescription(category.listName, answers.length, answers[0]?.body ?? null),
        canonical: absUrl(c, path),
        robots: INDEX.question(answers.length) ? 'index, follow' : 'noindex, follow',
        ogType: 'article',
        jsonLd: [
          breadcrumbLd(site, [HOME, HUB, { name: category.name, path: topicPath(category.slug) }, { name: cut(q.body, 60), path }]),
          ...(answers.length
            ? [qaPageLd({ name: q.body, text: q.details ? `${q.body}\n\n${q.details}` : q.body, at: q.createdAt, author: q.authorName, url: `${site}${path}` }, ld, ld[accepted] ?? null)]
            : []),
        ],
      },
      <TopicQuestionPage {...thread} />,
    );
  });

  async function takePart(c: Ctx, t: Topic, o: { form?: AnswerForm; errors?: FieldError[]; status?: 200 | 403 | 422 | 429 } = {}) {
    const deps = c.var.deps;
    const v = c.var.viewer!;
    const [thread, can, mine] = await Promise.all([threadOf(c, t), topicStanding(deps, feeds, v, t.category.id), repo.answerBy(deps.db, t.q.id, v.id)]);
    const reported = await repo.reportedBy(deps.db, [t.q.id, ...thread.answers.map((a) => a.id)], v.id);
    return render(
      c,
      { title: 'Your part in this question | NaiView', robots: PRIVATE },
      <TakePartPage
        {...thread}
        can={can}
        viewerId={v.id}
        mine={mine}
        reported={reported}
        mayHide={mayHide(c, can)}
        name={postName(v)}
        csrf={csrfToken(c)}
        form={o.form ?? NO_ANSWER}
        errors={o.errors ?? []}
        done={await doneNote(c, t.q, mine, reported)}
      />,
      o.status ?? 200,
    );
  }

  /** The address holds only a code, and only the person it is about sees its words. */
  async function doneNote(c: Ctx, q: repo.QuestionRow, mine: repo.AnswerRow | undefined, reported: Set<string>): Promise<string | undefined> {
    const v = c.var.viewer!;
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

  r.get('/community/:id/answer', ...signedIn, async (c) => {
    const t = await findTopic(c, c.req.param('id'));
    return t instanceof Response ? t : takePart(c, t);
  });

  /** The listings an answer names, or what is wrong with the field. A person's own product needs their company beside their name. */
  async function namedProducts(c: Ctx, typed: string, can: { company: string | null; own: string[] }, category: CategoryRow): Promise<string[] | FieldError> {
    const names = namesTyped(typed);
    if (names.length > MAX_PRODUCTS) return { field: 'products', message: `Name ${MAX_PRODUCTS} products at most.` };
    const found = await listingsNamed(c.var.deps.db, names);
    const ids: string[] = [];
    for (const name of names) {
      const same = found.filter((l) => l.name.toLowerCase() === name.toLowerCase() || l.slug === name.toLowerCase());
      const l = same.find((x) => x.primaryCategoryId === category.id) ?? same[0];
      if (!l) return { field: 'products', message: `“${cut(name, 60)}” isn’t listed on NaiView. Check the spelling, or leave it out.` };
      if (can.own.includes(l.id) && !can.company) return { field: 'products', message: `You’re asking to join ${l.companyName}’s team, so you can’t name ${l.name} yet.` };
      if (!ids.includes(l.id)) ids.push(l.id);
    }
    return ids;
  }

  r.post('/community/:id/answer', ...signedIn, async (c) => {
    const t = await findTopic(c, c.req.param('id'));
    if (t instanceof Response) return t;
    const deps = c.var.deps;
    const v = c.var.viewer!;
    const can = await topicStanding(deps, feeds, v, t.category.id);
    if (can.kind !== 'member' && can.kind !== 'business') return takePart(c, t, { status: 403 });
    const body = await c.req.parseBody();
    const form: AnswerForm = { answer: str(body, 'answer', 5000), products: str(body, 'products', 500), anonymous: bool(body, 'anonymous') };
    const products = await namedProducts(c, form.products, can.kind === 'member' ? can : { company: can.company, own: [] }, t.category);
    if (!Array.isArray(products)) return takePart(c, t, { form, errors: [products], status: 422 });
    const by = writerOf(v, { company: can.company, anonymous: form.anonymous, mayHide: mayHide(c, can) });
    const res = await answer(deps, { question: t.q, by, vendorId: can.kind === 'business' ? can.vendorId : null, body: form.answer, products });
    if (res.kind === 'invalid') return takePart(c, t, { form, errors: res.errors, status: 422 });
    if (res.kind === 'too_many') return takePart(c, t, { form, errors: [{ field: 'answer', message: res.message }], status: 429 });
    return c.redirect(`${COMMUNITY_PATH}/${t.q.publicId}/answer${res.kind === 'ok' ? '?done=answered' : ''}`, 303);
  });

  r.post('/community/:id/accept', ...signedIn, async (c) => {
    const t = await findTopic(c, c.req.param('id'));
    if (t instanceof Response) return t;
    if (t.q.authorId !== c.var.viewer!.id) return forbidden(c);
    const id = str(await c.req.parseBody(), 'answer', 20);
    const res = isPostId(id) ? await accept(c.var.deps, t.q, c.var.viewer!.id, id) : 'gone';
    return c.redirect(`${COMMUNITY_PATH}/${t.q.publicId}/answer${res === 'gone' ? '' : '?done=accepted'}`, 303);
  });

  // ---- Voting ----

  async function votePage(c: Ctx, { q, category }: Topic, o: { errors?: FieldError[]; status?: 200 | 403 | 422 | 429 } = {}) {
    const v = c.var.viewer!;
    const [voted, why] = await Promise.all([repo.voteOf(c.var.deps.db, q.id, v.id), cannotVote(c, category)]);
    return render(
      c,
      { title: 'Vote in a poll | NaiView', robots: PRIVATE },
      <VotePage category={category} q={q} choices={q.choices!} path={communityPath(q)} voted={voted} why={why} csrf={csrfToken(c)} errors={o.errors ?? []} />,
      o.status ?? 200,
    );
  }

  async function cannotVote(c: Ctx, category: CategoryRow): Promise<string | null> {
    const v = c.var.viewer!;
    const can = await topicStanding(c.var.deps, feeds, v, category.id);
    if (can.kind === 'staff') return 'Staff accounts can’t vote.';
    if (can.kind !== 'member') return `${can.company} has a product in this category, so its people can’t vote here.`;
    // A poll is easy to fill with accounts made for it.
    return isNewAccount(v.createdAt, c.var.deps.now()) ? `You can vote once your account is ${QA.newDays} days old. You can answer the question now.` : null;
  }

  r.get('/community/:id/vote', ...signedIn, async (c) => {
    const t = await findTopic(c, c.req.param('id'));
    if (t instanceof Response) return t;
    return t.q.choices ? votePage(c, t) : notFound(c);
  });

  r.post('/community/:id/vote', ...signedIn, async (c) => {
    const t = await findTopic(c, c.req.param('id'));
    if (t instanceof Response) return t;
    if (!t.q.choices) return notFound(c);
    if (await cannotVote(c, t.category)) return votePage(c, t, { status: 403 });
    const picked = str(await c.req.parseBody(), 'choice', 5);
    if (!/^[0-4]$/.test(picked) || !t.q.choices[Number(picked)]) return votePage(c, t, { errors: [{ field: 'choice', message: 'Choose one.' }], status: 422 });
    const res = await vote(c.var.deps, t.q, c.var.viewer!.id, Number(picked));
    if (res === 'closed') return notFound(c);
    if (res === 'too_many') return votePage(c, t, { errors: [{ field: 'choice', message: 'That’s a lot of votes for one day. Try again tomorrow.' }], status: 429 });
    return c.redirect(`${COMMUNITY_PATH}/${t.q.publicId}/vote`, 303);
  });

  // ---- Following ----

  interface Target {
    kind: FollowKind;
    id: string;
    name: string;
    path: string;
    action: string;
    category: CategoryRow | null;
    own: boolean;
  }

  /** Any live question on a page that opens, a product's too. */
  async function questionTarget(c: Ctx): Promise<Target | null> {
    const id = c.req.param('id');
    const q = isPostId(id) ? await repo.questionByPublicId(c.var.deps.db, id) : undefined;
    const about = q?.status === 'live' ? await aboutOf(c.var.deps.db, q) : null;
    if (!q || !about || (about.listing && !isListed(about.listing))) return null;
    return { kind: 'question', id: q.id, name: q.body, path: about.path, action: `${COMMUNITY_PATH}/${q.publicId}/follow`, category: about.category, own: q.authorId === c.var.viewer!.id };
  }
  async function categoryTarget(c: Ctx): Promise<Target | null> {
    const cat = await categoryBySlug(c.var.deps.db, c.req.param('slug') ?? '');
    return cat ? { kind: 'category', id: cat.id, name: cat.name, path: topicPath(cat.slug), action: `${topicPath(cat.slug)}/follow`, category: cat, own: false } : null;
  }

  async function followPage(c: Ctx, t: Target, error?: string) {
    const deps = c.var.deps;
    const v = c.var.viewer!;
    const [following, to] = await Promise.all([isFollowing(deps.db, v.id, t.kind, t.id), recipientOf(deps, v.id)]);
    return render(
      c,
      { title: 'Follow | NaiView', robots: PRIVATE },
      <FollowPage category={t.category} what={t.kind} name={t.name} back={t.path} action={t.action} following={following} own={t.own} emails={to?.followEmails ?? false} csrf={csrfToken(c)} error={error} />,
      error ? 429 : 200,
    );
  }

  for (const [at, find] of [['/community/topics/:slug/follow', categoryTarget], ['/community/:id/follow', questionTarget]] as const) {
    r.get(at, ...signedIn, async (c) => {
      const t = await find(c);
      return t ? followPage(c, t) : notFound(c);
    });
    r.post(at, ...signedIn, async (c) => {
      const t = await find(c);
      if (!t) return notFound(c);
      const body = await c.req.parseBody();
      const on = bool(body, 'on');
      if (on && t.own) return followPage(c, t);
      const res = await setFollow(c.var.deps, c.var.viewer!.id, t.kind, t.id, on);
      if (res === 'full') return followPage(c, t, `You follow ${FOLLOW.most} questions and categories, the most one account can. Stop following one first.`);
      if (res === 'too_many') return followPage(c, t, 'That’s a lot of changes for one day. Try again tomorrow.');
      return c.redirect(str(body, 'from', 10) === 'list' ? '/account/follows' : t.action, 303);
    });
  }

  r.get('/account/follows', ...signedIn, async (c) =>
    render(c, { title: 'What you follow | NaiView', robots: PRIVATE }, <FollowsPage items={await followList(c.var.deps.db, c.var.viewer!.id)} csrf={csrfToken(c)} />));

  mountReports(r, '/community/:id', async (c, suffix) => {
    const t = await findTopic(c, c.req.param('id'), suffix);
    if (t instanceof Response) return t;
    const base = `${COMMUNITY_PATH}/${t.q.publicId}`;
    return { q: t.q, base, path: communityPath(t.q), done: `${base}/answer`, crumbs: (last) => hubCrumbs(t.category, last) };
  });

  return r;
}
