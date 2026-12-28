/** Where a review's writer answers the legal desk: a business's claim (L02) and a copyright notice (L03). */
import { Hono, type MiddlewareHandler } from 'hono';
import type { Db } from '../../platform/db/client';
import { bool, type FieldError, str } from '../../platform/forms';
import type { AppEnv, Ctx } from '../../platform/http/context';
import { csrfToken } from '../../platform/http/middleware';
import { notFound } from '../../views/errors';
import { render } from '../../views/render';
import { checkAnswer, checkCounter, LEGAL } from './legal-domain';
import { answerClaim, canAnswer, canCounter, type ClaimView, claimOf, type NoticeForWriter, noticeOf, sendCounter } from './legal-notices';
import { ClaimDonePage, ClaimPage, CounterDonePage, CounterPage } from './legal-notice-views';

export interface SafetyFeeds {
  /** Signed in, with an account in good standing. */
  member: MiddlewareHandler<AppEnv>;
  /** Who wrote a review, the product it is about, and whether it is up. */
  writerOf: (db: Db, publicId: string) => Promise<{ authorId: string; product: string; live: boolean } | null>;
}

const PUBLIC_ID = /^[0-9a-z]{8}$/;
const CLAIM_META = { title: 'Answer a claim about your review | NaiView', robots: 'noindex, nofollow' } as const;
const COUNTER_META = { title: 'Send a counter-notice | NaiView', robots: 'noindex, nofollow' } as const;
const LIMIT: FieldError = { field: 'answer', message: 'You’ve sent a lot of answers. Try again in an hour.' };

type Mine = { publicId: string; product: string; live: boolean };

export function legalNoticeRoutes(feeds: SafetyFeeds) {
  const r = new Hono<AppEnv>();

  /** Only the review's writer: to anyone else, these pages don't exist. */
  const mine = async (c: Ctx): Promise<Mine | null> => {
    const id = c.req.param('publicId') ?? '';
    const w = PUBLIC_ID.test(id) ? await feeds.writerOf(c.var.deps.db, id) : null;
    return w && w.authorId === c.var.viewer!.id ? { publicId: id, product: w.product, live: w.live } : null;
  };
  /** The case an email or a form names, as LR-021. */
  const caseIn = (c: Ctx) => c.req.query('case');

  const claimPage = (c: Ctx, m: Mine, claim: ClaimView, answer = '', errors: FieldError[] = [], status: 200 | 422 | 429 = 200) =>
    render(c, CLAIM_META, <ClaimPage product={m.product} publicId={m.publicId} claim={claim} answer={answer} errors={errors} csrf={csrfToken(c)} />, errors.length && status === 200 ? 422 : status);

  r.get('/account/reviews/:publicId/claim', feeds.member, async (c) => {
    const m = await mine(c);
    const claim = m ? await claimOf(c.var.deps.db, m.publicId, caseIn(c), c.var.deps.now()) : null;
    if (!m || !claim) return notFound(c);
    return canAnswer(claim, c.var.deps.now()) ? claimPage(c, m, claim) : render(c, CLAIM_META, <ClaimDonePage claim={claim} />);
  });

  r.post('/account/reviews/:publicId/claim', feeds.member, async (c) => {
    const deps = c.var.deps;
    const m = await mine(c);
    const claim = m ? await claimOf(deps.db, m.publicId, caseIn(c), deps.now()) : null;
    if (!m || !claim) return notFound(c);
    const done = () => c.redirect(`/account/reviews/${m.publicId}/claim?case=${claim.ref}`, 303);
    if (!canAnswer(claim, deps.now())) return done();
    const form = await c.req.parseBody();
    const answer = str(form, 'answer', LEGAL.answerMax * 2);
    const v = checkAnswer(answer);
    if (!v.ok) return claimPage(c, m, claim, answer, v.errors);
    const f = form.evidence;
    const res = await answerClaim(deps, c.var.viewer!.id, claim.id, v.value.answer, f instanceof File && f.size > 0 ? f : null);
    if (res.kind === 'file') return claimPage(c, m, claim, answer, [{ field: 'evidence', message: res.error }]);
    if (res.kind === 'limit') return claimPage(c, m, claim, answer, [LIMIT], 429);
    return done();
  });

  const counterPage = (c: Ctx, m: Mine, n: NoticeForWriter, o: { counter: string; confirm: boolean } = { counter: '', confirm: false }, errors: FieldError[] = [], status: 200 | 422 | 429 = 200) =>
    render(
      c,
      COUNTER_META,
      <CounterPage product={m.product} live={m.live} publicId={m.publicId} notice={n} counter={o.counter} confirm={o.confirm} errors={errors} csrf={csrfToken(c)} />,
      errors.length && status === 200 ? 422 : status,
    );

  r.get('/account/reviews/:publicId/counter-notice', feeds.member, async (c) => {
    const m = await mine(c);
    const n = m ? await noticeOf(c.var.deps, m.publicId, caseIn(c)) : null;
    if (!m || !n) return notFound(c);
    return canCounter(n) ? counterPage(c, m, n) : render(c, COUNTER_META, <CounterDonePage notice={n} />);
  });

  r.post('/account/reviews/:publicId/counter-notice', feeds.member, async (c) => {
    const deps = c.var.deps;
    const m = await mine(c);
    const n = m ? await noticeOf(deps, m.publicId, caseIn(c)) : null;
    if (!m || !n) return notFound(c);
    const done = () => c.redirect(`/account/reviews/${m.publicId}/counter-notice?case=${n.ref}`, 303);
    if (!canCounter(n)) return done();
    const form = await c.req.parseBody();
    const o = { counter: str(form, 'counter', LEGAL.answerMax * 2), confirm: bool(form, 'confirm') };
    const v = checkCounter(o);
    if (!v.ok) return counterPage(c, m, n, o, v.errors);
    const res = await sendCounter(deps, c.var.viewer!.id, n.requestId, v.value.counter);
    if (res.kind === 'limit') return counterPage(c, m, n, o, [{ ...LIMIT, field: 'counter' }], 429);
    return done();
  });

  return r;
}
