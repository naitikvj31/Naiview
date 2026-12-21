/** The Trust desk's work (screens A03 and A04): the review queue, one review at a time, its proof file and the decision. */
import { Hono } from 'hono';
import { type FieldError, str } from '../../platform/forms';
import type { AppEnv, Ctx } from '../../platform/http/context';
import { csrfToken } from '../../platform/http/middleware';
import { type DeskShell, renderDesk } from '../../views/desk';
import { listingById, listingsByIds, needsOf } from '../catalog';
import { accountFacts } from '../identity';
import {
  decidedToday, decideReview, type Decider, type DecisionForm, type HeldReview, heldReview, isPublicId, openProof, previewDecision, putBack, queueCounts, queuePage, reviewRef,
  takeNext, takeReview,
} from '../reviews';
import { namesOf, requireStaff, ROLE_NAME, type StaffRole } from '../staff';
import { scoreReasons } from '../trust';
import { DecidePage, EMPTY_DECISION, NothingHere, QueuePage } from './views';

/** Support and admins sign in to the same desk but don't decide reviews (section 6). */
const DECIDERS: readonly StaffRole[] = ['moderator', 'senior_moderator', 'trust_lead'];

const decider = (c: Ctx): Decider => ({ id: c.var.staff!.memberId, senior: c.var.staff!.role !== 'moderator' });

function shell(c: Ctx, waiting: number | null): DeskShell {
  const s = c.var.staff!;
  return {
    name: s.name,
    initials: s.name.split(/\s+/).map((p) => [...p][0] ?? '').slice(0, 2).join('').toUpperCase(),
    roleName: ROLE_NAME[s.role!],
    canSwitch: s.roles.length > 1,
    nav: waiting === null ? [] : [{ title: 'Reviews and trust', items: [{ label: 'Review queue', href: '/reviews', icon: 'list', count: waiting }] }],
    current: '/reviews',
  };
}

/** What just happened, told once at the top of the queue. The address holds only a code, never text to show. */
const DONE: Record<string, (ref: string) => string> = {
  publish: (r) => `${r} is live.`,
  fix: (r) => `${r} went back to its writer with your request.`,
  reject: (r) => `${r} won’t be published. Its writer has the reason.`,
  back: (r) => `${r} is back in the queue.`,
  senior: (r) => `${r} is with the seniors, with your question.`,
  gone: (r) => `${r} is no longer yours. It was decided, or your 30 minutes ended.`,
  empty: () => 'Nothing is waiting. Well done.',
};

export function deskRoutes() {
  const r = new Hono<AppEnv>();
  const only = requireStaff(DECIDERS);
  const after = (c: Ctx, what: keyof typeof DONE, id = '') => c.redirect(`/reviews?done=${what}${id ? `&r=${id}` : ''}`, 303);

  r.get('/', requireStaff(), (c) => {
    if (DECIDERS.includes(c.var.staff!.role!)) return c.redirect('/reviews', 303);
    return renderDesk(c, 'Home', <NothingHere roleName={ROLE_NAME[c.var.staff!.role!]} />, { shell: shell(c, null) });
  });

  r.get('/reviews', only, async (c) => {
    const deps = c.var.deps;
    const who = decider(c);
    const now = deps.now();
    const [items, counts, today] = await Promise.all([queuePage(deps.db, who), queueCounts(deps.db, who, now), decidedToday(deps.db, who.id, now)]);
    const held = items.filter((i) => i.queue.claimedUntil && i.queue.claimedUntil >= now).map((i) => i.queue.claimedBy!);
    const [listings, names] = await Promise.all([listingsByIds(deps.db, [...new Set(items.map((i) => i.review.listingId))]), namesOf(deps, [...new Set(held)])]);
    const id = c.req.query('r') ?? '';
    const done = DONE[c.req.query('done') ?? '']?.(isPublicId(id) ? reviewRef(id) : 'That review');
    return renderDesk(
      c,
      'Review queue',
      <QueuePage items={items} counts={counts} today={today} products={new Map(listings.map((l) => [l.id, l.name]))} names={names} me={who.id} now={now} csrf={csrfToken(c)} done={done} />,
      { shell: shell(c, counts.waiting) },
    );
  });

  r.post('/reviews/next', only, async (c) => {
    const id = await takeNext(c.var.deps, decider(c));
    return id ? c.redirect(`/reviews/${id}`, 303) : after(c, 'empty');
  });

  r.post('/reviews/:id/take', only, async (c) => {
    const id = c.req.param('id');
    return (await takeReview(c.var.deps, decider(c), id)) ? c.redirect(`/reviews/${id}`, 303) : after(c, 'gone', id);
  });

  r.post('/reviews/:id/back', only, async (c) => {
    const id = c.req.param('id');
    return after(c, (await putBack(c.var.deps, decider(c), id)) ? 'back' : 'gone', id);
  });

  async function decidePage(c: Ctx, held: HeldReview, o: { form?: DecisionForm; errors?: FieldError[]; email?: { subject: string; text: string } | null; question?: string; questionError?: string } = {}) {
    const deps = c.var.deps;
    const who = decider(c);
    const { review } = held;
    const [listing, author, risks, counts, names] = await Promise.all([
      listingById(deps.db, review.listingId),
      accountFacts(deps, review.authorId),
      scoreReasons(deps.db, review.id),
      queueCounts(deps.db, who, deps.now()),
      namesOf(deps, [...held.decisions.map((d) => d.decidedBy), ...(held.queue.askedBy ? [held.queue.askedBy] : [])]),
    ]);
    const needs = listing ? await needsOf(deps.db, listing.primaryCategoryId) : [];
    return renderDesk(
      c,
      reviewRef(review.publicId),
      <DecidePage
        held={held}
        product={listing?.name ?? 'the product'}
        author={author}
        risks={risks}
        needs={needs}
        names={names}
        now={deps.now()}
        senior={who.senior}
        csrf={csrfToken(c)}
        form={o.form ?? EMPTY_DECISION}
        errors={o.errors ?? []}
        email={o.email ?? null}
        question={o.question ?? ''}
        questionError={o.questionError}
      />,
      { shell: shell(c, counts.waiting), status: o.errors?.length || o.questionError ? 422 : 200 },
    );
  }

  r.get('/reviews/:id', only, async (c) => {
    const id = c.req.param('id');
    if (!isPublicId(id)) return c.notFound();
    const held = await heldReview(c.var.deps, decider(c), id);
    return held ? decidePage(c, held) : after(c, 'gone', id);
  });

  r.get('/reviews/:id/proof', only, async (c) => {
    const file = await openProof(c.var.deps, decider(c), c.req.param('id'));
    if (!file) return c.text('This file is gone, or the review is no longer yours.', 404);
    // Shown, never saved: no download name, no cache, and the type we found in the bytes, not the one the sender claimed.
    return c.body(file.bytes, 200, { 'Content-Type': file.contentType, 'Content-Disposition': 'inline', 'Cache-Control': 'private, no-store' });
  });

  r.post('/reviews/:id/ask', only, async (c) => {
    const id = c.req.param('id');
    const who = decider(c);
    const held = await heldReview(c.var.deps, who, id);
    if (!held || who.senior) return after(c, 'gone', id);
    const question = str(await c.req.parseBody(), 'question', 600).trim();
    if (question.length < 10) return decidePage(c, held, { question, questionError: 'Say what you’re unsure about, in at least 10 characters.' });
    return after(c, (await putBack(c.var.deps, who, id, question)) ? 'senior' : 'gone', id);
  });

  r.post('/reviews/:id/decide', only, async (c) => {
    const deps = c.var.deps;
    const id = c.req.param('id');
    const who = decider(c);
    const body = await c.req.parseBody();
    const form: DecisionForm = {
      action: str(body, 'action', 10),
      proof: str(body, 'proof', 12),
      fixReason: str(body, 'fixReason', 30),
      rejectReason: str(body, 'rejectReason', 30),
      note: str(body, 'note', 3000),
      teamNote: str(body, 'teamNote', 3000),
    };
    const held = await heldReview(deps, who, id);
    if (!held) return after(c, 'gone', id);
    const listing = await listingById(deps.db, held.review.listingId);
    if (!listing) return c.notFound();
    if (str(body, 'intent', 10) !== 'send') {
      const { errors, email } = await previewDecision(deps, held, form, listing);
      // Publishing has nothing to preview: its email is always the same.
      if (errors.length || email) return decidePage(c, held, { form, errors, email });
    }
    const result = await decideReview(deps, who, id, form, listing.name);
    if (result.kind === 'invalid') return decidePage(c, held, { form, errors: result.errors });
    return after(c, result.kind === 'gone' ? 'gone' : result.action, id);
  });

  return r;
}
