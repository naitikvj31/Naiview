/** Account recovery (J09): /signin/recover and its steps, and the “Stop recovery” link. */
import { Hono } from 'hono';
import type { Child } from 'hono/jsx';
import { str } from '../../platform/forms';
import { type AppEnv, type Ctx, clientNetwork, dropCookie, putCookie, readCookie } from '../../platform/http/context';
import { csrfToken } from '../../platform/http/middleware';
import { render } from '../../views/render';
import { dropPendingSignIn, pendingSignIn, summariseAgent } from '../identity';
import * as rec from './recovery';
import { LOST, type Lost, RECOVERY_MSG } from './recovery-domain';
import { ChoosePage, EmailLostPage, EndPage, GonePage, PersonPage, QuestionPage, SignInFirstPage, StopPage, WaitPage } from './recovery-views';

const COOKIE = 'nv_recover';
const TOKEN = /^[A-Za-z0-9_-]{43}$/;
const META = { title: 'Recover your account | NaiView', robots: 'noindex, nofollow' as const, area: 'bare' as const };
/** Long enough to cover the wait and a few days after it. */
const COOKIE_DAYS = 10;

async function following(c: Ctx): Promise<rec.Recovery | null> {
  const token = readCookie(c, COOKIE);
  return token && TOKEN.test(token) ? rec.recoveryByToken(c.var.deps, token) : null;
}

/** Owners attach proof, and only then may an unsigned browser send a file: the recovery it names must be asking. */
export async function mayUploadProof(c: Ctx): Promise<boolean> {
  const row = await following(c);
  return !!row && row.owner && row.state === 'asking';
}

const page = (c: Ctx, body: Child, status: 200 | 410 | 422 | 429 = 200) => {
  c.header('Cache-Control', 'private, no-store');
  return render(c, META, body, status);
};

/** Where the browser's recovery stands. */
function statusPage(c: Ctx, row: rec.Recovery) {
  const csrf = csrfToken(c);
  if (row.state === 'asking') return page(c, <QuestionPage row={row} csrf={csrf} />);
  if (row.state === 'person') return page(c, <PersonPage row={row} csrf={csrf} />);
  if (row.state === 'waiting') return page(c, <WaitPage row={row} csrf={csrf} />);
  return page(c, <EndPage state={row.state} />);
}

export function recoveryRoutes() {
  const r = new Hono<AppEnv>();

  r.get('/signin/recover', async (c) => {
    if (await following(c)) return c.redirect('/signin/recover/status', 303);
    return page(c, <ChoosePage csrf={csrfToken(c)} />);
  });

  r.post('/signin/recover', async (c) => {
    const lost = str(await c.req.parseBody(), 'lost', 20) as Lost;
    if (!LOST.some(([k]) => k === lost)) return page(c, <ChoosePage error={RECOVERY_MSG.choose} csrf={csrfToken(c)} />, 422);
    if (lost === 'email') return page(c, <EmailLostPage />);
    const pending = await pendingSignIn(c);
    if (!pending) return page(c, <SignInFirstPage lost={lost} />);
    const started = await rec.startRecovery(c.var.deps, { userId: pending.userId, lost, device: summariseAgent(c.req.header('user-agent') ?? ''), country: clientNetwork(c).country });
    if (started.kind === 'limited') return page(c, <ChoosePage error={RECOVERY_MSG.limited} value={lost} csrf={csrfToken(c)} />, 429);
    // The sign-in that proved the email ends here; it never becomes a session.
    await dropPendingSignIn(c, pending.id);
    putCookie(c, COOKIE, started.token, { maxAgeSec: COOKIE_DAYS * 86_400, sameSite: 'Strict' });
    return c.redirect('/signin/recover/status', 303);
  });

  r.get('/signin/recover/status', async (c) => {
    const row = await following(c);
    if (!row) {
      dropCookie(c, COOKIE);
      return page(c, <GonePage message={RECOVERY_MSG.gone} />, 410);
    }
    return statusPage(c, row);
  });

  r.post('/signin/recover/answer', async (c) => {
    const row = await following(c);
    if (!row) return page(c, <GonePage message={RECOVERY_MSG.gone} />, 410);
    const b = await c.req.parseBody({ all: true });
    const answer = typeof b.answer === 'string' ? b.answer.slice(0, 40) : '';
    const files = [b.files ?? []].flat().filter((f): f is File => f instanceof File && f.size > 0).slice(0, 1);
    const res = await rec.answerRecovery(c.var.deps, row, answer, files);
    if (res.kind === 'error') {
      const fresh = (await following(c)) ?? row;
      return page(c, <QuestionPage row={fresh} error={res} value={answer} csrf={csrfToken(c)} />, 422);
    }
    return c.redirect('/signin/recover/status', 303);
  });

  r.post('/signin/recover/cancel', async (c) => {
    const row = await following(c);
    if (row) await rec.cancelRecovery(c.var.deps, row);
    return c.redirect('/signin/recover/status', 303);
  });

  r.get('/signin/recover/stop/:token', async (c) => {
    const row = await rec.readStop(c.var.deps, c.req.param('token'));
    if (!row) return page(c, <GonePage message="This link doesn’t work. Copy the whole link from the email, or sign in to see your notifications." />, 410);
    return page(c, <StopPage row={row} token={c.req.param('token')} csrf={csrfToken(c)} />);
  });

  r.post('/signin/recover/stop/:token', async (c) => {
    const row = await rec.readStop(c.var.deps, c.req.param('token'));
    if (!row) return page(c, <GonePage message="This link doesn’t work. Copy the whole link from the email, or sign in to see your notifications." />, 410);
    const stopped = await rec.stopRecovery(c.var.deps, row);
    return page(c, <StopPage row={stopped ?? row} token="" csrf="" stopped={!!stopped} />);
  });

  return r;
}
