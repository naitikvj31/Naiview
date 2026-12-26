/** Legal requests (Y07): log one, decide it, and a second person approves anything that removes, hides or shares. */
import { Hono } from 'hono';
import type { FieldError } from '../../platform/forms';
import { str } from '../../platform/forms';
import type { AppEnv, Ctx } from '../../platform/http/context';
import { csrfToken } from '../../platform/http/middleware';
import { currentZone } from '../../platform/zone';
import { renderDesk } from '../../views/desk';
import { notFound } from '../../views/errors';
import { byPublicIds, releaseByOrder, removeByOrder, reviewRef, withholdByOrder } from '../reviews';
import { approveLegal, approveLift, askLift, checkDecide, checkLift, checkLog, type DecideForm, decideLegal, dropLift, type LiftForm, legalByNumber, legalCounts, legalList, legalQuarter, legalRef, type LogForm, logLegal, sendBackLegal } from '../safety';
import { requireStaff } from '../staff';
import { LegalFilePage, LegalRequestsPage, LogLegalPage } from './legal-views';
import { LEGAL_DESK, shell } from './shell';

const DONE: Record<string, string> = {
  logged: 'Request logged. Its deadline runs from when it arrived.',
  waiting: 'Saved. Someone else on the legal desk approves it. Nothing changes until they do.',
  answered: 'Saved. It’s answered.',
  removed: 'Approved. The reviews it names are down, with a note in their place.',
  hidden: 'Approved. The reviews it names are hidden from visitors in India.',
  recorded: 'Approved and recorded.',
  'sent-back': 'Sent back. It’s open again.',
  'lift-asked': 'Saved. Someone else on the legal desk approves lifting the hide. The reviews stay hidden until they do.',
  lifted: 'Lifted. The reviews show in India again.',
  'lift-dropped': 'Sent back. The reviews stay hidden in India.',
  same: 'You decided this one, so someone else approves it.',
  gone: 'Someone already changed that request.',
};

const EMPTY_LOG: LogForm = { kind: '', from: '', about: '', ask: '', received: '', reviews: '' };
const EMPTY_DECIDE: DecideForm = { decision: '', source: false, number: false, tell: true, gag: '', note: '' };

export function legalRoutes() {
  const r = new Hono<AppEnv>();
  const only = requireStaff(LEGAL_DESK);
  const back = (n: number, done: string) => `/legal-requests/${n}?done=${done}`;

  r.get('/legal-requests', only, async (c) => {
    const show = c.req.query('show') === 'answered' ? 'answered' : 'active';
    const [items, counts, quarter] = await Promise.all([legalList(c.var.deps, show), legalCounts(c.var.deps), legalQuarter(c.var.deps)]);
    return renderDesk(c, 'Legal requests', <LegalRequestsPage items={items} counts={counts} show={show} now={c.var.deps.now()} quarter={quarter} done={DONE[c.req.query('done') ?? '']} />, {
      shell: await shell(c, '/legal-requests'),
    });
  });

  const logPage = async (c: Ctx, form: LogForm, errors: FieldError[]) =>
    renderDesk(c, 'Log a request', <LogLegalPage form={form} errors={errors} csrf={csrfToken(c)} />, { shell: await shell(c, '/legal-requests'), status: errors.length ? 422 : 200 });

  r.get('/legal-requests/new', only, (c) => logPage(c, EMPTY_LOG, []));

  r.post('/legal-requests/new', only, async (c) => {
    const b = await c.req.parseBody();
    const form: LogForm = { kind: str(b, 'kind', 20), from: str(b, 'from', 800), about: str(b, 'about', 800), ask: str(b, 'ask', 1000), received: str(b, 'received', 40), reviews: str(b, 'reviews', 4000) };
    const v = checkLog(form, c.var.deps.now(), currentZone());
    if (!v.ok) return logPage(c, form, v.errors);
    const found = new Set((await byPublicIds(c.var.deps.db, v.value.reviews)).map((x) => x.publicId));
    const unknown = v.value.reviews.filter((id) => !found.has(id));
    if (unknown.length) return logPage(c, form, [{ field: 'reviews', message: `No review has the number ${unknown.map(reviewRef).join(', ')}. Check it and try again.` }]);
    const n = await logLegal(c.var.deps, c.var.staff!.memberId, v.value);
    return c.redirect(back(n, 'logged'), 303);
  });

  const num = (c: Ctx) => Number(c.req.param('n'));

  const filePage = async (c: Ctx, o: { form?: DecideForm; lift?: LiftForm; errors?: FieldError[] } = {}) => {
    const file = await legalByNumber(c.var.deps, num(c));
    if (!file) return notFound(c);
    const reviews = await byPublicIds(c.var.deps.db, file.x.reviewIds);
    return renderDesk(
      c,
      legalRef(file.x.number),
      <LegalFilePage
        file={file}
        reviews={reviews}
        me={c.var.staff!.memberId}
        now={c.var.deps.now()}
        csrf={csrfToken(c)}
        form={o.form ?? EMPTY_DECIDE}
        lift={o.lift ?? { source: false, note: '' }}
        errors={o.errors ?? []}
        done={DONE[c.req.query('done') ?? '']}
      />,
      { shell: await shell(c, '/legal-requests'), status: o.errors?.length ? 422 : 200 },
    );
  };

  r.get('/legal-requests/:n{[0-9]{1,9}}', only, (c) => filePage(c));

  r.post('/legal-requests/:n{[0-9]{1,9}}/decide', only, async (c) => {
    const file = await legalByNumber(c.var.deps, num(c));
    if (!file) return notFound(c);
    const b = await c.req.parseBody();
    const form: DecideForm = { decision: str(b, 'decision', 20), source: !!str(b, 'source', 5), number: !!str(b, 'number', 5), tell: !!str(b, 'tell', 5), gag: str(b, 'gag', 1500), note: str(b, 'note', 2500) };
    const v = checkDecide(form, file.x.kind, file.x.reviewIds.length);
    if (!v.ok) return filePage(c, { form, errors: v.errors });
    const res = await decideLegal(c.var.deps, c.var.staff!.memberId, num(c), v.value);
    return c.redirect(back(num(c), res), 303);
  });

  r.post('/legal-requests/:n{[0-9]{1,9}}/approve', only, async (c) => {
    const me = c.var.staff!.memberId;
    const res = await approveLegal(c.var.deps, me, num(c), (tx, x) =>
      x.decision === 'remove'
        ? removeByOrder(tx, me, x.reviewIds, { ref: x.ref, tell: x.tell }, x.now)
        : x.decision === 'hide_in'
          ? withholdByOrder(tx, me, x.reviewIds, { ref: x.ref, tell: x.tell, country: 'IN', authority: x.sender, received: x.receivedAt }, x.now)
          : Promise.resolve(0),
    );
    const done = res.kind === 'ok' ? (res.decision === 'remove' ? 'removed' : res.decision === 'hide_in' ? 'hidden' : 'recorded') : res.kind === 'same-person' ? 'same' : 'gone';
    return c.redirect(back(num(c), done), 303);
  });

  r.post('/legal-requests/:n{[0-9]{1,9}}/lift', only, async (c) => {
    const b = await c.req.parseBody();
    const lift: LiftForm = { source: !!str(b, 'lift_source', 5), note: str(b, 'lift_note', 2500) };
    const v = checkLift(lift);
    if (!v.ok) return filePage(c, { lift, errors: v.errors });
    const ok = await askLift(c.var.deps, c.var.staff!.memberId, num(c), v.value.note);
    return c.redirect(back(num(c), ok ? 'lift-asked' : 'gone'), 303);
  });

  r.post('/legal-requests/:n{[0-9]{1,9}}/lift/approve', only, async (c) => {
    const me = c.var.staff!.memberId;
    const res = await approveLift(c.var.deps, me, num(c), (tx, x) => releaseByOrder(tx, me, x.reviewIds, { ref: x.ref, tell: x.tell, country: 'IN' }, x.now));
    return c.redirect(back(num(c), res.kind === 'ok' ? 'lifted' : res.kind === 'same-person' ? 'same' : 'gone'), 303);
  });

  r.post('/legal-requests/:n{[0-9]{1,9}}/lift/send-back', only, async (c) => {
    const ok = await dropLift(c.var.deps, c.var.staff!.memberId, num(c));
    return c.redirect(back(num(c), ok ? 'lift-dropped' : 'gone'), 303);
  });

  r.post('/legal-requests/:n{[0-9]{1,9}}/send-back', only, async (c) => {
    const ok = await sendBackLegal(c.var.deps, c.var.staff!.memberId, num(c));
    return c.redirect(back(num(c), ok ? 'sent-back' : 'gone'), 303);
  });

  return r;
}
