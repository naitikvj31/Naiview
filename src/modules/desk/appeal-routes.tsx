/** Appeals (O03): review appeals for seniors and trust leads, and appeals against a lock or a ban for trust leads. */
import { Hono } from 'hono';
import { str } from '../../platform/forms';
import type { AppEnv, Ctx } from '../../platform/http/context';
import { csrfToken } from '../../platform/http/middleware';
import { renderDesk } from '../../views/desk';
import { notFound } from '../../views/errors';
import { listingsByIds } from '../catalog';
import { banAppealList, decideLockAppeal, LOCK_APPEAL, lockAppealByRef, lockAppealList, openBanAppealCount, openLockAppealCount } from '../identity';
import { openReviewAppealCount, reviewAppealList } from '../reviews';
import { namesOf, requireStaff } from '../staff';
import { type LockAnswerForm, LockAppealDeskPage, AppealsPage } from './appeal-views';
import { APPEALS, LOCK, PEOPLE, shell } from './shell';

const DONE: Record<string, string> = {
  decided: 'Appeal decided. They have your answer by email.',
  gone: 'Someone already decided that one.',
};

export function appealRoutes() {
  const r = new Hono<AppEnv>();
  const seen = requireStaff(APPEALS);
  const lockers = requireStaff(LOCK);

  r.get('/appeals', seen, async (c) => {
    const deps = c.var.deps;
    const show = c.req.query('show') === 'decided' ? 'decided' : 'open';
    const locksToo = LOCK.includes(c.var.staff!.role!);
    const me = c.var.staff!.memberId;
    const [reviews, locks, bans, nReviews, nLocks, nBans] = await Promise.all([
      reviewAppealList(deps.db, show),
      locksToo ? lockAppealList(deps.db, show) : [],
      locksToo ? banAppealList(deps.db, show) : [],
      openReviewAppealCount(deps.db),
      locksToo ? openLockAppealCount(deps.db) : 0,
      locksToo ? openBanAppealCount(deps.db) : 0,
    ]);
    const now = deps.now();
    const held = reviews.filter((a) => a.claimedBy && a.claimedUntil && a.claimedUntil >= now).map((a) => a.claimedBy!);
    const [listings, names] = await Promise.all([listingsByIds(deps.db, [...new Set(reviews.map((a) => a.listingId))]), namesOf(deps, [...new Set(held)])]);
    return renderDesk(
      c,
      'Appeals',
      <AppealsPage
        show={show}
        reviews={reviews}
        locks={locks}
        bans={bans}
        open={nReviews + nLocks + nBans}
        products={new Map(listings.map((l) => [l.id, l.name]))}
        names={names}
        me={me}
        now={now}
        csrf={csrfToken(c)}
        done={DONE[c.req.query('done') ?? '']}
      />,
      { shell: await shell(c, '/appeals') },
    );
  });

  const lockPage = async (c: Ctx, form: LockAnswerForm = { outcome: '', answer: '' }, errors: { field: string; message: string }[] = []) => {
    const deps = c.var.deps;
    const a = await lockAppealByRef(deps.db, c.req.param('id') ?? '');
    if (!a) return notFound(c);
    const names = await namesOf(deps, [a.lockedBy, a.decidedBy].filter((x): x is string => !!x));
    return renderDesk(
      c,
      a.ref,
      <LockAppealDeskPage
        a={a}
        names={names}
        me={c.var.staff!.memberId}
        now={deps.now()}
        form={form}
        errors={errors}
        canSeePeople={PEOPLE.includes(c.var.staff!.role!)}
        csrf={csrfToken(c)}
      />,
      { shell: await shell(c, '/appeals'), status: errors.length ? 422 : 200 },
    );
  };

  r.get('/appeals/:id', lockers, (c) => lockPage(c));

  r.post('/appeals/:id/decide', lockers, async (c) => {
    const form = await c.req.parseBody();
    const answer: LockAnswerForm = { outcome: str(form, 'outcome', 10), answer: str(form, 'answer', LOCK_APPEAL.answerMax * 4) };
    const res = await decideLockAppeal(c.var.deps, { publicId: c.req.param('id'), by: c.var.staff!.memberId, ...answer });
    if (res.kind === 'invalid') return lockPage(c, answer, res.errors);
    if (res.kind === 'own') return lockPage(c, answer, [{ field: 'outcome', message: 'You locked this account, so only another trust lead can keep it locked.' }]);
    return c.redirect(`/appeals?done=${res.kind === 'ok' ? 'decided' : 'gone'}`, 303);
  });

  return r;
}
