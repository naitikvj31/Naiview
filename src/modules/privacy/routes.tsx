/** Your data and privacy: /account/privacy, its confirm step, copy downloads and "Keep my account". */
import { Hono } from 'hono';
import { str } from '../../platform/forms';
import type { AppEnv, Ctx } from '../../platform/http/context';
import { csrfToken } from '../../platform/http/middleware';
import { formatDate } from '../../platform/text';
import { notFound } from '../../views/errors';
import { render } from '../../views/render';
import { ConfirmPage, confirmationView, parseCode, requireViewer, resendConfirmation } from '../identity';
import { askPrivacy } from './asks';
import { askAsNominee, declineNominee, nameNominee, nomineeAskOf, readDecline, removeNominee, saveNomineeProof } from './nominees';
import { ASK, checkAsk, checkDelete, checkNominee, checkNomineeAsk, checkParts, DAY_MS, DELETION, NOMINEE, partList, partsOf, reviewsFate } from './domain';
import * as svc from './service';
import { freshForms, KeepPage, NomineeAskPage, NomineeDeclinePage, NomineeProofPage, NomineeSentPage, PrivacyPage, type PrivacyForms } from './views';

const PAGE = { title: 'Your data and privacy | NaiView', robots: 'noindex, nofollow' as const, tab: 'account' as const };
const CONFIRM = { title: 'Confirm it’s you | NaiView', robots: 'noindex, nofollow' as const, tab: 'account' as const };

const DONE: Record<string, string> = {
  copy: 'We’re getting your copy ready. We’ll email you when it is, within 24 hours.',
  delete: 'Your account is set to be deleted. We’ve emailed you the date.',
  kept: 'Your account is kept. Nothing was deleted.',
  asked: 'Request sent. We’ve emailed you its number.',
  nominee: 'Nominee saved. We’ve emailed them to say so.',
  nominee_removed: 'Nominee removed.',
  proof: 'Proof sent. We’ll answer within 30 days.',
};
const NOMINEE_PAGE = { title: 'Act as someone’s nominee | NaiView', robots: 'noindex, nofollow' as const };

async function privacyPage(c: Ctx, forms: PrivacyForms, status: 200 | 409 | 422 | 429 = 200) {
  const viewer = c.var.viewer!;
  const facts = await svc.privacyFacts(c.var.deps, viewer);
  const flash = DONE[c.req.query('done') ?? ''];
  c.header('Cache-Control', 'private, no-store');
  return render(c, PAGE, <PrivacyPage facts={facts} forms={forms} flash={status === 200 ? flash : undefined} csrf={csrfToken(c)} now={c.var.deps.now()} />, status);
}

/** The confirm page for one confirmation: what it allows, and the code box. */
async function confirmPage(c: Ctx, id: string, msg: { error?: string; info?: string } = {}, status: 200 | 410 | 422 | 429 = 200) {
  const viewer = c.var.viewer!;
  const view = await confirmationView(c.var.deps, viewer, id);
  if (!view) return c.redirect('/account/privacy', 303);
  const now = c.var.deps.now();
  const download = view.action === 'data.download';
  const fate = reviewsFate(view.detail.keepReviews === true, Number(view.detail.reviews) || 0);
  c.header('Cache-Control', 'private, no-store');
  return render(
    c,
    CONFIRM,
    <ConfirmPage
      about={download ? 'Download your data' : 'Delete your account'}
      detail={
        download
          ? `A ZIP file of your ${partList(partsOf(view.detail.parts))}. We email you when it’s ready.`
          : `Erased on ${formatDate(new Date(now.getTime() + DELETION.graceDays * DAY_MS))}.${fate ? ` ${fate}` : ''}`
      }
      masked={view.masked}
      action={`/account/privacy/confirm/${view.id}`}
      resendAction={`/account/privacy/confirm/${view.id}/resend`}
      cancelHref="/account/privacy"
      button={download ? { label: 'Request download', icon: 'download' } : { label: 'Delete my account', icon: 'trash', kind: 'danger' }}
      resendAt={view.resendAt}
      error={msg.error}
      info={msg.info}
      csrf={csrfToken(c)}
    />,
    status,
  );
}

const isId = (v: string) => /^[0-9a-f-]{36}$/.test(v);

export function privacyRoutes() {
  const r = new Hono<AppEnv>();

  r.get('/account/privacy', requireViewer('member', { evenLocked: true }), (c) => privacyPage(c, freshForms()));

  r.post('/account/privacy/download', requireViewer('member', { evenLocked: true }), async (c) => {
    const body = await c.req.parseBody({ all: true });
    const raw = body.part;
    const values = (Array.isArray(raw) ? raw : [raw]).filter((v): v is string => typeof v === 'string').slice(0, 10);
    const checked = checkParts(values);
    const forms = { ...freshForms(), parts: partsOf(values) };
    if (!checked.ok) return privacyPage(c, { ...forms, downloadErrors: checked.errors }, 422);
    const started = await svc.askForCopy(c.var.deps, c.var.viewer!, checked.parts);
    if (started.kind === 'error') return privacyPage(c, { ...forms, downloadNote: started.message }, 429);
    return c.redirect(`/account/privacy/confirm/${started.id}`, 303);
  });

  r.post('/account/privacy/delete', requireViewer('member', { evenLocked: true }), async (c) => {
    const viewer = c.var.viewer!;
    const body = await c.req.parseBody();
    const input = { keep: str(body, 'keep', 10), word: str(body, 'word', 40) };
    const facts = await svc.privacyFacts(c.var.deps, viewer);
    if (facts.deletion || facts.ownedAlone.length) return c.redirect('/account/privacy#delete', 303);
    const checked = checkDelete(input, facts.liveReviews);
    if (!checked.ok) return privacyPage(c, { ...freshForms(), ...input, deleteErrors: checked.errors }, 422);
    const started = await svc.askToDelete(c.var.deps, viewer, checked.keepReviews, facts.liveReviews);
    if (started.kind === 'error') return privacyPage(c, { ...freshForms(), ...input, deleteErrors: [{ field: 'word', message: started.message }] }, 429);
    return c.redirect(`/account/privacy/confirm/${started.id}`, 303);
  });

  r.post('/account/privacy/ask', requireViewer('member', { evenLocked: true }), async (c) => {
    const body = await c.req.parseBody();
    const input = { kind: str(body, 'kind', 20), body: str(body, 'body', ASK.bodyMax * 4) };
    const forms = { ...freshForms(), askKind: input.kind, askBody: input.body };
    const checked = checkAsk(input);
    if (!checked.ok) return privacyPage(c, { ...forms, askErrors: checked.errors }, 422);
    const asked = await askPrivacy(c.var.deps, c.var.viewer!, checked.value);
    if (asked.kind === 'error') return privacyPage(c, { ...forms, askNote: asked.message }, 429);
    return c.redirect('/account/privacy?done=asked#ask', 303);
  });

  r.post('/account/privacy/nominee', requireViewer('member', { evenLocked: true }), async (c) => {
    const body = await c.req.parseBody();
    const input = { name: str(body, 'nomineeName', NOMINEE.nameMax * 4), email: str(body, 'nomineeEmail', 320) };
    const forms = { ...freshForms(), nomineeName: input.name, nomineeEmail: input.email };
    const checked = checkNominee(input);
    if (!checked.ok) return privacyPage(c, { ...forms, nomineeErrors: checked.errors }, 422);
    const named = await nameNominee(c.var.deps, c.var.viewer!, checked.value);
    if (named.kind === 'error') return privacyPage(c, { ...forms, nomineeErrors: [{ field: named.field, message: named.message }] }, 422);
    return c.redirect('/account/privacy?done=nominee#nominee', 303);
  });

  r.post('/account/privacy/nominee/remove', requireViewer('member', { evenLocked: true }), async (c) => {
    await removeNominee(c.var.deps, c.var.viewer!);
    return c.redirect('/account/privacy?done=nominee_removed#nominee', 303);
  });

  r.get('/account/privacy/act-as-nominee', requireViewer('member'), (c) => {
    c.header('Cache-Control', 'private, no-store');
    return render(c, NOMINEE_PAGE, <NomineeAskPage email="" kind="" body="" errors={[]} csrf={csrfToken(c)} />);
  });

  r.post('/account/privacy/act-as-nominee', requireViewer('member'), async (c) => {
    const body = await c.req.parseBody();
    const input = { email: str(body, 'theirEmail', 320), kind: str(body, 'kind', 20), body: str(body, 'body', NOMINEE.bodyMax * 4) };
    c.header('Cache-Control', 'private, no-store');
    const checked = checkNomineeAsk(input);
    if (!checked.ok) return render(c, NOMINEE_PAGE, <NomineeAskPage {...input} errors={checked.errors} csrf={csrfToken(c)} />, 422);
    const asked = await askAsNominee(c.var.deps, c.var.viewer!, checked.value);
    if (asked.kind === 'limit') {
      return render(c, NOMINEE_PAGE, <NomineeAskPage {...input} errors={[{ field: 'theirEmail', message: `That’s ${NOMINEE.asksPerDay} requests today. You can send another tomorrow.` }]} csrf={csrfToken(c)} />, 429);
    }
    return render(c, NOMINEE_PAGE, <NomineeSentPage email={checked.value.email} />);
  });

  // From B07. The signed token is the only key, so the nominee needs no account to say no.
  const DECLINE = { title: 'Stop being a nominee | NaiView', robots: 'noindex, nofollow' as const };
  r.get('/privacy/nominee/decline', async (c) => {
    const token = c.req.query('t') ?? '';
    const found = await readDecline(c.var.deps, token);
    if (!found) return notFound(c);
    return render(c, DECLINE, <NomineeDeclinePage token={token} done={false} current={found.current} csrf={csrfToken(c)} />);
  });

  r.post('/privacy/nominee/decline', async (c) => {
    const token = str(await c.req.parseBody(), 't', 80);
    const found = await readDecline(c.var.deps, token);
    if (!found) return notFound(c);
    await declineNominee(c.var.deps, found.id);
    return render(c, DECLINE, <NomineeDeclinePage token="" done current={false} csrf="" />);
  });

  const proofPage = async (c: Ctx, error?: string) => {
    const a = await nomineeAskOf(c.var.deps.db, c.var.viewer!, c.req.param('ref') ?? '');
    if (!a) return notFound(c);
    c.header('Cache-Control', 'private, no-store');
    return render(
      c,
      { title: `Send proof for ${a.ref} | NaiView`, robots: 'noindex, nofollow', tab: 'account' },
      <NomineeProofPage ref={a.ref} kind={a.kind} proofAt={a.proofAt} answered={a.status === 'answered'} error={error} csrf={csrfToken(c)} />,
      error ? 422 : 200,
    );
  };

  r.get('/account/privacy/requests/:ref/proof', requireViewer('member'), (c) => proofPage(c));

  r.post('/account/privacy/requests/:ref/proof', requireViewer('member'), async (c) => {
    const file = (await c.req.parseBody()).proof;
    if (!(file instanceof File) || file.size === 0) return proofPage(c, 'Choose a file to send.');
    const why = await saveNomineeProof(c.var.deps, c.var.viewer!, c.req.param('ref'), file);
    if (why) return proofPage(c, why);
    return c.redirect('/account/privacy?done=proof#ask', 303);
  });

  r.get('/account/privacy/confirm/:id', requireViewer('member', { evenLocked: true }), (c) => {
    const id = c.req.param('id');
    return isId(id) ? confirmPage(c, id) : c.redirect('/account/privacy', 303);
  });

  r.post('/account/privacy/confirm/:id', requireViewer('member', { evenLocked: true }), async (c) => {
    const id = c.req.param('id');
    if (!isId(id)) return c.redirect('/account/privacy', 303);
    const view = await confirmationView(c.var.deps, c.var.viewer!, id);
    if (!view) return c.redirect('/account/privacy', 303);
    const code = parseCode(str(await c.req.parseBody(), 'code', 20));
    if (!code) return confirmPage(c, id, { error: 'Enter all 6 digits of the code.' }, 422);
    const result = await svc.confirm(c.var.deps, c.var.viewer!, id, code);
    if (result.kind === 'done') return c.redirect(view.action === 'data.download' ? '/account/privacy?done=copy#download' : '/account/privacy?done=delete', 303);
    if (result.kind === 'refused') return privacyPage(c, { ...freshForms(), downloadNote: result.message }, 409);
    if (result.kind === 'gone') return c.redirect('/account/privacy', 303);
    return confirmPage(c, id, { error: result.message }, result.kind === 'wrong' ? 422 : 410);
  });

  r.post('/account/privacy/confirm/:id/resend', requireViewer('member', { evenLocked: true }), async (c) => {
    const id = c.req.param('id');
    if (!isId(id)) return c.redirect('/account/privacy', 303);
    const sent = await resendConfirmation(c.var.deps, c.var.viewer!, id);
    if (sent.kind === 'gone') return c.redirect('/account/privacy', 303);
    if (sent.kind === 'error') return confirmPage(c, id, { info: sent.message }, 429);
    return confirmPage(c, id, { info: `New code sent to ${c.var.viewer!.emailMasked}. Use the newest code; older ones no longer work.` });
  });

  r.get('/account/privacy/copies/:id', requireViewer('member', { evenLocked: true }), async (c) => {
    const id = c.req.param('id');
    const copy = isId(id) ? await svc.readyCopy(c.var.deps, c.var.viewer!, id) : null;
    if (!copy) return c.redirect('/account/privacy#download', 303);
    const day = copy.createdAt.toISOString().slice(0, 10);
    return c.body(copy.bytes, 200, {
      'Content-Type': 'application/zip',
      'Content-Disposition': `attachment; filename="naiview-data-${day}.zip"`,
      'Cache-Control': 'private, no-store',
    });
  });

  r.get('/account/delete/cancel', requireViewer('member', { evenLocked: true }), (c) => {
    const at = c.var.viewer!.deleteAt;
    if (!at) return c.redirect('/account/privacy', 303);
    c.header('Cache-Control', 'private, no-store');
    return render(c, { title: 'Keep your account? | NaiView', robots: 'noindex, nofollow', tab: 'account' }, <KeepPage at={at} csrf={csrfToken(c)} />);
  });

  r.post('/account/delete/cancel', requireViewer('member', { evenLocked: true }), async (c) => {
    await svc.keepAccount(c.var.deps, c.var.viewer!);
    return c.redirect('/account/privacy?done=kept', 303);
  });

  return r;
}
