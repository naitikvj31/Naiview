/** The Trust desk's work (screens A03 to A06): the review queue, one review at a time with its proof file, and reports. */
import { Hono } from 'hono';
import { type FieldError, str } from '../../platform/forms';
import type { AppEnv, Ctx } from '../../platform/http/context';
import { csrfToken } from '../../platform/http/middleware';
import { renderDesk } from '../../views/desk';
import { listingById, listingsByIds, needsOf } from '../catalog';
import { accountFacts } from '../identity';
import {
  decideEdit, decidedToday, decideReport, decideReview, type DecisionForm, type HeldReview, heldReview, isPublicId, openCaseProof, openEditOf, openProof, previewDecision,
  previewReportDecision, putBack, queueCounts, queuePage, type ReportCase, reportCase, reportCases, reportCounts, type ReportShow, reviewRef, takeNext, takeReview, whoHears,
} from '../reviews';
import { namesOf, requireStaff } from '../staff';
import { scoreReasons } from '../trust';
import { catalogRoutes } from './catalog-routes';
import { homeRoutes } from './home-routes';
import { auditRoutes } from './audit-routes';
import { peopleRoutes } from './people-routes';
import { appealRoutes } from './appeal-routes';
import { banDeskRoutes } from './ban-routes';
import { teamRoutes } from './team-routes';
import { helpDeskRoutes } from './help-routes';
import { grievanceRoutes } from './grievance-routes';
import { disputeDeskRoutes } from './dispute-routes';
import { moveRoutes } from './move-routes';
import { agencyDeskRoutes } from './agency-routes';
import { sanctionRoutes } from './sanction-routes';
import { privacyDeskRoutes } from './privacy-routes';
import { legalRoutes } from './legal-routes';
import { noticeDeskRoutes } from './notice-routes';
import { newsDeskRoutes } from './news-routes';
import { supportDeskRoutes } from './support-routes';
import { linkBurstRoutes } from './link-routes';
import { scamRoutes } from './scam-routes';
import { securityReportRoutes } from './security-report-routes';
import { mapQuestionRoutes } from './map-routes';
import { clusterRoutes } from './cluster-routes';
import { trustRuleRoutes } from './rule-routes';
import { securityRoutes } from './security-routes';
import { adminRoutes } from './admin-routes';
import { accountRoutes } from './accounts-routes';
import { approvalRoutes } from './approvals-routes';
import { billingDeskRoutes } from './billing-routes';
import { awardRoutes } from './awards-routes';
import { emailRoutes } from './email-routes';
import { reliabilityRoutes } from './reliability-routes';
import { seoRoutes } from './seo-routes';
import { sourceRoutes } from './source-routes';
import { categoryRoutes } from './category-routes';
import { fixDeskRoutes } from './fix-routes';
import { changeDeskRoutes } from './change-routes';
import { logoDeskRoutes } from './logo-routes';
import { signInRuleRoutes } from './signin-rules';
import { statusDeskRoutes } from './status-routes';
import { bankRoutes } from './bank-routes';
import { questionDeskRoutes } from './question-routes';
import { salesRoutes } from './sales-routes';
import { DECIDERS, decider, shell } from './shell';
import { EMPTY_REPORT_FORM, ReportCasePage, type ReportFormValues, ReportsPage } from './report-views';
import { DecidePage, EditDecidePage, EMPTY_DECISION, QueuePage } from './views';

/** What just happened, told once at the top of the queue. The address holds only a code, never text to show. */
const DONE: Record<string, (ref: string) => string> = {
  publish: (r) => `${r} is live.`,
  fix: (r) => `${r} went back to its writer with your request.`,
  reject: (r) => `${r} won’t be published. Its writer has the reason.`,
  back: (r) => `${r} is back in the queue.`,
  senior: (r) => `${r} is with the seniors, with your question.`,
  gone: (r) => `${r} is no longer yours. It was decided, or your 30 minutes ended.`,
  edit_live: (r) => `The edit to ${r} is live. Its writer has an email.`,
  edit_kept: (r) => `${r} keeps its live version. The edit won’t be published.`,
  empty: () => 'Nothing is waiting. Well done.',
};

const REPORT_DONE: Record<string, (ref: string) => string> = {
  keep: (r) => `${r} stays up. Everyone who needs to know has an email.`,
  hide: (r) => `${r} is hidden. Its writer knows. Decide it within 3 working days.`,
  change: (r) => `${r} is hidden until its writer changes it.`,
  remove: (r) => `${r} is removed. A public note says why.`,
  gone: (r) => `${r} has no open reports left. Someone decided it.`,
};

const SHOW: readonly ReportShow[] = ['all', 'urgent', 'late', 'business'];

export function deskRoutes() {
  const r = new Hono<AppEnv>();
  const only = requireStaff(DECIDERS);
  const after = (c: Ctx, what: keyof typeof DONE, id = '') => c.redirect(`/reviews?done=${what}${id ? `&r=${id}` : ''}`, 303);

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
      { shell: await shell(c) },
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
    const [listing, author, risks, names] = await Promise.all([
      listingById(deps.db, review.listingId),
      accountFacts(deps, review.authorId),
      scoreReasons(deps.db, review.id),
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
      { shell: await shell(c), status: o.errors?.length || o.questionError ? 422 : 200 },
    );
  }

  r.get('/reviews/:id', only, async (c) => {
    const id = c.req.param('id');
    if (!isPublicId(id)) return c.notFound();
    const held = await heldReview(c.var.deps, decider(c), id);
    if (held?.queue.kind === 'edit') return editPage(c, held);
    return held ? decidePage(c, held) : after(c, 'gone', id);
  });

  async function editPage(c: Ctx, held: HeldReview) {
    const deps = c.var.deps;
    const [edit, listing, risks] = await Promise.all([openEditOf(deps.db, held.review.id), listingById(deps.db, held.review.listingId), scoreReasons(deps.db, held.review.id)]);
    if (!edit) return after(c, 'gone', held.review.publicId);
    const names = await namesOf(deps, held.queue.askedBy ? [held.queue.askedBy] : []);
    return renderDesk(
      c,
      `Edit to ${reviewRef(held.review.publicId)}`,
      <EditDecidePage held={held} edit={edit} product={listing?.name ?? 'the product'} company={listing?.companyName ?? 'the business'} risks={risks} names={names} now={deps.now()} csrf={csrfToken(c)} />,
      { shell: await shell(c) },
    );
  }

  r.post('/reviews/:id/edit-decide', only, async (c) => {
    const id = c.req.param('id');
    const action = str(await c.req.parseBody(), 'action', 10);
    if (action !== 'publish' && action !== 'reject') return after(c, 'gone', id);
    const done = await decideEdit(c.var.deps, decider(c), id, action);
    return after(c, done === 'published' ? 'edit_live' : done === 'rejected' ? 'edit_kept' : 'gone', id);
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

  // ---- Reports on live reviews (section 26) ---------------------------------------------------------

  const reportsDone = (c: Ctx, what: keyof typeof REPORT_DONE, id: string) => c.redirect(`/reports?done=${what}&r=${id}`, 303);

  r.get('/reports', only, async (c) => {
    const deps = c.var.deps;
    const who = decider(c);
    const now = deps.now();
    const show = SHOW.find((s) => s === c.req.query('show')) ?? 'all';
    const [cases, counts] = await Promise.all([reportCases(deps.db, who, show, now), reportCounts(deps.db, who, now)]);
    const listings = await listingsByIds(deps.db, [...new Set(cases.map((x) => x.listingId))]);
    const id = c.req.query('r') ?? '';
    const done = REPORT_DONE[c.req.query('done') ?? '']?.(isPublicId(id) ? reviewRef(id) : 'That review');
    return renderDesk(
      c,
      'Reports',
      <ReportsPage cases={cases} counts={counts} show={show} senior={who.senior} products={new Map(listings.map((l) => [l.id, l.name]))} now={now} done={done} />,
      { shell: await shell(c, '/reports') },
    );
  });

  async function casePage(c: Ctx, found: ReportCase, o: { form?: ReportFormValues; errors?: FieldError[]; emails?: { to: string; subject: string; text: string }[] } = {}) {
    const deps = c.var.deps;
    const listing = await listingById(deps.db, found.review.listingId);
    const named = { name: listing?.name ?? 'the product', slug: listing?.slug ?? '' };
    return renderDesk(
      c,
      reviewRef(found.review.publicId),
      <ReportCasePage
        found={found}
        product={named.name}
        now={deps.now()}
        csrf={csrfToken(c)}
        form={o.form ?? EMPTY_REPORT_FORM}
        errors={o.errors ?? []}
        heard={whoHears(deps, found, named)}
        emails={o.emails ?? []}
      />,
      { shell: await shell(c, '/reports'), status: o.errors?.length ? 422 : 200 },
    );
  }

  r.get('/reports/:id', only, async (c) => {
    const id = c.req.param('id');
    if (!isPublicId(id)) return c.notFound();
    const found = await reportCase(c.var.deps, decider(c), id);
    return found ? casePage(c, found) : reportsDone(c, 'gone', id);
  });

  r.get('/reports/:id/proof', only, async (c) => {
    const id = c.req.param('id');
    const file = isPublicId(id) ? await openCaseProof(c.var.deps, decider(c), id) : null;
    if (!file) return c.text('This file is gone, or the report was decided.', 404);
    return c.body(file.bytes, 200, { 'Content-Type': file.contentType, 'Content-Disposition': 'inline', 'Cache-Control': 'private, no-store' });
  });

  r.post('/reports/:id/decide', only, async (c) => {
    const deps = c.var.deps;
    const id = c.req.param('id');
    if (!isPublicId(id)) return c.notFound();
    const who = decider(c);
    const body = await c.req.parseBody();
    const values: ReportFormValues = {
      outcome: str(body, 'outcome', 10),
      changeReason: str(body, 'changeReason', 30),
      removeReason: str(body, 'removeReason', 30),
      part: str(body, 'part', 400),
      note: str(body, 'note', 3000),
      teamNote: str(body, 'teamNote', 3000),
      reason: '',
    };
    const form = {
      outcome: values.outcome,
      reason: values.outcome === 'change' ? values.changeReason : values.outcome === 'remove' ? values.removeReason : '',
      note: values.outcome === 'hide' ? values.part : values.note,
      teamNote: values.teamNote,
    };
    const found = await reportCase(deps, who, id);
    if (!found) return reportsDone(c, 'gone', id);
    const listing = await listingById(deps.db, found.review.listingId);
    if (!listing) return c.notFound();
    // Hiding takes the part it shows in place of the reason: its error belongs on that field.
    const onForm = (errors: FieldError[]) => errors.map((e) => (values.outcome === 'hide' && e.field === 'note' ? { ...e, field: 'part' } : e));
    if (str(body, 'intent', 10) !== 'send') {
      const { errors, emails } = await previewReportDecision(deps, found, form, listing);
      return casePage(c, found, { form: values, errors: onForm(errors), emails });
    }
    const result = await decideReport(deps, who, id, form, listing.name);
    if (result.kind === 'invalid') return casePage(c, found, { form: values, errors: onForm(result.errors) });
    return reportsDone(c, result.kind === 'gone' ? 'gone' : result.outcome, id);
  });

  r.route('/', homeRoutes());
  r.route('/', catalogRoutes());
  r.route('/', scamRoutes());
  r.route('/', securityReportRoutes());
  r.route('/', mapQuestionRoutes());
  r.route('/', clusterRoutes());
  r.route('/', trustRuleRoutes());
  r.route('/', signInRuleRoutes());
  r.route('/', securityRoutes());
  r.route('/', sourceRoutes());
  r.route('/', seoRoutes());
  r.route('/', emailRoutes());
  r.route('/', awardRoutes());
  r.route('/', approvalRoutes());
  r.route('/', billingDeskRoutes());
  r.route('/', accountRoutes());
  r.route('/', adminRoutes());
  r.route('/', categoryRoutes());
  r.route('/', bankRoutes());
  r.route('/', fixDeskRoutes());
  r.route('/', changeDeskRoutes());
  r.route('/', logoDeskRoutes());
  r.route('/', statusDeskRoutes());
  r.route('/', reliabilityRoutes());
  r.route('/', noticeDeskRoutes());
  r.route('/', newsDeskRoutes());
  r.route('/', linkBurstRoutes());
  r.route('/', grievanceRoutes());
  r.route('/', disputeDeskRoutes());
  r.route('/', legalRoutes());
  r.route('/', privacyDeskRoutes());
  r.route('/', moveRoutes());
  r.route('/', sanctionRoutes());
  r.route('/', agencyDeskRoutes());
  r.route('/', supportDeskRoutes());
  r.route('/', helpDeskRoutes());
  r.route('/', auditRoutes());
  r.route('/', teamRoutes());
  r.route('/', peopleRoutes());
  r.route('/', appealRoutes());
  r.route('/', banDeskRoutes());
  r.route('/', questionDeskRoutes());
  r.route('/', salesRoutes());
  return r;
}
