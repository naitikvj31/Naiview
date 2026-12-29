/** Privacy requests (B09, B10, B22): the desk answers each within 15 days, and the person gets the answer by email. */
import { Hono } from 'hono';
import { type FieldError, str } from '../../platform/forms';
import type { AppEnv, Ctx } from '../../platform/http/context';
import { csrfToken } from '../../platform/http/middleware';
import { charCount, tidyText } from '../../platform/text';
import { renderDesk } from '../../views/desk';
import { notFound } from '../../views/errors';
import { hitLimit } from '../../platform/store';
import { currentZone } from '../../platform/zone';
import { personFor } from '../identity';
import {
  answerAsk, answerNominee, approveEmailedDeletion, ASK, askByRef, askCounts, askList, checkEmailed, closeEmailed, type DeskAsk, logEmailed, type NomineeAct, nomineeProof, resendLink, turnDownEmailed,
} from '../privacy';
import { eraseForPrivacy, findForPrivacy, readAddress, SALES } from '../sales';
import { namesOf, requireStaff } from '../staff';
import { ownedAlone } from '../vendors';
import { EmailedAskPage, LogEmailedPage, type LogEmailedForm, PrivacyAskPage, PrivacyAsksPage, SalesContactPage } from './privacy-views';
import { PRIVACY_DESK, shell } from './shell';

const DONE: Record<string, string> = { sent: 'Answer sent. They have it by email.', gone: 'Someone already answered that one.', closed: 'Closed. We emailed nobody.', approved: 'Approved. They have the date by email, with a link to keep the account.' };
const STEP: Record<string, string> = {
  logged: 'Logged. We emailed a link to the account’s own address. Nothing happens until they confirm.',
  resent: 'New link sent. The older one no longer works.',
};
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const ACTS: NomineeAct[] = ['delete', 'copy', 'none'];

export function privacyDeskRoutes() {
  const r = new Hono<AppEnv>();
  const only = requireStaff(PRIVACY_DESK);

  r.get('/privacy-requests', only, async (c) => {
    const show = c.req.query('show') === 'answered' ? 'answered' : 'open';
    const [items, counts] = await Promise.all([askList(c.var.deps, show), askCounts(c.var.deps)]);
    return renderDesk(c, 'Privacy requests', <PrivacyAsksPage items={items} counts={counts} show={show} now={c.var.deps.now()} done={DONE[c.req.query('done') ?? '']} />, {
      shell: await shell(c, '/privacy-requests'),
    });
  });

  const logPage = async (c: Ctx, id: string, form: LogEmailedForm = { kind: '', received: '' }, o: { errors?: FieldError[]; problem?: string } = {}) => {
    const person = UUID.test(id) ? await personFor(c.var.deps, id) : null;
    if (!person) return notFound(c);
    return renderDesk(c, 'Log an emailed request', <LogEmailedPage person={person} form={form} errors={o.errors ?? []} problem={o.problem} csrf={csrfToken(c)} />, {
      shell: await shell(c, '/privacy-requests'),
      status: o.errors?.length || o.problem ? 422 : 200,
    });
  };

  // From a person's page: finding the account is limited and logged there.
  r.get('/privacy-requests/new', only, (c) => logPage(c, c.req.query('person') ?? ''));

  r.post('/privacy-requests/new', only, async (c) => {
    const body = await c.req.parseBody();
    const id = str(body, 'person', 36);
    const form = { kind: str(body, 'kind', 20), received: str(body, 'received', 40) };
    if (!UUID.test(id)) return notFound(c);
    const checked = checkEmailed(form, c.var.deps.now(), currentZone());
    if (!checked.ok) return logPage(c, id, form, { errors: checked.errors });
    const res = await logEmailed(c.var.deps, c.var.staff!.memberId, id, checked.value);
    if (res.kind === 'gone') return notFound(c);
    if (res.kind === 'refused') return logPage(c, id, form, { problem: res.message });
    return c.redirect(`/privacy-requests/${res.ref}?done=logged`, 303);
  });

  const emailedPage = async (c: Ctx, a: DeskAsk, o: { answer?: string; errors?: FieldError[]; problem?: string } = {}) => {
    const e = a.emailed!;
    const deps = c.var.deps;
    const [names, alone] = await Promise.all([
      namesOf(deps, [e.loggedBy, ...(e.answeredBy ? [e.answeredBy] : [])]),
      e.kind === 'emailed_delete' && a.status === 'open' ? ownedAlone(deps, e.userId) : [],
    ]);
    return renderDesk(
      c,
      a.ref,
      <EmailedAskPage
        a={a} e={e} names={names} me={c.var.staff!.memberId} ownedAlone={alone} now={deps.now()}
        answer={o.answer ?? ''} errors={o.errors ?? []} problem={o.problem} done={STEP[c.req.query('done') ?? '']} csrf={csrfToken(c)}
      />,
      { shell: await shell(c, '/privacy-requests'), status: o.errors?.length || o.problem ? 422 : 200 },
    );
  };

  const askPage = async (c: Ctx, o: { answer?: string; act?: string; errors?: FieldError[] } = {}) => {
    const a = await askByRef(c.var.deps, c.req.param('ref') ?? '');
    if (!a) return notFound(c);
    if (a.emailed) return emailedPage(c, a, o);
    return renderDesk(c, a.ref, <PrivacyAskPage a={a} now={c.var.deps.now()} answer={o.answer ?? ''} act={o.act ?? ''} errors={o.errors ?? []} csrf={csrfToken(c)} />, {
      shell: await shell(c, '/privacy-requests'),
      status: o.errors?.length ? 422 : 200,
    });
  };

  // Someone at a business we sell to may have no account, so their request starts from the address they wrote from.
  const salesPage = async (c: Ctx, o: Partial<Parameters<typeof SalesContactPage>[0]> = {}) =>
    renderDesk(c, 'Sales contacts', <SalesContactPage address={o.address ?? ''} errors={o.errors ?? []} found={o.found} erased={o.erased} csrf={csrfToken(c)} />, { shell: await shell(c, '/privacy-requests'), status: o.errors?.length ? 422 : 200 });
  r.get('/privacy-requests/sales-contact', only, (c) => salesPage(c));

  r.post('/privacy-requests/sales-contact', only, async (c) => {
    const deps = c.var.deps;
    const body = await c.req.parseBody();
    const typed = str(body, 'address', 300);
    const a = readAddress(typed);
    if (!a) return salesPage(c, { address: typed, errors: [{ field: 'address', message: 'Enter an email address, or a phone number that starts with + and the country code.' }] });
    const by = c.var.staff!.memberId;
    if (!(await hitLimit(deps.db, `sales-privacy:${by}`, SALES.showsPerHour, 3600, deps.now())).ok) return c.text('Too many lookups this hour. Try again later.', 429);
    if (str(body, 'do', 10) === 'delete') return salesPage(c, { erased: await eraseForPrivacy(deps, by, a) });
    return salesPage(c, { address: typed, found: await findForPrivacy(deps, by, a) });
  });

  r.get('/privacy-requests/:ref', only, (c) => askPage(c));

  r.post('/privacy-requests/:ref/answer', only, async (c) => {
    const body = await c.req.parseBody();
    const answer = tidyText(str(body, 'answer', ASK.answerMax * 4));
    const act = str(body, 'act', 10);
    const a = await askByRef(c.var.deps, c.req.param('ref'));
    if (!a) return notFound(c);
    const errors: FieldError[] = [];
    if (a.nominee && !ACTS.includes(act as NomineeAct)) errors.push({ field: 'act', message: 'Choose what you did.' });
    const n = charCount(answer);
    if (n < ASK.answerMin || n > ASK.answerMax) errors.push({ field: 'answer', message: `Use ${ASK.answerMin} to ${ASK.answerMax} characters.` });
    if (errors.length) return askPage(c, { answer, act, errors });
    if (a.emailed) {
      const res = await turnDownEmailed(c.var.deps, c.var.staff!.memberId, a.ref, answer);
      return c.redirect(`/privacy-requests?done=${res.kind === 'ok' ? 'sent' : 'gone'}`, 303);
    }
    if (!a.nominee) {
      const ok = await answerAsk(c.var.deps, c.var.staff!.memberId, a.ref, answer);
      return c.redirect(`/privacy-requests?done=${ok ? 'sent' : 'gone'}`, 303);
    }
    const done = await answerNominee(c.var.deps, c.var.staff!.memberId, a.ref, act as NomineeAct, answer);
    if (done.kind === 'error') return askPage(c, { answer, act, errors: [{ field: 'act', message: done.message }] });
    return c.redirect(`/privacy-requests?done=${done.kind}`, 303);
  });

  /** A step on an emailed request: back to its page with the reason when it can't be done. */
  const step = (run: typeof resendLink, done: (ref: string) => string) => async (c: Ctx) => {
    const a = await askByRef(c.var.deps, c.req.param('ref') ?? '');
    if (!a?.emailed) return notFound(c);
    const res = await run(c.var.deps, c.var.staff!.memberId, a.ref);
    if (res.kind === 'refused') return emailedPage(c, a, { problem: res.message });
    return c.redirect(res.kind === 'ok' ? done(a.ref) : '/privacy-requests?done=gone', 303);
  };
  r.post('/privacy-requests/:ref/resend', only, step(resendLink, (ref) => `/privacy-requests/${ref}?done=resent`));
  r.post('/privacy-requests/:ref/approve', only, step(approveEmailedDeletion, () => '/privacy-requests?done=approved'));
  r.post('/privacy-requests/:ref/close', only, step(closeEmailed, () => '/privacy-requests?done=closed'));

  // An attachment, never shown inline: a file someone sent must not run on the desk's own address.
  r.get('/privacy-requests/:ref/proof', only, async (c) => {
    const proof = await nomineeProof(c.var.deps, c.var.staff!.memberId, c.req.param('ref'));
    if (!proof) return notFound(c);
    const ext = proof.type === 'application/pdf' ? 'pdf' : proof.type === 'image/png' ? 'png' : 'jpg';
    return c.body(proof.bytes, 200, {
      'Content-Type': proof.type,
      'Content-Disposition': `attachment; filename="proof-${c.req.param('ref')}.${ext}"`,
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
    });
  });

  return r;
}
