/** Two-step sign-in pages (J08): turn it on or off, backup codes, the sign-in's second step, and confirming it's you. */
import { Hono } from 'hono';
import { bool, str } from '../../platform/forms';
import { type AppEnv, type Ctx, clientNetwork, dropCookie, readCookie } from '../../platform/http/context';
import { csrfToken } from '../../platform/http/middleware';
import { qrSvg } from '../../platform/qr';
import { notFound } from '../../views/errors';
import { render } from '../../views/render';
import { Alert, LinkButton } from '../../views/ui';
import type { Audience } from './domain';
import type { Where } from './passwords';
import { removePasskey } from './passkeys';
import { safeNextPath } from '../../platform/text';
import { completeSignIn, PENDING, rememberTwoStep, requireViewer, setFlash } from './routes';
import {
  appSetup,
  cancelSetup,
  checkCode,
  confirmApp,
  endPending,
  markSecondStep,
  noteBackupUsed,
  type PendingView,
  readPending,
  saveCodes,
  setupCodes,
  startApp,
  startNewCodes,
  startPasskeyMethod,
  steppedWithin,
  takePendingTry,
  turnOff,
  twoStepSince,
  twoStepView,
} from './two-step';
import { showBackupCode, TWO_STEP, TWO_STEP_MSG } from './two-step-domain';
import { AppSetupPage, CheckPage, CodesPage, SecondStepPage, TwoStepPage } from './two-step-views';
import { AuthShell } from './views';

const META = { title: 'Two-step sign-in | NaiView', robots: 'noindex, nofollow' } as const;
const DONE: Record<string, string> = {
  on: 'Two-step sign-in is on. We emailed you to confirm.',
  off: 'Two-step sign-in is off. We emailed you to confirm.',
  codes: 'Your new backup codes are saved. The old ones no longer work.',
  cancelled: 'Stopped. Nothing changed.',
};
const TOKEN = /^[A-Za-z0-9_-]{43}$/;

/** This browser's sign-in that passed its first step and waits for the second, or null. */
export async function pendingSignIn(c: Ctx): Promise<PendingView | null> {
  const token = readCookie(c, PENDING);
  return token && TOKEN.test(token) ? readPending(c.var.deps, token) : null;
}

/** Ends this browser's waiting sign-in without signing in: recovery takes over from it. */
export async function dropPendingSignIn(c: Ctx, id: string): Promise<boolean> {
  dropCookie(c, PENDING);
  return endPending(c.var.deps.db, id);
}

const where = (c: Ctx): Where => ({ userAgent: c.req.header('user-agent') ?? '', country: clientNetwork(c).country });

/**
 * Why the second step is asked: one change that counts it once (section 58); `recent`, a business change that needs
 * one given in the last 12 hours; or `email`, a new sign-in email, which needs one given in the last 10 minutes.
 */
type Act = 'off' | 'codes' | 'recent' | 'email' | `passkey:${string}`;
export const readAct = (v: unknown): Act | null => (typeof v === 'string' && /^(off|codes|recent|email|passkey:[0-9a-f-]{36})$/.test(v) ? (v as Act) : null);
const DAY = 86_400_000;

/**
 * Team changes and removal requests on a business (J08). With two-step sign-in on, they need a second step given in
 * the last 12 hours; without it, the person has 7 days from joining the team to turn it on. Null means go ahead.
 */
export async function businessSecondStep(c: Ctx, graceFrom: Date, back: string): Promise<Response | null> {
  const viewer = c.var.viewer!;
  const now = c.var.deps.now();
  if (await twoStepSince(c.var.deps.db, viewer.id)) {
    if (steppedWithin(viewer, now, TWO_STEP.businessHours * 60)) return null;
    return c.redirect(`/account/two-step/check?do=recent&next=${encodeURIComponent(back)}`, 303);
  }
  return now.getTime() < businessGraceEnds(graceFrom).getTime() ? null : c.redirect('/account/two-step?need=business', 303);
}

const NEEDS = ['business', 'company'] as const;

export const businessGraceEnds = (graceFrom: Date) => new Date(graceFrom.getTime() + TWO_STEP.graceDays * DAY);
/** Sends the person to give their second step for one change. */
export const askSecondStep = (c: Ctx, act: Act) => c.redirect(`/account/two-step/check?do=${encodeURIComponent(act)}`, 303);

/** Makes the change a second step was just given for, and says which page comes next. */
export async function doAct(c: Ctx, act: Act, next: string): Promise<string> {
  const deps = c.var.deps;
  const viewer = c.var.viewer!;
  if (act === 'recent') return next;
  if (act === 'email') return '/account/email';
  if (act === 'off') return (await turnOff(deps, viewer, where(c))) ? '/account/two-step?done=off' : '/account/two-step';
  if (act === 'codes') return (await startNewCodes(deps, viewer)) ? '/account/two-step/codes' : '/account/two-step';
  const view = await twoStepView(deps, viewer.id);
  if (view.on && view.method === 'passkey' && view.passkeys <= 1) {
    setFlash(c, 'passkey_last');
    return '/account#passkeys';
  }
  setFlash(c, (await removePasskey(deps, viewer, act.slice('passkey:'.length), where(c))) ? 'passkey_removed' : 'passkey_gone');
  return '/account#passkeys';
}

export function twoStepRoutes() {
  const r = new Hono<AppEnv>();

  const mainPage = async (c: Ctx, error?: string) => {
    const view = await twoStepView(c.var.deps, c.var.viewer!.id);
    return render(c, META, <TwoStepPage view={view} flash={DONE[c.req.query('done') ?? '']} needed={NEEDS.find((n) => n === c.req.query('need'))} error={error} csrf={csrfToken(c)} />, error ? 422 : 200);
  };

  r.get('/account/two-step', requireViewer(), (c) => mainPage(c));

  r.post('/account/two-step/start', requireViewer(), async (c) => {
    const method = str(await c.req.parseBody(), 'method', 10);
    const viewer = c.var.viewer!;
    if (method === 'app') return c.redirect((await startApp(c.var.deps, viewer)) === 'on' ? '/account/two-step' : '/account/two-step/app', 303);
    if (method !== 'passkey') return mainPage(c, 'Choose your second step.');
    const res = await startPasskeyMethod(c.var.deps, viewer);
    if (res === 'no-passkey') return mainPage(c, TWO_STEP_MSG.noPasskey);
    return c.redirect(res === 'on' ? '/account/two-step' : '/account/two-step/codes', 303);
  });

  const appPage = async (c: Ctx, error?: string) => {
    const setup = await appSetup(c.var.deps, c.var.viewer!);
    if (!setup) return c.redirect('/account/two-step', 303);
    // A very long email can make the link too long for a QR code; the key below still works.
    const qr = qrSvg(setup.uri, 'QR code for your authenticator app')?.replace('<svg ', '<svg width="200" height="200" ') ?? null;
    return render(c, { ...META, title: 'Add your authenticator app | NaiView' }, <AppSetupPage qr={qr} typedKey={setup.key} error={error} csrf={csrfToken(c)} />, error ? 422 : 200);
  };

  r.get('/account/two-step/app', requireViewer(), (c) => appPage(c));

  r.post('/account/two-step/app', requireViewer(), async (c) => {
    const res = await confirmApp(c.var.deps, c.var.viewer!, str(await c.req.parseBody(), 'code', 20));
    return res.ok ? c.redirect('/account/two-step/codes', 303) : appPage(c, res.message);
  });

  const codesPage = async (c: Ctx, error?: string) => {
    const shown = await setupCodes(c.var.deps, c.var.viewer!);
    if (!shown) return c.redirect('/account/two-step', 303);
    return render(c, { ...META, title: 'Backup codes | NaiView' }, <CodesPage method={shown.method} codes={shown.codes} renewing={shown.renewing} error={error} csrf={csrfToken(c)} />, error ? 422 : 200);
  };

  r.get('/account/two-step/codes', requireViewer(), (c) => codesPage(c));

  r.get('/account/two-step/codes.txt', requireViewer(), async (c) => {
    const shown = await setupCodes(c.var.deps, c.var.viewer!);
    if (!shown) return notFound(c);
    const text = `NaiView backup codes. Each one works once.\n\n${shown.codes.map(showBackupCode).join('\n')}\n`;
    return c.body(text, 200, { 'Content-Type': 'text/plain; charset=utf-8', 'Content-Disposition': 'attachment; filename="naiview-backup-codes.txt"', 'Cache-Control': 'private, no-store' });
  });

  r.post('/account/two-step/on', requireViewer(), async (c) => {
    if (!bool(await c.req.parseBody(), 'saved')) return codesPage(c, TWO_STEP_MSG.saveFirst);
    const res = await saveCodes(c.var.deps, c.var.viewer!, where(c));
    if (res === 'no-passkey') return mainPage(c, TWO_STEP_MSG.noPasskey);
    // The browser that turned it on is the person's own: it isn't asked again at the next sign-in.
    if (res === 'on') await rememberTwoStep(c, c.var.viewer!.id);
    return c.redirect(res === 'gone' ? '/account/two-step' : `/account/two-step?done=${res}`, 303);
  });

  r.post('/account/two-step/cancel', requireViewer(), async (c) => {
    await cancelSetup(c.var.deps, c.var.viewer!.id);
    return c.redirect('/account/two-step?done=cancelled', 303);
  });

  // ---- Confirm it's you, just before one change (section 58) ----

  const checkPage = async (c: Ctx, act: Act, next: string, error?: string) => {
    const view = await twoStepView(c.var.deps, c.var.viewer!.id);
    if (!view.on || !view.method) return c.redirect(act === 'email' ? '/account/email' : act.startsWith('passkey:') ? '/account#passkeys' : '/account/two-step', 303);
    return render(
      c,
      { ...META, title: 'Confirm it’s you | NaiView', passkeys: view.passkeys > 0 },
      <CheckPage method={view.method} passkeys={view.passkeys} act={act} next={next} error={error} csrf={csrfToken(c)} />,
      error ? 422 : 200,
    );
  };

  r.get('/account/two-step/check', requireViewer(), (c) => {
    const act = readAct(c.req.query('do'));
    return act ? checkPage(c, act, safeNextPath(c.req.query('next'), '/business')) : c.redirect('/account/two-step', 303);
  });

  r.post('/account/two-step/check', requireViewer(), async (c) => {
    const body = await c.req.parseBody();
    const act = readAct(body.do);
    if (!act) return c.redirect('/account/two-step', 303);
    const next = safeNextPath(str(body, 'next', 600), '/business');
    const viewer = c.var.viewer!;
    const res = await checkCode(c.var.deps, viewer.id, str(body, 'code', 40));
    if (res.kind === 'error') return checkPage(c, act, next, res.message);
    await markSecondStep(c.var.deps.db, viewer.sessionId, c.var.deps.now());
    // Turning it off deletes the codes, and its own email (A18) says so.
    if (res.via === 'backup' && act !== 'off') await noteBackupUsed(c.var.deps, viewer.id, res.left, where(c));
    return c.redirect(await doAct(c, act, next), 303);
  });

  // ---- The second step of a sign-in on a new device ----

  const stepPage = (c: Ctx, p: PendingView, error?: string) =>
    render(
      c,
      { title: 'One more step | NaiView', robots: 'noindex, nofollow', area: 'bare', passkeys: p.passkeys > 0 },
      <SecondStepPage method={p.method} passkeys={p.passkeys} codesLeft={p.codesLeft} error={error} csrf={csrfToken(c)} />,
      error ? 422 : 200,
    );

  const gonePage = (c: Ctx) => {
    dropCookie(c, PENDING);
    return render(
      c,
      { title: 'Sign in again | NaiView', robots: 'noindex, nofollow', area: 'bare' },
      <AuthShell>
        <h2 class="h2-lg">Sign in again</h2>
        <Alert tone="warn">{TWO_STEP_MSG.pendingGone}</Alert>
        <LinkButton href="/signin" block>
          Sign in
        </LinkButton>
      </AuthShell>,
      410,
    );
  };

  r.get('/signin/second-step', async (c) => {
    const p = await pendingSignIn(c);
    return p ? stepPage(c, p) : gonePage(c);
  });

  r.post('/signin/second-step', async (c) => {
    const deps = c.var.deps;
    const p = await pendingSignIn(c);
    if (!p || !(await takePendingTry(deps.db, p.id))) return gonePage(c);
    const body = await c.req.parseBody();
    const res = await checkCode(deps, p.userId, str(body, 'code', 40));
    if (res.kind === 'error') return stepPage(c, p, res.message);
    // Only one request can finish a waiting sign-in.
    if (!(await endPending(deps.db, p.id))) return gonePage(c);
    dropCookie(c, PENDING);
    if (res.via === 'backup') await noteBackupUsed(deps, p.userId, res.left, where(c));
    if (bool(body, 'remember')) await rememberTwoStep(c, p.userId);
    return completeSignIn(c, { userId: p.userId, needsDetails: false, nextPath: p.nextPath, audience: p.audience as Audience }, { secondStep: true, method: p.signInMethod });
  });

  return r;
}
