/** Password sign-in, reset links and Your account › Password (section 43). */
import { Hono } from 'hono';
import { str } from '../../platform/forms';
import { type AppEnv, type Ctx, clientIp, clientNetwork, ipPrefix } from '../../platform/http/context';
import { csrfToken } from '../../platform/http/middleware';
import { HUMAN, humanNeeded } from '../../platform/human';
import { hitLimit } from '../../platform/store';
import { maskEmail, normalizeEmail, safeNextPath } from '../../platform/text';
import type { HumanAsk } from '../../views/ui';
import { render } from '../../views/render';
import { type Audience, MSG, PASSWORD, PW_MSG } from './domain';
import { ForgotPage, PasswordPage, PasswordSignInPage, ResetDone, ResetEnded, ResetPage } from './password-views';
import * as pw from './passwords';
import { finishSignIn, forgetSession, requireViewer, setFlash } from './routes';
import { confirmationView, resendConfirmation, useConfirmation } from './service';
import { ConfirmPage } from './views';

const AUTH = { robots: 'noindex, nofollow' as const, area: 'bare' as const };
/** Long enough for any real password; anything longer is wrong without the work of checking it. */
const MAX_FIELD = 1024;
const isId = (v: string) => /^[0-9a-f-]{36}$/.test(v);
const where = (c: Ctx): pw.Where => ({ userAgent: c.req.header('user-agent') ?? '', country: clientNetwork(c).country });

/** Asks for the person check when one is due; returns the page to show instead, or null to go on. */
async function personCheck(c: Ctx, due: boolean, token: string, show: (human: HumanAsk) => Response | Promise<Response>): Promise<Response | null> {
  const human = c.var.deps.human;
  if (!human || !due) return null;
  c.set('humanCheck', true);
  if (!token) return show({ siteKey: human.siteKey });
  if (!(await human.verify(token, clientIp(c)))) return show({ siteKey: human.siteKey, error: MSG.humanFailed });
  return null;
}

export function passwordRoutes() {
  const r = new Hono<AppEnv>();

  r.get('/signin/password', (c) => {
    const audience: Audience = c.req.query('as') === 'business' ? 'business' : 'member';
    const next = safeNextPath(c.req.query('next'), '') || null;
    if (c.var.viewer && c.var.viewer.state !== 'pending_details') return c.redirect(next ?? '/account', 303);
    return render(c, { ...AUTH, title: 'Sign in with a password | NaiView' }, <PasswordSignInPage audience={audience} next={next} csrf={csrfToken(c)} />);
  });

  r.post('/signin/password', async (c) => {
    const deps = c.var.deps;
    const body = await c.req.parseBody();
    const audience: Audience = str(body, 'as', 20) === 'business' ? 'business' : 'member';
    const next = safeNextPath(str(body, 'next', 600), '') || null;
    const raw = str(body, 'email', 320);
    const password = str(body, 'password', MAX_FIELD);
    const show = (p: { emailError?: string; error?: string; info?: string; human?: HumanAsk }, status: 422 | 423 | 429 = 422) =>
      render(c, { ...AUTH, title: 'Sign in with a password | NaiView' }, <PasswordSignInPage audience={audience} next={next} email={raw} csrf={csrfToken(c)} {...p} />, status);

    const email = normalizeEmail(raw);
    if (!email) return show({ emailError: raw.trim() ? MSG.emailBad : MSG.emailEmpty });
    if (!password) return show({ error: 'Enter your password.' });
    // Each check costs real work, so a flood from one network stops before any of it.
    const ip = clientIp(c);
    const net = await hitLimit(deps.db, `pw-try-net:${await deps.keys.hash('ip-prefix', ipPrefix(ip))}`, PASSWORD.triesPerNetwork, 900, deps.now());
    if (!net.ok) return show({ info: PW_MSG.networkLimit(Math.ceil(net.retryAfterSec / 60)) }, 429);
    const due = deps.human ? (await pw.needsHumanForPassword(deps, email)) || (await humanNeeded(deps, 'signin-password', ip)) : false;
    const asked = await personCheck(c, due, str(body, HUMAN.field, 2048), (human) => show({ human }));
    if (asked) return asked;

    const result = await pw.signInWithPassword(deps, { email, password, ...where(c) });
    if (result.kind !== 'ok') return result.kind === 'paused' ? show({ info: result.message }, 423) : show({ error: result.message });
    await c.var.later(pw.checkSignInLeak(deps, result.userId, password, result.setAt).catch((err) => deps.log('warn', 'sign-in leak check failed', { error: String(err) })));
    return finishSignIn(c, { userId: result.userId, needsDetails: result.needsDetails, nextPath: next, audience }, { method: 'password' });
  });

  r.get('/signin/forgot', (c) => render(c, { ...AUTH, title: 'Reset your password | NaiView' }, <ForgotPage csrf={csrfToken(c)} />));

  r.post('/signin/forgot', async (c) => {
    const deps = c.var.deps;
    const body = await c.req.parseBody();
    const raw = str(body, 'email', 320);
    const show = (p: { error?: string; human?: HumanAsk }, status: 422 | 429 = 422) => render(c, { ...AUTH, title: 'Reset your password | NaiView' }, <ForgotPage email={raw} csrf={csrfToken(c)} {...p} />, status);
    const email = normalizeEmail(raw);
    if (!email) return show({ error: raw.trim() ? MSG.emailBad : MSG.emailEmpty });
    const ip = clientIp(c);
    const asked = await personCheck(c, deps.human ? await humanNeeded(deps, 'password-reset', ip) : false, str(body, HUMAN.field, 2048), (human) => show({ human }));
    if (asked) return asked;
    const sent = await pw.requestPasswordReset(deps, { email, network: ipPrefix(ip) });
    if (sent.kind === 'error') return show({ error: sent.message }, 429);
    return render(c, { ...AUTH, title: 'Check your email | NaiView' }, <ForgotPage sentTo={maskEmail(email)} csrf="" />);
  });

  // The token is the only key, and only its hash is stored. Opening the link changes nothing; saving uses it up.
  r.get('/signin/reset/:token', async (c) => {
    const found = await pw.resetFor(c.var.deps, c.req.param('token'));
    if (!found) return render(c, { ...AUTH, title: 'Link stopped working | NaiView' }, <ResetEnded />, 410);
    return render(c, { ...AUTH, title: 'Choose a new password | NaiView' }, <ResetPage token={c.req.param('token')} masked={found.masked} csrf={csrfToken(c)} />);
  });

  r.post('/signin/reset/:token', async (c) => {
    const token = c.req.param('token');
    const password = str(await c.req.parseBody(), 'password', MAX_FIELD);
    const result = await pw.resetPassword(c.var.deps, token, { password, ...where(c) });
    if (result.kind === 'gone') return render(c, { ...AUTH, title: 'Link stopped working | NaiView' }, <ResetEnded />, 410);
    if (result.kind === 'error') {
      const found = await pw.resetFor(c.var.deps, token);
      if (!found) return render(c, { ...AUTH, title: 'Link stopped working | NaiView' }, <ResetEnded />, 410);
      return render(c, { ...AUTH, title: 'Choose a new password | NaiView' }, <ResetPage token={token} masked={found.masked} error={result.message} csrf={csrfToken(c)} />, 422);
    }
    // Every session ended, this browser's included.
    forgetSession(c);
    return render(c, { ...AUTH, title: 'Password changed | NaiView' }, <ResetDone signedOut={result.signedOut} />);
  });

  const page = async (c: Ctx, p: { errors?: { field: string; message: string }[]; removeError?: string } = {}, status: 200 | 422 | 429 = 200) =>
    render(c, { title: 'Password | NaiView', robots: 'noindex, nofollow', tab: 'account' }, <PasswordPage {...await pw.passwordFacts(c.var.deps, c.var.viewer!.id)} errors={p.errors ?? []} removeError={p.removeError} csrf={csrfToken(c)} />, status);

  r.get('/account/password', requireViewer(), (c) => page(c));

  r.post('/account/password/add', requireViewer(), async (c) => {
    const started = await pw.startAddPassword(c.var.deps, c.var.viewer!, str(await c.req.parseBody(), 'password', MAX_FIELD));
    if (started.kind === 'error') return page(c, { errors: [{ field: 'password', message: started.message }] }, 422);
    return c.redirect(`/account/password/confirm/${started.id}`, 303);
  });

  const confirmPage = async (c: Ctx, id: string, p: { error?: string; info?: string } = {}, status: 200 | 410 | 422 | 429 = 200) => {
    const view = await confirmationView(c.var.deps, c.var.viewer!, id);
    if (!view || view.action !== 'password.add') return c.redirect('/account/password', 303);
    return render(
      c,
      { title: 'Confirm it’s you | NaiView', robots: 'noindex, nofollow' },
      <ConfirmPage
        about="Add a password"
        detail="You’ll sign in with it or with an email code."
        why="We ask again before a new way into your account works."
        masked={view.masked}
        action={`/account/password/confirm/${id}`}
        resendAction={`/account/password/confirm/${id}/resend`}
        cancelHref="/account/password"
        button={{ label: 'Add password', icon: 'lock' }}
        resendAt={view.resendAt}
        csrf={csrfToken(c)}
        {...p}
      />,
      status,
    );
  };

  r.get('/account/password/confirm/:id', requireViewer(), (c) => (isId(c.req.param('id')) ? confirmPage(c, c.req.param('id')) : c.redirect('/account/password', 303)));

  r.post('/account/password/confirm/:id', requireViewer(), async (c) => {
    const id = c.req.param('id');
    if (!isId(id)) return c.redirect('/account/password', 303);
    const code = str(await c.req.parseBody(), 'code', 20).replace(/\D/g, '');
    if (code.length !== 6) return confirmPage(c, id, { error: 'Enter all 6 digits of the code.' }, 422);
    const viewer = c.var.viewer!;
    const at = where(c);
    const result = await useConfirmation(c.var.deps, viewer, id, code, async (tx, done) => {
      if (done.action !== 'password.add') throw new Error('not a password confirmation');
      await pw.addConfirmedPassword(tx, viewer.id, done.detail, at, c.var.deps.now());
    });
    if (result.kind === 'done') {
      setFlash(c, 'password_added');
      return c.redirect('/account#password', 303);
    }
    if (result.kind === 'gone') return c.redirect('/account/password', 303);
    return confirmPage(c, id, { error: result.message }, result.kind === 'wrong' ? 422 : 410);
  });

  r.post('/account/password/confirm/:id/resend', requireViewer(), async (c) => {
    const id = c.req.param('id');
    if (!isId(id)) return c.redirect('/account/password', 303);
    const sent = await resendConfirmation(c.var.deps, c.var.viewer!, id);
    if (sent.kind === 'gone') return c.redirect('/account/password', 303);
    if (sent.kind === 'error') return confirmPage(c, id, { info: sent.message }, 429);
    return confirmPage(c, id, { info: MSG.resent(c.var.viewer!.emailMasked) });
  });

  r.post('/account/password/change', requireViewer(), async (c) => {
    const body = await c.req.parseBody();
    const result = await pw.changePassword(c.var.deps, c.var.viewer!, { current: str(body, 'current', MAX_FIELD), password: str(body, 'password', MAX_FIELD), ...where(c) });
    if (result.kind === 'error') return page(c, { errors: [{ field: result.field, message: result.message }] }, 422);
    setFlash(c, 'password_changed');
    return c.redirect('/account#password', 303);
  });

  r.post('/account/password/remove', requireViewer(), async (c) => {
    const result = await pw.removePassword(c.var.deps, c.var.viewer!, { current: str(await c.req.parseBody(), 'current', MAX_FIELD), ...where(c) });
    if (result.kind === 'error') return page(c, { removeError: result.message }, 422);
    setFlash(c, 'password_removed');
    return c.redirect('/account#password', 303);
  });

  return r;
}
