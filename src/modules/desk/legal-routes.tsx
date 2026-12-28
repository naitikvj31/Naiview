/** Legal requests (Y07): log one, decide it, and a second person approves anything that removes, hides or shares. */
import { Hono } from 'hono';
import type { FieldError } from '../../platform/forms';
import { str } from '../../platform/forms';
import type { AppEnv, Ctx } from '../../platform/http/context';
import { csrfToken } from '../../platform/http/middleware';
import { currentZone } from '../../platform/zone';
import { renderDesk } from '../../views/desk';
import { notFound } from '../../views/errors';
import { byPublicIds, releaseByOrder, removeByOrder, removePart, restorePart, reviewRef, withholdByOrder } from '../reviews';
import {
  answerFile,
  approveLegal,
  approveLift,
  askLift,
  askReviewers,
  checkClaim,
  checkCourt,
  checkDecide,
  checkLift,
  checkLog,
  type DecideForm,
  decideLegal,
  dropLift,
  type LiftForm,
  legalByNumber,
  legalCounts,
  legalList,
  legalQuarter,
  legalRef,
  type LogForm,
  logLegal,
  putBack,
  recordCourt,
  sendBackLegal,
} from '../safety';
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
  asked: 'Sent. Each reviewer has 7 days to answer, and their answers show here.',
  nobody: 'None of the reviews it names is up, so there is nobody to ask.',
  'part-removed': 'Approved. The part it names now reads “Removed after a copyright notice.” The reviewer has an email on how to send a counter-notice.',
  'part-shared': 'Approved. An earlier copyright notice had already taken that part down, so it now stays down until both cases end. The reviewer has an email on how to send a counter-notice.',
  court: 'Recorded. The part stays down while the court has the case.',
  'put-back': 'Put back. The review shows the part again, and the reviewer has a notification.',
  'not-back': 'The review changed since, so nothing went back. The case is closed.',
  'put-held': 'This case is closed. Another copyright notice names the same part, so it stays down. The reviewer has a notification.',
  early: 'The claimant still has time to tell us about a court case. You can put it back once their date has passed.',
};

const APPROVED: Partial<Record<string, string>> = { remove: 'removed', hide_in: 'hidden' };

const EMPTY_LOG: LogForm = { kind: '', from: '', about: '', ask: '', received: '', reviews: '', part: '', claimant: '', claimantEmail: '', words: '' };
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
    const form: LogForm = {
      kind: str(b, 'kind', 20),
      from: str(b, 'from', 800),
      about: str(b, 'about', 800),
      ask: str(b, 'ask', 1000),
      received: str(b, 'received', 40),
      reviews: str(b, 'reviews', 4000),
      part: str(b, 'part', 20),
      claimant: str(b, 'claimant', 500),
      claimantEmail: str(b, 'claimantEmail', 320),
      words: str(b, 'words', 8000),
    };
    const v = checkLog(form, c.var.deps.now(), currentZone());
    if (!v.ok) return logPage(c, form, v.errors);
    const found = new Set((await byPublicIds(c.var.deps.db, v.value.reviews)).map((x) => x.publicId));
    const unknown = v.value.reviews.filter((id) => !found.has(id));
    if (unknown.length) return logPage(c, form, [{ field: 'reviews', message: `No review has the number ${unknown.map(reviewRef).join(', ')}. Check it and try again.` }]);
    const n = await logLegal(c.var.deps, c.var.staff!.memberId, v.value);
    return c.redirect(back(n, 'logged'), 303);
  });

  const num = (c: Ctx) => Number(c.req.param('n'));

  const filePage = async (c: Ctx, o: { form?: DecideForm; lift?: LiftForm; claim?: string; court?: string; errors?: FieldError[] } = {}) => {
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
        claim={o.claim ?? ''}
        court={o.court ?? ''}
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
    const res = await approveLegal(c.var.deps, me, num(c), async (tx, x) => {
      if (x.part) {
        const res = await removePart(tx, me, x.reviewIds[0]!, x.part, x.ref, x.now);
        return res === 'down' ? { changed: 0, down: true } : { changed: res ? 1 : 0, original: res?.original };
      }
      if (x.decision === 'remove') return { changed: await removeByOrder(tx, me, x.reviewIds, { ref: x.ref, tell: x.tell }, x.now) };
      if (x.decision === 'hide_in') return { changed: await withholdByOrder(tx, me, x.reviewIds, { ref: x.ref, tell: x.tell, country: 'IN', authority: x.sender, received: x.receivedAt }, x.now) };
      return { changed: 0 };
    });
    const done = res.kind === 'same-person' ? 'same' : res.kind === 'gone' ? 'gone' : res.part ? (res.removed ? 'part-removed' : res.shared ? 'part-shared' : 'recorded') : (APPROVED[res.decision] ?? 'recorded');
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

  // A business says a review is false: the writers of the reviews it names tell their side first (L02).
  r.post('/legal-requests/:n{[0-9]{1,9}}/ask', only, async (c) => {
    const file = await legalByNumber(c.var.deps, num(c));
    if (!file) return notFound(c);
    const claim = str(await c.req.parseBody(), 'claim', 4000);
    const v = checkClaim(claim);
    if (!v.ok) return filePage(c, { claim, errors: v.errors });
    const live = (await byPublicIds(c.var.deps.db, file.x.reviewIds)).filter((x) => x.status === 'published' || x.status === 'flagged').map((x) => x.publicId);
    const res = await askReviewers(c.var.deps, c.var.staff!.memberId, num(c), v.value.claim, live);
    return c.redirect(back(num(c), res === 'gone' ? 'gone' : res === 0 ? 'nobody' : 'asked'), 303);
  });

  // An attachment, never shown inline: a file someone sent must not run on the desk's own address.
  r.get('/legal-requests/:n{[0-9]{1,9}}/answers/:review{[0-9a-z]{8}}/file', only, async (c) => {
    const f = await answerFile(c.var.deps, c.var.staff!.memberId, num(c), c.req.param('review'));
    if (!f) return notFound(c);
    const ext = f.type === 'application/pdf' ? 'pdf' : f.type === 'image/png' ? 'png' : 'jpg';
    return c.body(f.bytes, 200, {
      'Content-Type': f.type,
      'Content-Disposition': `attachment; filename="${legalRef(num(c))}-${reviewRef(c.req.param('review'))}.${ext}"`,
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
    });
  });

  // After a counter-notice: the claimant showed a court case, so the part stays down.
  r.post('/legal-requests/:n{[0-9]{1,9}}/court', only, async (c) => {
    const court = str(await c.req.parseBody(), 'court', 800);
    const v = checkCourt(court);
    if (!v.ok) return filePage(c, { court, errors: v.errors });
    const ok = await recordCourt(c.var.deps, c.var.staff!.memberId, num(c), v.value.court);
    return c.redirect(back(num(c), ok ? 'court' : 'gone'), 303);
  });

  // No court case by the claimant's date: the part goes back up. Refused before that date.
  r.post('/legal-requests/:n{[0-9]{1,9}}/put-back', only, async (c) => {
    const me = c.var.staff!.memberId;
    const res = await putBack(c.var.deps, me, num(c), (tx, x) => restorePart(tx, me, x.reviewId, x.part, x.original, x.ref, x.now));
    return c.redirect(back(num(c), res.kind === 'ok' ? (res.held ? 'put-held' : res.restored ? 'put-back' : 'not-back') : res.kind), 303);
  });

  r.post('/legal-requests/:n{[0-9]{1,9}}/send-back', only, async (c) => {
    const ok = await sendBackLegal(c.var.deps, c.var.staff!.memberId, num(c));
    return c.redirect(back(num(c), ok ? 'sent-back' : 'gone'), 303);
  });

  return r;
}
