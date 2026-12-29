import { createMiddleware } from 'hono/factory';
import { HTTPException } from 'hono/http-exception';
import { randomId, randomToken, timingSafeEqual } from '../crypto';
import type { Deps } from '../deps';
import { type AppEnv, type Defer, putCookie, readCookie } from './context';

export function provideDeps(deps: Deps, defer?: Defer) {
  return createMiddleware<AppEnv>(async (c, next) => {
    c.set('deps', deps);
    c.set('later', async (work) => {
      if (defer === 'inline') await work;
      else defer?.(work);
    });
    c.set('viewer', null);
    c.set('staff', null);
    c.set('humanCheck', false);
    const incoming = c.req.header('x-request-id');
    c.set('requestId', incoming && /^[A-Za-z0-9-]{8,64}$/.test(incoming) ? incoming : randomId(12));
    await next();
    c.header('X-Request-Id', c.var.requestId);
  });
}

/**
 * Section 15 headers. Scripts and styles come only from our own files: no inline code anywhere. The one exception is
 * Cloudflare's "are you a person" check, let in only on the page that shows it.
 */
export const securityHeaders = createMiddleware<AppEnv>(async (c, next) => {
  await next();
  const prod = c.var.deps.config.env === 'production';
  const human = c.var.humanCheck ? ' https://challenges.cloudflare.com' : '';
  const csp = [
    "default-src 'self'",
    `script-src 'self'${human}`,
    ...(human ? [`frame-src${human}`] : []),
    "style-src 'self'",
    "img-src 'self' data:",
    "font-src 'self'",
    "connect-src 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
    "base-uri 'none'",
    "object-src 'none'",
    ...(prod ? ['upgrade-insecure-requests'] : []),
  ].join('; ');
  const h = c.res.headers;
  h.set('Content-Security-Policy', csp);
  h.set('X-Content-Type-Options', 'nosniff');
  // Invite, proposal and stop links carry their key in the path: no other site learns it from a page opened from one.
  // Not no-referrer: then browsers send Origin: null on the page's own forms, and the CSRF check refuses them.
  h.set('Referrer-Policy', /^\/(r|proposals|invites\/stop|emails\/stop)\//.test(c.req.path) ? 'same-origin' : 'strict-origin-when-cross-origin');
  h.set('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=(), usb=(), browsing-topics=()');
  h.set('Cross-Origin-Opener-Policy', 'same-origin');
  // Made for other places: /brand/ in emails, badge pictures and /widget/ on business websites. Nothing else may load
  // elsewhere, so an award's check page (/badge/b_…) stays same-origin.
  h.set('Cross-Origin-Resource-Policy', /^\/(brand|widget)\/|^\/badge\/.+\.svg$/.test(c.req.path) ? 'cross-origin' : 'same-origin');
  h.set('X-Frame-Options', 'DENY');
  if (prod) h.set('Strict-Transport-Security', 'max-age=63072000; includeSubDomains; preload');
  if (!h.has('Cache-Control')) h.set('Cache-Control', 'private, no-store');
});

/** A NUL byte in an address is never a real visitor, and PostgreSQL refuses it. */
export const refuseNul = createMiddleware<AppEnv>(async (c, next) => {
  if (/%00|\0/.test(c.req.url)) throw new HTTPException(400);
  await next();
});

/**
 * One address per page: single slashes, no trailing slash, lower case. Old or odd forms answer 301,
 * so search engines see one canonical URL (section 16). Slashes go first: a redirect to
 * "//other.example" would leave the site.
 */
export const canonicalPaths = createMiddleware<AppEnv>(async (c, next) => {
  if (c.req.method === 'GET' || c.req.method === 'HEAD') {
    const url = new URL(c.req.url);
    let path = url.pathname.replace(/\/{2,}/g, '/');
    if (path.length > 1 && path.endsWith('/')) path = path.replace(/\/+$/, '') || '/';
    if (/^\/(products|categories|compare)\//.test(path.toLowerCase()) && path !== path.toLowerCase()) path = path.toLowerCase();
    if (path !== url.pathname) return c.redirect(path + url.search, 301);
  }
  await next();
});

const CSRF_COOKIE = 'nv_csrf';

/** Returns this browser's CSRF token, creating the cookie on first use. Put it in every form. */
export function csrfToken(c: import('./context').Ctx): string {
  const existing = c.var.csrf || readCookie(c, CSRF_COOKIE);
  if (existing && /^[A-Za-z0-9_-]{43}$/.test(existing)) {
    c.set('csrf', existing);
    return existing;
  }
  const token = randomToken(32);
  putCookie(c, CSRF_COOKIE, token, { sameSite: 'Strict', httpOnly: true });
  c.set('csrf', token);
  return token;
}

/**
 * CSRF: SameSite cookies plus a token on every state-changing form (section 15),
 * plus an Origin check against the site the request is for. Applies to every POST, PUT, PATCH and DELETE.
 */
export const csrfProtection = (site: 'public' | 'desk') => createMiddleware<AppEnv>(async (c, next) => {
  const m = c.req.method;
  if (m === 'GET' || m === 'HEAD' || m === 'OPTIONS') return next();
  // One-click stop links: mail providers POST them from elsewhere (RFC 8058). The signed token in the path is the only
  // key and the route checks it, so a forged request without it can change nothing.
  if (m === 'POST' && /^\/(emails|invites|trust\/subprocessors)\/stop\//.test(c.req.path)) return next();
  // A business's own server sends orders here. It reads no cookie: a secret key in the header is the only way in, and a
  // browser on another site can't have it.
  if (site === 'public' && m === 'POST' && c.req.path === '/hooks/orders') return next();
  // The payment company's events: the same, with its signature on the body as the key.
  if (site === 'public' && m === 'POST' && /^\/payments\/events\/[a-z]{2,20}$/.test(c.req.path)) return next();
  const expected = new URL(site === 'desk' ? c.var.deps.config.adminUrl : c.var.deps.config.siteUrl).origin;
  const origin = c.req.header('origin');
  const referer = c.req.header('referer');
  let from: string | null = origin ?? null;
  if (!from && referer) {
    try {
      from = new URL(referer).origin;
    } catch {
      from = null;
    }
  }
  if (from !== expected) throw new HTTPException(403, { message: 'origin' });
  const cookie = readCookie(c, CSRF_COOKIE) ?? '';
  const type = c.req.header('content-type') ?? '';
  let sent = '';
  if (type.startsWith('application/x-www-form-urlencoded') || type.startsWith('multipart/form-data')) {
    const body = await c.req.parseBody();
    sent = typeof body['_csrf'] === 'string' ? body['_csrf'] : '';
  } else {
    sent = c.req.header('x-csrf-token') ?? '';
  }
  if (!cookie || !sent || !timingSafeEqual(cookie, sent)) throw new HTTPException(403, { message: 'csrf' });
  c.set('csrf', cookie);
  await next();
});
