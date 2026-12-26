/** Passkeys for members (P05): sign in with one, add one after an email code, remove one. */
import { Hono } from 'hono';
import { str } from '../../platform/forms';
import { type AppEnv, type Ctx, clientIp, clientNetwork, dropCookie, ipPrefix, putCookie, readCookie } from '../../platform/http/context';
import { csrfToken } from '../../platform/http/middleware';
import { safeNextPath } from '../../platform/text';
import { render } from '../../views/render';
import { type Audience, MSG } from './domain';
import * as pk from './passkeys';
import type { Where } from './passwords';
import { finishSignIn, requireViewer, setFlash } from './routes';
import { confirmationView, resendConfirmation, useConfirmation } from './service';
import { markSecondStep, twoStepView } from './two-step';
import { askSecondStep, doAct, readAct } from './two-step-routes';
import { ConfirmPage, PasskeySignInPage } from './views';

/** Which challenge this browser is answering. Strict: it never leaves with a request from another site. */
const CHALLENGE = 'nv_pk';
const isId = (v: string) => /^[0-9a-f-]{36}$/.test(v);
const where = (c: Ctx): Where => ({ userAgent: c.req.header('user-agent') ?? '', country: clientNetwork(c).country });
const audienceOf = (v: string | undefined): Audience => (v === 'business' ? 'business' : 'member');

async function jsonBody(c: Ctx): Promise<Record<string, unknown>> {
  try {
    const b = await c.req.json();
    return b && typeof b === 'object' ? (b as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

export function passkeyRoutes() {
  const r = new Hono<AppEnv>();

  r.get('/signin/passkey', (c) => {
    const audience = audienceOf(c.req.query('as'));
    const next = safeNextPath(c.req.query('next'), '') || null;
    if (c.var.viewer && c.var.viewer.state !== 'pending_details') return c.redirect(next ?? '/account', 303);
    return render(c, { title: 'Sign in with a passkey | NaiView', robots: 'noindex, nofollow', area: 'bare', passkeys: true }, <PasskeySignInPage audience={audience} next={next} csrf={csrfToken(c)} />);
  });

  r.post('/signin/passkey/options', async (c) => {
    const opts = await pk.signinOptions(c.var.deps);
    putCookie(c, CHALLENGE, opts.challengeId, { sameSite: 'Strict', maxAgeSec: pk.PASSKEY.challengeMin * 60 });
    return c.json({ options: opts.options });
  });

  r.post('/signin/passkey', async (c) => {
    const challengeId = readCookie(c, CHALLENGE);
    if (!challengeId || !isId(challengeId)) return c.json({ error: 'That took too long. Try again.' }, 400);
    dropCookie(c, CHALLENGE);
    const body = await jsonBody(c);
    const result = await pk.signInWithPasskey(c.var.deps, challengeId, body.response, ipPrefix(clientIp(c)));
    if (result.kind === 'error') return c.json({ error: result.message }, 400);
    const next = typeof body.next === 'string' ? body.next : null;
    const done = await finishSignIn(c, { userId: result.userId, needsDetails: result.needsDetails, nextPath: next, audience: audienceOf(c.req.query('as')) }, { method: 'passkey' });
    return c.json({ next: done.headers.get('location') ?? '/account' });
  });

  r.post('/account/passkeys/options', requireViewer(), async (c) => {
    const opts = await pk.addOptions(c.var.deps, c.var.viewer!);
    if ('kind' in opts) return c.json({ error: opts.message }, 400);
    putCookie(c, CHALLENGE, opts.challengeId, { sameSite: 'Strict', maxAgeSec: pk.PASSKEY.challengeMin * 60 });
    return c.json({ options: opts.options });
  });

  r.post('/account/passkeys', requireViewer(), async (c) => {
    const challengeId = readCookie(c, CHALLENGE);
    if (!challengeId || !isId(challengeId)) return c.json({ error: 'That took too long. Try again.' }, 400);
    dropCookie(c, CHALLENGE);
    const started = await pk.startAddPasskey(c.var.deps, c.var.viewer!, challengeId, (await jsonBody(c)).response, where(c));
    if (started.kind === 'error') return c.json({ error: started.message }, 400);
    return c.json({ next: `/account/passkeys/confirm/${started.id}` });
  });

  const confirmPage = async (c: Ctx, id: string, p: { error?: string; info?: string } = {}, status: 200 | 410 | 422 | 429 = 200) => {
    const view = await confirmationView(c.var.deps, c.var.viewer!, id);
    if (!view || view.action !== 'passkey.add') return c.redirect('/account#passkeys', 303);
    return render(
      c,
      { title: 'Confirm it’s you | NaiView', robots: 'noindex, nofollow' },
      <ConfirmPage
        about="Add a passkey"
        detail={`Made on ${String(view.detail.name)}. You’ll sign in with it or with an email code.`}
        why="We ask again before a new way into your account works."
        masked={view.masked}
        action={`/account/passkeys/confirm/${id}`}
        resendAction={`/account/passkeys/confirm/${id}/resend`}
        cancelHref="/account#passkeys"
        button={{ label: 'Add passkey', icon: 'key' }}
        resendAt={view.resendAt}
        csrf={csrfToken(c)}
        {...p}
      />,
      status,
    );
  };

  r.get('/account/passkeys/confirm/:id', requireViewer(), (c) => (isId(c.req.param('id')) ? confirmPage(c, c.req.param('id')) : c.redirect('/account#passkeys', 303)));

  r.post('/account/passkeys/confirm/:id', requireViewer(), async (c) => {
    const id = c.req.param('id');
    if (!isId(id)) return c.redirect('/account#passkeys', 303);
    const code = str(await c.req.parseBody(), 'code', 20).replace(/\D/g, '');
    if (code.length !== 6) return confirmPage(c, id, { error: 'Enter all 6 digits of the code.' }, 422);
    const viewer = c.var.viewer!;
    const at = where(c);
    let added = false;
    const result = await useConfirmation(c.var.deps, viewer, id, code, async (tx, done) => {
      if (done.action !== 'passkey.add') throw new Error('not a passkey confirmation');
      added = await pk.addConfirmedPasskey(tx, viewer.id, done.detail, at, c.var.deps.now());
    });
    if (result.kind === 'done') {
      setFlash(c, added ? 'passkey_added' : 'passkey_not_added');
      return c.redirect('/account#passkeys', 303);
    }
    if (result.kind === 'gone') return c.redirect('/account#passkeys', 303);
    return confirmPage(c, id, { error: result.message }, result.kind === 'wrong' ? 422 : 410);
  });

  r.post('/account/passkeys/confirm/:id/resend', requireViewer(), async (c) => {
    const id = c.req.param('id');
    if (!isId(id)) return c.redirect('/account#passkeys', 303);
    const sent = await resendConfirmation(c.var.deps, c.var.viewer!, id);
    if (sent.kind === 'gone') return c.redirect('/account#passkeys', 303);
    if (sent.kind === 'error') return confirmPage(c, id, { info: sent.message }, 429);
    return confirmPage(c, id, { info: MSG.resent(c.var.viewer!.emailMasked) });
  });

  r.post('/account/passkeys/:id/remove', requireViewer(), async (c) => {
    const id = c.req.param('id');
    if (!isId(id)) {
      setFlash(c, 'passkey_gone');
      return c.redirect('/account#passkeys', 303);
    }
    // With two-step sign-in on, removing a passkey needs the second step just before (section 58).
    const view = await twoStepView(c.var.deps, c.var.viewer!.id);
    if (view.on && view.method === 'passkey' && view.passkeys <= 1) {
      setFlash(c, 'passkey_last');
      return c.redirect('/account#passkeys', 303);
    }
    if (view.on) return askSecondStep(c, `passkey:${id}`);
    setFlash(c, (await pk.removePasskey(c.var.deps, c.var.viewer!, id, where(c))) ? 'passkey_removed' : 'passkey_gone');
    return c.redirect('/account#passkeys', 303);
  });

  // Confirm it's you with a passkey of this account, then make the one change asked for.
  r.post('/account/two-step/passkey', requireViewer(), async (c) => {
    const act = readAct(c.req.query('do'));
    if (!act) return c.json({ error: 'Something went wrong. Go back and try again.' }, 400);
    const challengeId = readCookie(c, CHALLENGE);
    if (!challengeId || !isId(challengeId)) return c.json({ error: 'That took too long. Try again.' }, 400);
    dropCookie(c, CHALLENGE);
    const viewer = c.var.viewer!;
    const body = await jsonBody(c);
    const result = await pk.signInWithPasskey(c.var.deps, challengeId, body.response, ipPrefix(clientIp(c)));
    if (result.kind === 'error') return c.json({ error: result.message }, 400);
    if (result.userId !== viewer.id) return c.json({ error: 'That passkey is on another account. Use one of yours.' }, 400);
    await markSecondStep(c.var.deps.db, viewer.sessionId, c.var.deps.now());
    return c.json({ next: await doAct(c, act, safeNextPath(typeof body.next === 'string' ? body.next : '', '/business')) });
  });

  return r;
}
