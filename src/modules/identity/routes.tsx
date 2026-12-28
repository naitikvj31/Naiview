/** Identity HTTP interface: sign in, code, new-account details, account, sign out. */
import { Hono } from 'hono';
import { createMiddleware } from 'hono/factory';
import { bool, type FieldError, str } from '../../platform/forms';
import { type AppEnv, type Ctx, clientIp, clientNetwork, dropCookie, ipPrefix, putCookie, readCookie, readerZone, zoneToKeep } from '../../platform/http/context';
import { HUMAN, humanNeeded } from '../../platform/human';
import { csrfToken } from '../../platform/http/middleware';
import { hitLimit } from '../../platform/store';
import { safeNextPath } from '../../platform/text';
import { forbidden, notFound, tooMany } from '../../views/errors';
import { render } from '../../views/render';
import { fileLockAppeal, type LockState, lockStateOf } from './appeals';
import { banPath, isBanned } from './bans';
import type { Deps } from '../../platform/deps';
import { type Audience, type BusinessRole, checkName, LOCK_APPEAL, MSG, OTP, parseCode, parseSignInInput, SESSION_DAYS, type SignInMethod, validateDetails } from './domain';
import { pendingEmailChange } from './email-change';
import { browserTag, endPendingFor, startPending, twoStepSince, twoStepView } from './two-step';
import { TWO_STEP, TWO_STEP_MSG } from './two-step-domain';
import * as svc from './service';
import { passkeyList } from './passkeys';
import * as pw from './passwords';
import { signInHistory } from './sign-in-history';
import type { HumanAsk } from '../../views/ui';
import { type NoteKind, notesFor, readAllNotes, unreadNotes } from './notes';
import {
  AccountPage, CodePage, DetailsPage, type DetailsValues, EmailStopPage, LockAppealPage, LockedPage, NamePage, NotificationsPage, SecurePage, SignInPage, STOP_TITLE, STOPPED_TITLE, ThisWasMePage,
} from './views';

const SIGNIN_DESCRIPTION = 'Sign in to NaiView with a one-time code sent to your email. Write reviews, follow their checks and manage your business listing.';

const SID = 'nv_sid';
const CHAL = 'nv_chal';
/** Which accounts this browser has signed in to, as keyed tags, so a sign-in from anywhere else is emailed (A02). */
const KNOWN = 'nv_known';
const HINT = 'nv_signed_in';
const FLASH = 'nv_flash';
/** A sign-in waiting for its second step (J08). */
export const PENDING = 'nv_2step';
/** Browsers that gave an account's second step, as keyed tags; a sign-in there isn't asked again (J08). */
const TRUSTED = 'nv_2sb';

const FLASHES: Record<string, string> = {
  notes_read: 'All marked as read.',
  welcome_back: MSG.welcomeBack,
  signed_out: MSG.signedOut,
  signed_out_others: MSG.signedOutOthers,
  emails_saved: MSG.emailsSaved,
  profile_on: MSG.profileOn,
  profile_off: MSG.profileOff,
  password_added: 'Password added. You can sign in with it or with an email code. We emailed you to confirm.',
  password_changed: 'Password changed. Your other devices are signed out, and we emailed you.',
  password_removed: 'Password removed. You’ll sign in with an email code. We emailed you to confirm.',
  passkey_added: 'Passkey added. Sign in with it or with an email code. We emailed you to confirm.',
  passkey_not_added: 'That passkey wasn’t added: it’s already saved, or you have the most passkeys allowed.',
  passkey_removed: 'Passkey removed. We emailed you to confirm.',
  passkey_gone: 'That passkey was already removed.',
  passkey_last: TWO_STEP_MSG.lastPasskey,
  email_move_asked: 'New address confirmed. The move waits, and we emailed your current address a link to cancel it.',
  email_move_cancelled: 'Move cancelled. Your account stays on its current email, and we emailed both addresses.',
  email_move_none: 'No move was waiting.',
  invite_declined: 'Thanks. Nobody can use that invite now, and the business sees it as cancelled.',
  review_deleted: 'Review deleted. The product page and its rating update within 15 minutes.',
  draft_saved: 'Draft saved. Only you can see it, and it stays for 30 days.',
  draft_deleted: 'Draft deleted.',
  name_saved: 'Saved. New reviews use this name; reviews you already sent keep theirs.',
  name_same: 'Nothing changed.',
};

/** Loads the signed-in viewer when a session cookie is present. Public cached pages never use this. */
export const withViewer = createMiddleware<AppEnv>(async (c, next) => {
  const token = readCookie(c, SID);
  if (token && /^[A-Za-z0-9_-]{43}$/.test(token)) {
    const viewer = await svc.viewerFromToken(c.var.deps, token);
    if (viewer) {
      c.set('viewer', viewer);
      const zone = zoneToKeep(c, viewer.timeZone);
      if (zone) await svc.learnZone(c.var.deps, viewer.id, zone);
    } else {
      dropCookie(c, SID);
      dropHint(c);
    }
  }
  await next();
});

function signInUrl(c: Ctx, as: Audience = 'member') {
  const url = new URL(c.req.url);
  const next = safeNextPath(url.pathname + url.search);
  return `/signin?as=${as}&next=${encodeURIComponent(next)}`;
}

/**
 * Requires a signed-in, active account. New accounts finish their details first. A locked account sees why it is
 * locked; `evenLocked` lets it through to the pages where a person downloads or deletes their own data.
 */
export function requireViewer(as: Audience = 'member', opts: { evenLocked?: boolean } = {}) {
  return createMiddleware<AppEnv>(async (c, next) => {
    const v = c.var.viewer;
    if (!v) return c.redirect(signInUrl(c, as), 303);
    if (v.state === 'banned') return forbidden(c);
    if (v.state === 'suspended' && !opts.evenLocked) {
      const state = await lockStateOf(c.var.deps, v.id);
      return render(
        c,
        { title: 'Your account is locked | NaiView', robots: 'noindex, nofollow' },
        <LockedPage state={state} sent={c.req.query('appeal') === 'sent'} csrf={csrfToken(c)} />,
        403,
      );
    }
    if (v.state === 'pending_details') {
      const url = new URL(c.req.url);
      return c.redirect(`/account/details?next=${encodeURIComponent(safeNextPath(url.pathname + url.search))}`, 303);
    }
    await next();
  });
}

function setHint(c: Ctx) {
  putCookie(c, HINT, '1', { httpOnly: false, maxAgeSec: SESSION_DAYS * 86400 });
}
function dropHint(c: Ctx) {
  dropCookie(c, HINT);
}

export function takeFlash(c: Ctx): string | undefined {
  const key = readCookie(c, FLASH);
  if (!key) return undefined;
  dropCookie(c, FLASH);
  if (key.startsWith('welcome_new:')) {
    const first = decodeURIComponent(key.slice('welcome_new:'.length)).slice(0, 40);
    return MSG.welcomeNew(first);
  }
  return FLASHES[key];
}

export function setFlash(c: Ctx, key: string) {
  putCookie(c, FLASH, key, { maxAgeSec: 120 });
}

function audienceOf(v: string | undefined): Audience | 'team' {
  return v === 'business' ? 'business' : v === 'team' ? 'team' : 'member';
}

function nextOrNull(v: string | undefined | null): string | null {
  const p = safeNextPath(v, '');
  return p ? p : null;
}

/**
 * Sends a sign-in code to an address another page already knows, such as a review invite's, and moves on to the
 * code page. The usual limits apply. Returns the reason when no code can go.
 */
export async function signInWithCode(c: Ctx, email: string, nextPath: string): Promise<Response | string> {
  const result = await svc.requestCode(c.var.deps, { email, audience: 'member', nextPath, ip: clientIp(c) });
  if (result.kind === 'error') return result.message;
  putCookie(c, CHAL, result.challenge, { maxAgeSec: 15 * 60 });
  return c.redirect('/signin/code', 303);
}

type SignedInResult = { userId: string; needsDetails: boolean; nextPath: string | null; audience: Audience };

const trustedTags = (c: Ctx) => (readCookie(c, TRUSTED) ?? '').split('.').filter((t) => /^[0-9a-f]{16}$/.test(t));

/** True when the account has two-step sign-in on and this browser hasn't given its second step since it was turned on. */
async function needsSecondStep(c: Ctx, userId: string): Promise<boolean> {
  const since = await twoStepSince(c.var.deps.db, userId);
  return !!since && !trustedTags(c).includes(await browserTag(c.var.deps, userId, since));
}

/** Remembers that this browser gave the account's second step, so the next sign-in here isn't asked again. */
export async function rememberTwoStep(c: Ctx, userId: string): Promise<void> {
  const since = await twoStepSince(c.var.deps.db, userId);
  if (!since) return;
  const tag = await browserTag(c.var.deps, userId, since);
  putCookie(c, TRUSTED, [tag, ...trustedTags(c).filter((t) => t !== tag)].slice(0, 5).join('.'), { maxAgeSec: TWO_STEP.rememberDays * 86400 });
}

async function deviceOf(c: Ctx, userId: string): Promise<{ tag: string; known: string[]; newDevice: boolean }> {
  const tag = await svc.deviceTag(c.var.deps, userId);
  const known = (readCookie(c, KNOWN) ?? '').split('.').filter((t) => /^[0-9a-f]{12}$/.test(t));
  return { tag, known, newDevice: !known.includes(tag) };
}

/**
 * The end of every sign-in, by code, password or passkey. With two-step sign-in on (J08), a browser that hasn't given
 * the second step gives it first, and no session exists until it does. A passkey is two steps already.
 */
export async function finishSignIn(c: Ctx, result: SignedInResult, o: { method: SignInMethod }): Promise<Response> {
  const deps = c.var.deps;
  if (o.method === 'passkey') {
    await endPendingFor(deps.db, result.userId);
    dropCookie(c, PENDING);
  } else if (!result.needsDetails && (await needsSecondStep(c, result.userId))) {
    const token = await startPending(deps, { userId: result.userId, audience: result.audience, nextPath: result.nextPath, signInMethod: o.method });
    putCookie(c, PENDING, token, { maxAgeSec: TWO_STEP.pendingMin * 60 });
    dropCookie(c, CHAL);
    const next = safeNextPath(result.nextPath, '');
    return c.redirect(`/signin/second-step${next ? `?next=${encodeURIComponent(next)}` : ''}`, 303);
  }
  return completeSignIn(c, result, { secondStep: o.method === 'passkey', method: o.method });
}

/**
 * A fresh session, the new-browser email (A02), then the page the person was going to, or the new-account details
 * first. `secondStep` says the sign-in included one: a passkey, an app code or a backup code.
 */
export async function completeSignIn(c: Ctx, result: SignedInResult, o: { secondStep: boolean; method: SignInMethod | null }): Promise<Response> {
  const deps = c.var.deps;
  const old = readCookie(c, SID);
  if (old) await svc.endSession(deps, old);
  // Every way of signing in ends here, so a banned account gets no session from any of them.
  if (await isBanned(deps.db, result.userId)) {
    forgetSession(c);
    dropCookie(c, CHAL);
    return c.redirect(await banPath(deps, result.userId), 303);
  }
  const { tag, known, newDevice } = await deviceOf(c, result.userId);
  const { country } = clientNetwork(c);
  const token = await svc.startSession(deps, result.userId, {
    ipPrefix: ipPrefix(clientIp(c)),
    userAgent: c.req.header('user-agent') ?? '',
    country,
    newDevice,
    secondStep: o.secondStep,
    method: o.method,
  });
  putCookie(c, SID, token, { maxAgeSec: SESSION_DAYS * 86400 });
  // A browser we don't know only fills a gap: the email warning about it must keep the owner's zone.
  const zone = zoneToKeep(c, null);
  if (zone) await svc.learnZone(deps, result.userId, zone, newDevice || readerZone(c).guessed);
  if (newDevice) {
    // A first sign-in makes the account, so there is no one to warn yet.
    if (!result.needsDetails) await svc.noteNewDevice(deps, result.userId, { userAgent: c.req.header('user-agent') ?? '', country });
    putCookie(c, KNOWN, [tag, ...known].slice(0, 5).join('.'), { maxAgeSec: 365 * 86400 });
  }
  setHint(c);
  dropCookie(c, CHAL);
  dropCookie(c, FLASH);

  const fallback = result.audience === 'business' ? '/business' : '/account';
  const next = safeNextPath(result.nextPath, fallback);
  if (result.needsDetails) {
    return c.redirect(`/account/details?next=${encodeURIComponent(next)}${result.audience === 'business' ? '&as=business' : ''}`, 303);
  }
  setFlash(c, 'welcome_back');
  return c.redirect(next, 303);
}

/** Ends this browser's session cookie after every session was ended elsewhere. */
export function forgetSession(c: Ctx): void {
  dropCookie(c, SID);
  dropHint(c);
}

export interface IdentityFeeds {
  /** For the new review emails: owner or admin of a business, an editor only, or neither (they can't reply). */
  businessRole: (deps: Deps, userId: string) => Promise<BusinessRole>;
}

export function identityRoutes(feeds: IdentityFeeds) {
  const r = new Hono<AppEnv>();

  r.get('/signin', (c) => {
    const audience = audienceOf(c.req.query('as'));
    if (c.var.viewer && c.var.viewer.state !== 'pending_details') {
      return c.redirect(safeNextPath(c.req.query('next'), '/account'), 303);
    }
    return render(
      c,
      { title: 'Sign in or create an account | NaiView', robots: 'noindex, follow', area: 'bare', description: SIGNIN_DESCRIPTION },
      <SignInPage audience={audience} next={nextOrNull(c.req.query('next'))} csrf={csrfToken(c)} />,
    );
  });

  r.post('/signin', async (c) => {
    const body = await c.req.parseBody();
    const as = audienceOf(str(body, 'as', 20));
    const audience: Audience = as === 'business' ? 'business' : 'member';
    const next = nextOrNull(str(body, 'next', 600));
    const raw = str(body, 'email', 320);
    const csrf = csrfToken(c);
    const deps = c.var.deps;
    const show = (error: string | undefined, status: 422 | 429 = 422, human?: HumanAsk) => {
      if (human) c.set('humanCheck', true);
      return render(c, { title: 'Sign in or create an account | NaiView', robots: 'noindex, follow', area: 'bare', description: SIGNIN_DESCRIPTION }, <SignInPage audience={audience} next={next} email={raw} error={error} csrf={csrf} human={human} />, status);
    };

    const parsed = parseSignInInput(raw, audience);
    if (!parsed.ok) return show(parsed.error);

    const ip = clientIp(c);
    if (deps.human && (await humanNeeded(deps, 'signin', ip))) {
      const token = str(body, HUMAN.field, 2048);
      if (!token) return show(undefined, 422, { siteKey: deps.human.siteKey });
      if (!(await deps.human.verify(token, ip))) return show(undefined, 422, { siteKey: deps.human.siteKey, error: MSG.humanFailed });
    }

    const result = await svc.requestCode(deps, { email: parsed.email, audience, nextPath: next, ip });
    if (result.kind === 'error') return show(result.message, result.message === MSG.paused || result.message === MSG.staffEmail ? 422 : 429);

    putCookie(c, CHAL, result.challenge, { maxAgeSec: 15 * 60 });
    if (parsed.personalNote) putCookie(c, FLASH, 'personal_note', { maxAgeSec: 900 });
    return c.redirect('/signin/code', 303);
  });

  r.get('/signin/code', async (c) => {
    const challenge = readCookie(c, CHAL);
    const view = challenge ? await svc.describeChallenge(c.var.deps, challenge) : null;
    if (!view) return c.redirect('/signin', 303);
    const note = readCookie(c, FLASH) === 'personal_note' ? MSG.personalEmailNote : undefined;
    return render(c, { title: 'Enter your code | NaiView', robots: 'noindex, nofollow', area: 'bare' }, <CodePage masked={view.masked} resendAt={view.resendAt} note={note} csrf={csrfToken(c)} />);
  });

  r.post('/signin/code', async (c) => {
    const deps = c.var.deps;
    const challenge = readCookie(c, CHAL);
    if (!challenge) return c.redirect('/signin', 303);
    const view = await svc.describeChallenge(deps, challenge);
    if (!view) {
      return render(c, { title: 'Sign in | NaiView', robots: 'noindex, nofollow', area: 'bare' }, <SignInPage audience="member" next={null} info={MSG.noChallenge} csrf={csrfToken(c)} />, 410);
    }
    const ipHit = await hitLimit(deps.db, `otp-verify-ip:${await deps.keys.hash('ip', clientIp(c))}`, OTP.verifiesPerMinutePerIp, 60, deps.now());
    if (!ipHit.ok) return tooMany(c, ipHit.retryAfterSec, 'code tries');

    const body = await c.req.parseBody();
    const csrf = csrfToken(c);
    const again = (error: string, status: 410 | 422 | 423 = 422) =>
      render(c, { title: 'Enter your code | NaiView', robots: 'noindex, nofollow', area: 'bare' }, <CodePage masked={view.masked} resendAt={view.resendAt} error={error} csrf={csrf} />, status);

    const code = parseCode(str(body, 'code', 20));
    if (!code) return again(MSG.codeShort);

    const result = await svc.verifyCode(deps, challenge, code);
    if (result.kind === 'wrong') return again(result.message);
    if (result.kind === 'expired') return again(result.message, 410);
    if (result.kind === 'paused') {
      dropCookie(c, CHAL);
      return render(c, { title: 'Sign-in paused | NaiView', robots: 'noindex, nofollow', area: 'bare' }, <SignInPage audience={view.audience} next={null} info={result.message} csrf={csrf} />, 423);
    }
    if (result.kind === 'gone') {
      dropCookie(c, CHAL);
      return render(c, { title: 'Sign in | NaiView', robots: 'noindex, nofollow', area: 'bare' }, <SignInPage audience={view.audience} next={null} info={result.message} csrf={csrf} />, 410);
    }

    return finishSignIn(c, result, { method: 'code' });
  });

  r.post('/signin/resend', async (c) => {
    const deps = c.var.deps;
    const challenge = readCookie(c, CHAL);
    if (!challenge) return c.redirect('/signin', 303);
    const view = await svc.describeChallenge(deps, challenge);
    const csrf = csrfToken(c);
    const result = await svc.resendCode(deps, challenge, clientIp(c));
    if (result.kind === 'error') {
      if (!view) {
        return render(c, { title: 'Sign in | NaiView', robots: 'noindex, nofollow', area: 'bare' }, <SignInPage audience="member" next={null} info={result.message} csrf={csrf} />, 410);
      }
      return render(c, { title: 'Enter your code | NaiView', robots: 'noindex, nofollow', area: 'bare' }, <CodePage masked={view.masked} resendAt={view.resendAt} info={result.message} csrf={csrf} />, 429);
    }
    putCookie(c, CHAL, result.challenge, { maxAgeSec: 15 * 60 });
    const fresh = await svc.describeChallenge(deps, result.challenge);
    return render(
      c,
      { title: 'Enter your code | NaiView', robots: 'noindex, nofollow', area: 'bare' },
      <CodePage masked={result.masked} resendAt={fresh?.resendAt ?? deps.now()} info={MSG.resent(result.masked)} csrf={csrf} />,
    );
  });

  const detailsMeta = { title: 'A few details | NaiView', robots: 'noindex, nofollow' as const, area: 'bare' as const };

  r.get('/account/details', (c) => {
    const v = c.var.viewer;
    if (!v) return c.redirect(signInUrl(c), 303);
    const next = safeNextPath(c.req.query('next'), '/account');
    if (v.state !== 'pending_details') return c.redirect(next, 303);
    const audience: Audience = c.req.query('as') === 'business' ? 'business' : 'member';
    const values: DetailsValues = { name: '', display: 'first_initial', company: '', website: '', terms: false, adult: false, newsletter: false };
    return render(c, detailsMeta, <DetailsPage audience={audience} values={values} errors={[]} next={next} csrf={csrfToken(c)} />);
  });

  r.post('/account/details', async (c) => {
    const v = c.var.viewer;
    if (!v) return c.redirect('/signin', 303);
    const body = await c.req.parseBody();
    const next = safeNextPath(str(body, 'next', 600), '/account');
    if (v.state !== 'pending_details') return c.redirect(next, 303);
    const audience: Audience = str(body, 'as', 20) === 'business' ? 'business' : 'member';
    const values: DetailsValues = {
      name: str(body, 'name', 200),
      display: str(body, 'display', 20),
      company: str(body, 'company', 200),
      website: str(body, 'website', 300),
      terms: bool(body, 'terms'),
      adult: bool(body, 'adult'),
      // Not `newsletter`, the old box's name: an old form still open must not count as a yes to the new wording.
      newsletter: bool(body, 'news'),
    };
    const checked = validateDetails(
      { name: values.name, displayStyle: values.display, companyName: values.company, companyWebsite: values.website, terms: values.terms, adult: values.adult, newsletter: values.newsletter },
      audience,
    );
    if (!checked.ok) {
      const title = checked.errors.length > 1 ? MSG.several(checked.errors.length) : undefined;
      return render(c, detailsMeta, <DetailsPage audience={audience} values={values} errors={checked.errors} next={next} csrf={csrfToken(c)} summaryTitle={title} />, 422);
    }
    if (!(await svc.completeDetails(c.var.deps, v.id, checked.value))) return c.redirect(next, 303);
    setFlash(c, `welcome_new:${encodeURIComponent(checked.value.name.split(' ')[0] ?? '')}`);
    return c.redirect(next, 303);
  });

  // ---- Appealing a lock (J10) ----
  const lockAppealPage = (c: Ctx, state: LockState, body = '', errors: FieldError[] = []) =>
    render(c, { title: 'Appeal the lock | NaiView', robots: 'noindex, nofollow' }, <LockAppealPage state={state} body={body} errors={errors} csrf={csrfToken(c)} />, errors.length ? 422 : 200);

  r.get('/account/appeal', requireViewer('member', { evenLocked: true }), async (c) => {
    const state = await lockStateOf(c.var.deps, c.var.viewer!.id);
    return state?.canAppeal ? lockAppealPage(c, state) : c.redirect('/account', 303);
  });

  r.post('/account/appeal', requireViewer('member', { evenLocked: true }), async (c) => {
    const deps = c.var.deps;
    const body = str(await c.req.parseBody(), 'body', LOCK_APPEAL.max * 4);
    const result = await fileLockAppeal(deps, c.var.viewer!.id, body);
    if (result.kind === 'too_many') return tooMany(c, result.retryAfterSec, 'appeals');
    if (result.kind === 'invalid') {
      const state = await lockStateOf(deps, c.var.viewer!.id);
      return state ? lockAppealPage(c, state, body, result.errors) : c.redirect('/account', 303);
    }
    return c.redirect(result.kind === 'ok' ? '/account?appeal=sent' : '/account', 303);
  });

  r.get('/account', requireViewer(), async (c) => {
    const v = c.var.viewer!;
    const [sessions, emails, business, password, passkeys, emailChange, unread, twoStep, history] = await Promise.all([
      svc.listMySessions(c.var.deps, v.id),
      svc.emailChoices(c.var.deps, v.id),
      feeds.businessRole(c.var.deps, v.id),
      pw.passwordFacts(c.var.deps, v.id),
      passkeyList(c.var.deps, v.id),
      pendingEmailChange(c.var.deps, v.id),
      unreadNotes(c.var.deps.db, v.id),
      twoStepView(c.var.deps, v.id),
      signInHistory(c.var.deps, v.id),
    ]);
    return render(
      c,
      { title: 'Your account | NaiView', robots: 'noindex, nofollow', tab: 'account', passkeys: true },
      <AccountPage viewer={v} sessions={sessions} emails={{ ...emails, business, language: c.var.deps.config.hindi ? emails.language : null }} profileName={svc.profileNameOf(v)} passwordSetAt={password.setAt} passwordLeaked={password.leaked} passkeys={passkeys} twoStep={twoStep} emailChange={emailChange} unread={unread} history={history} flash={takeFlash(c)} csrf={csrfToken(c)} />,
    );
  });

  r.get('/account/notifications', requireViewer(), async (c) => {
    const id = c.var.viewer!.id;
    const asked = c.req.query('show');
    const show: NoteKind | null = asked === 'reviews' || asked === 'account' ? asked : null;
    const [notes, unread] = await Promise.all([notesFor(c.var.deps.db, id, show), unreadNotes(c.var.deps.db, id)]);
    return render(
      c,
      { title: 'Notifications | NaiView', robots: 'noindex, nofollow', tab: 'account' },
      <NotificationsPage notes={notes} show={show} unread={unread} flash={takeFlash(c)} csrf={csrfToken(c)} />,
    );
  });

  r.post('/account/notifications/read', requireViewer(), async (c) => {
    await readAllNotes(c.var.deps.db, c.var.viewer!.id, c.var.deps.now());
    setFlash(c, 'notes_read');
    return c.redirect('/account/notifications', 303);
  });

  const nameMeta = { title: 'Your name | NaiView', robots: 'noindex, nofollow' as const, tab: 'account' as const };

  r.get('/account/name', requireViewer(), (c) => {
    const v = c.var.viewer!;
    return render(c, nameMeta, <NamePage name={v.displayName ?? ''} display={v.displayStyle} errors={[]} csrf={csrfToken(c)} />);
  });

  r.post('/account/name', requireViewer(), async (c) => {
    const body = await c.req.parseBody();
    const name = str(body, 'name', 200);
    const display = str(body, 'display', 20);
    const checked = checkName({ name, displayStyle: display });
    if (checked.errors.length || !checked.style) return render(c, nameMeta, <NamePage name={name} display={display} errors={checked.errors} csrf={csrfToken(c)} />, 422);
    const res = await svc.saveName(c.var.deps, c.var.viewer!.id, checked.name, checked.style);
    if (res === 'busy') {
      const errors = [{ field: 'name', message: 'You can change your name 5 times a day. Try again tomorrow.' }];
      return render(c, nameMeta, <NamePage name={name} display={display} errors={errors} csrf={csrfToken(c)} />, 429);
    }
    setFlash(c, res === 'saved' ? 'name_saved' : 'name_same');
    return c.redirect('/account', 303);
  });

  r.post('/account/profile', requireViewer(), async (c) => {
    const on = str(await c.req.parseBody(), 'on', 5) === 'yes';
    const v = c.var.viewer!;
    if (on !== !!v.profileHandle) await svc.setPublicProfile(c.var.deps, v.id, on);
    setFlash(c, on ? 'profile_on' : 'profile_off');
    return c.redirect('/account#profile', 303);
  });

  r.post('/account/sessions/end-others', requireViewer(), async (c) => {
    const n = await svc.endOtherSessions(c.var.deps, c.var.viewer!);
    if (n > 0) setFlash(c, 'signed_out_others');
    return c.redirect('/account', 303);
  });

  r.post('/account/emails', requireViewer(), async (c) => {
    const body = await c.req.parseBody();
    const id = c.var.viewer!.id;
    await svc.setEmailChoice(c.var.deps, id, 'replies', bool(body, 'replies'), 'account');
    await svc.setEmailChoice(c.var.deps, id, 'drafts', bool(body, 'drafts'), 'account');
    await svc.setEmailChoice(c.var.deps, id, 'answers', bool(body, 'answers'), 'account');
    await svc.setEmailChoice(c.var.deps, id, 'follows', bool(body, 'follows'), 'account');
    await svc.setEmailChoice(c.var.deps, id, 'news', bool(body, 'news'), 'account');
    const language = str(body, 'language', 5);
    if (c.var.deps.config.hindi && (language === 'en' || language === 'hi')) await svc.setEmailLanguage(c.var.deps, id, language);
    // Only someone on a business team sees these boxes, so only their save says anything about them.
    if (await feeds.businessRole(c.var.deps, id)) {
      await svc.setEmailChoice(c.var.deps, id, 'reviews', bool(body, 'reviews'), 'account');
      await svc.setEmailChoice(c.var.deps, id, 'weekly', bool(body, 'weekly'), 'account');
    }
    setFlash(c, 'emails_saved');
    return c.redirect('/account#emails', 303);
  });

  // One-click stop links in optional emails. Opening the link only asks; the button (or a mail provider's one-click
  // POST, RFC 8058) makes the change. The signed token is the only key, so no session is needed.
  r.get('/emails/stop/:token', async (c) => {
    const token = c.req.param('token');
    const found = await svc.readStopToken(c.var.deps, token);
    if (!found) return notFound(c);
    return render(c, { title: `${STOP_TITLE[found.topic]} | NaiView`, robots: 'noindex, nofollow' }, <EmailStopPage topic={found.topic} done={false} token={token} />);
  });

  r.post('/emails/stop/:token', async (c) => {
    const found = await svc.readStopToken(c.var.deps, c.req.param('token'));
    if (!found) return notFound(c);
    await svc.setEmailChoice(c.var.deps, found.userId, found.topic, false, 'link');
    return render(c, { title: `${STOPPED_TITLE[found.topic]} | NaiView`, robots: 'noindex, nofollow' }, <EmailStopPage topic={found.topic} done token="" />);
  });

  // From A02. Anyone holding the email link may sign the account out everywhere, and nothing else.
  const SECURE_META = { title: 'Secure your account | NaiView', robots: 'noindex, nofollow' } as const;
  r.get('/account/secure/:token', async (c) => {
    if (!(await svc.readSecureToken(c.var.deps, c.req.param('token')))) return notFound(c);
    return render(c, SECURE_META, <SecurePage token={c.req.param('token')} csrf={csrfToken(c)} done={null} />);
  });

  r.post('/account/secure/:token', async (c) => {
    const found = await svc.readSecureToken(c.var.deps, c.req.param('token'));
    if (!found) return notFound(c);
    const done = await svc.secureAccount(c.var.deps, found.userId);
    dropCookie(c, SID);
    dropHint(c);
    return render(c, SECURE_META, <SecurePage token="" csrf="" done={done.count} removed={svc.removedWords(done.password, done.passkeys)} twoStep={done.twoStep} />);
  });

  r.get('/account/this-was-me', (c) => render(c, { title: 'Thanks for checking | NaiView', robots: 'noindex, nofollow' }, <ThisWasMePage />));

  r.post('/account/sessions/:id/end', requireViewer(), async (c) => {
    const id = c.req.param('id');
    if (/^[0-9a-f-]{36}$/.test(id)) await svc.endOtherSession(c.var.deps, c.var.viewer!.id, id);
    return c.redirect('/account', 303);
  });

  r.post('/signout', async (c) => {
    const token = readCookie(c, SID);
    if (token) await svc.endSession(c.var.deps, token);
    dropCookie(c, SID);
    dropHint(c);
    setFlash(c, 'signed_out');
    return c.redirect('/', 303);
  });

  return r;
}
