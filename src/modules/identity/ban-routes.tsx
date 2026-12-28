/** The ban page (B14): where a banned account's sign-in lands, and the link in the email. No sign-in: the signed link is the proof. */
import { Hono } from 'hono';
import { type FieldError, str } from '../../platform/forms';
import type { AppEnv, Ctx } from '../../platform/http/context';
import { csrfToken } from '../../platform/http/middleware';
import { notFound, tooMany } from '../../views/errors';
import { render } from '../../views/render';
import { banStateOf, banTokenUser, fileBanAppeal, keepPath } from './bans';
import { LOCK_APPEAL } from './domain';
import { pendingDeletion } from './service';
import { BannedPage } from './views';

const PAGE = { title: 'Your account is banned | NaiView', robots: 'noindex, nofollow' as const };

export function banRoutes() {
  const r = new Hono<AppEnv>();

  const page = async (c: Ctx, userId: string, token: string, p: { body?: string; errors?: FieldError[] } = {}) => {
    const state = await banStateOf(c.var.deps, userId);
    // Lifted: the account signs in as usual again.
    if (!state) return c.redirect('/signin', 303);
    const errors = p.errors ?? [];
    const going = await pendingDeletion(c.var.deps, userId);
    const deletion = going ? { at: going.at, keepHref: await keepPath(c.var.deps, userId, going.at) } : null;
    return render(c, PAGE, <BannedPage state={state} deletion={deletion} token={token} body={p.body ?? ''} errors={errors} sent={c.req.query('appeal') === 'sent'} csrf={csrfToken(c)} />, errors.length ? 422 : 200);
  };

  r.get('/account/ban/:token', async (c) => {
    const token = c.req.param('token');
    const userId = await banTokenUser(c.var.deps, token);
    return userId ? page(c, userId, token) : notFound(c);
  });

  r.post('/account/ban/:token', async (c) => {
    const deps = c.var.deps;
    const token = c.req.param('token');
    const userId = await banTokenUser(deps, token);
    if (!userId) return notFound(c);
    const body = str(await c.req.parseBody(), 'body', LOCK_APPEAL.max * 4);
    const result = await fileBanAppeal(deps, userId, body);
    if (result.kind === 'too_many') return tooMany(c, result.retryAfterSec, 'appeals');
    if (result.kind === 'invalid') return page(c, userId, token, { body, errors: result.errors });
    return c.redirect(`/account/ban/${token}${result.kind === 'ok' ? '?appeal=sent' : ''}`, 303);
  });

  return r;
}
