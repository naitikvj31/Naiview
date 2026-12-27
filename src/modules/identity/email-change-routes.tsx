/** Your account › Email (A09 to A12): ask for a new address, prove it with a code, and cancel from either side. */
import { Hono } from 'hono';
import { str } from '../../platform/forms';
import { type AppEnv, type Ctx, clientNetwork } from '../../platform/http/context';
import { csrfToken } from '../../platform/http/middleware';
import { render } from '../../views/render';
import { MSG } from './domain';
import * as ec from './email-change';
import { EmailCancelDone, EmailCancelEnded, EmailCancelPage, EmailChangePage } from './email-change-views';
import { forgetSession, requireViewer, setFlash } from './routes';
import { confirmationView, resendConfirmation } from './service';
import { steppedWithin, twoStepSince } from './two-step';
import { TWO_STEP } from './two-step-domain';
import { ConfirmPage } from './views';

const isId = (v: string) => /^[0-9a-f-]{36}$/.test(v);
const isToken = (v: string) => /^[0-9a-f-]{36}\.[0-9a-f]{32}$/.test(v);
const PAGE = { title: 'Change your email | NaiView', robots: 'noindex, nofollow' as const };

export function emailChangeRoutes() {
  const r = new Hono<AppEnv>();

  // With two-step sign-in on, a code to the new address isn't enough: a stolen session would have that too (section 58).
  const stepNeeded = async (c: Ctx): Promise<{ on: boolean; needed: boolean }> => {
    const on = !!(await twoStepSince(c.var.deps.db, c.var.viewer!.id));
    return { on, needed: on && !steppedWithin(c.var.viewer!, c.var.deps.now(), TWO_STEP.changeMinutes) };
  };
  const CHECK = '/account/two-step/check?do=email';

  const formPage = async (c: Ctx, p: { email?: string; error?: string } = {}, status: 200 | 422 | 429 = 200) => {
    const v = c.var.viewer!;
    const [pending, step] = await Promise.all([ec.pendingEmailChange(c.var.deps, v.id), stepNeeded(c)]);
    // A move already waiting can still be cancelled without it.
    if (!pending && step.needed) return c.redirect(CHECK, 303);
    return render(c, PAGE, <EmailChangePage current={v.emailMasked} pending={pending} twoStep={step.on} csrf={csrfToken(c)} {...p} />, status);
  };

  r.get('/account/email', requireViewer(), (c) => formPage(c));

  r.post('/account/email', requireViewer(), async (c) => {
    if ((await stepNeeded(c)).needed) return c.redirect(CHECK, 303);
    const raw = str(await c.req.parseBody(), 'email', 320);
    const started = await ec.startEmailChange(c.var.deps, c.var.viewer!, raw);
    if (started.kind === 'error') return formPage(c, { email: raw, error: started.message }, /codes in the last hour/.test(started.message) ? 429 : 422);
    return c.redirect(`/account/email/confirm/${started.id}`, 303);
  });

  const confirmPage = async (c: Ctx, id: string, p: { error?: string; info?: string } = {}, status: 200 | 410 | 422 | 429 = 200) => {
    const view = await confirmationView(c.var.deps, c.var.viewer!, id);
    if (!view || view.action !== 'email.change') return c.redirect('/account/email', 303);
    return render(
      c,
      { ...PAGE, title: 'Confirm your new email | NaiView' },
      <ConfirmPage
        about="Change your email"
        detail={`Move your account to ${view.masked}.`}
        why="The code goes to the new address, to prove it’s yours."
        masked={view.masked}
        action={`/account/email/confirm/${id}`}
        resendAction={`/account/email/confirm/${id}/resend`}
        cancelHref="/account#email"
        button={{ label: 'Confirm new email', icon: 'mail' }}
        resendAt={view.resendAt}
        note={`Nothing changes until you enter the code. Then the move waits ${ec.EMAIL_CHANGE.waitHours} hours, and your current address can cancel it. An address that already has a NaiView account can’t move to yours.`}
        csrf={csrfToken(c)}
        {...p}
      />,
      status,
    );
  };

  r.get('/account/email/confirm/:id', requireViewer(), (c) => (isId(c.req.param('id')) ? confirmPage(c, c.req.param('id')) : c.redirect('/account/email', 303)));

  r.post('/account/email/confirm/:id', requireViewer(), async (c) => {
    const id = c.req.param('id');
    if (!isId(id)) return c.redirect('/account/email', 303);
    const code = str(await c.req.parseBody(), 'code', 20).replace(/\D/g, '');
    if (code.length !== 6) return confirmPage(c, id, { error: 'Enter all 6 digits of the code.' }, 422);
    const where = { userAgent: c.req.header('user-agent') ?? '', country: clientNetwork(c).country };
    const result = await ec.confirmEmailChange(c.var.deps, c.var.viewer!, id, code, where);
    if (result.kind === 'opened') {
      setFlash(c, 'email_move_asked');
      return c.redirect('/account#email', 303);
    }
    if (result.kind === 'error') return formPage(c, { error: result.message }, 422);
    if (result.kind === 'gone' || result.kind === 'done') return c.redirect('/account/email', 303);
    return confirmPage(c, id, { error: result.message }, result.kind === 'wrong' ? 422 : 410);
  });

  r.post('/account/email/confirm/:id/resend', requireViewer(), async (c) => {
    const id = c.req.param('id');
    if (!isId(id)) return c.redirect('/account/email', 303);
    const sent = await resendConfirmation(c.var.deps, c.var.viewer!, id);
    if (sent.kind === 'gone') return c.redirect('/account/email', 303);
    const view = await confirmationView(c.var.deps, c.var.viewer!, id);
    if (sent.kind === 'error') return confirmPage(c, id, { info: sent.message }, 429);
    return confirmPage(c, id, { info: MSG.resent(view?.masked ?? '') });
  });

  r.post('/account/email/cancel', requireViewer(), async (c) => {
    setFlash(c, (await ec.cancelMyEmailChange(c.var.deps, c.var.viewer!.id)) ? 'email_move_cancelled' : 'email_move_none');
    return c.redirect('/account#email', 303);
  });

  // The link in A09, for whoever holds the old address. No sign-in: the signed link is the proof.
  r.get('/account/email/cancel/:token', async (c) => {
    const token = c.req.param('token');
    const change = isToken(token) ? await ec.changeForLink(c.var.deps, token) : null;
    if (!change) return render(c, { ...PAGE, title: 'This link no longer works | NaiView' }, <EmailCancelEnded />, 410);
    return render(c, { ...PAGE, title: 'Cancel the email change | NaiView' }, <EmailCancelPage token={token} newMasked={change.newMasked} dueAt={change.dueAt} csrf={csrfToken(c)} />);
  });

  r.post('/account/email/cancel/:token', async (c) => {
    const token = c.req.param('token');
    const done = isToken(token) ? await ec.cancelByLink(c.var.deps, token) : null;
    if (!done) return render(c, { ...PAGE, title: 'This link no longer works | NaiView' }, <EmailCancelEnded />, 410);
    if (c.var.viewer) forgetSession(c);
    return render(c, { ...PAGE, title: 'Change cancelled | NaiView' }, <EmailCancelDone signedOut={done.signedOut} />);
  });

  return r;
}
