/** Composes the application: platform middleware, module routes, event handlers and error pages. Runtime-neutral. */
import { Hono, type MiddlewareHandler } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { HTTPException } from 'hono/http-exception';
import type { Deps } from './platform/deps';
import { EventBus, sweepSentEvents } from './platform/events';
import type { AppEnv } from './platform/http/context';
import { canonicalPaths, csrfProtection, provideDeps, securityHeaders } from './platform/http/middleware';
import { sweepRateLimits } from './platform/store';
import { commerceRoutes } from './modules/commerce';
import { discoveryRoutes, refreshListingStats } from './modules/discovery';
import { identityEmailHandlers, identityRoutes, sweepIdentity, withViewer } from './modules/identity';
import { pageRoutes } from './modules/pages';
import { reviewEmailHandlers, reviewRoutes } from './modules/reviews';
import { vendorEmailHandlers, vendorRoutes } from './modules/vendors';
import { forbidden, notFound, serverError, StatusPage } from './views/errors';
import { render } from './views/render';

/** Every module's reactions to other modules' events, in one place. */
export function createEventBus(): EventBus {
  const refresh = async (deps: Deps, p: Record<string, unknown>) => {
    if (typeof p.listingId === 'string') await refreshListingStats(deps, p.listingId);
  };
  const bus = new EventBus().on('review.published', refresh).on('review.status_changed', refresh);
  // Emails go last, after the page data they may link to is up to date.
  for (const handlers of [identityEmailHandlers, reviewEmailHandlers, vendorEmailHandlers]) {
    for (const [topic, h] of Object.entries(handlers)) bus.on(topic, h);
  }
  return bus;
}

/** Cron triggers. wrangler.jsonc must list exactly these; a test checks that. */
export const CRONS = { deliver: '*/5 * * * *', housekeeping: '7 * * * *' } as const;

/** Deletes records whose retention has run out (section 13). Safe to run at any time, and twice. */
export async function runHousekeeping(deps: Deps): Promise<Record<string, number>> {
  const now = deps.now();
  const counts = {
    ...(await sweepIdentity(deps)),
    rateLimits: await sweepRateLimits(deps.db, now),
    sentEvents: await sweepSentEvents(deps.db, now),
  };
  deps.log('info', 'housekeeping done', counts);
  return counts;
}

/** What each cron trigger runs. An unknown schedule still delivers events, the safe default. */
export async function runScheduled(deps: Deps, cron: string): Promise<void> {
  if (cron === CRONS.housekeeping) {
    await runHousekeeping(deps);
    return;
  }
  if (cron !== CRONS.deliver) deps.log('warn', 'unknown cron, delivering events', { cron });
  await createEventBus().drainAll(deps);
}

export interface AppOptions {
  bus?: EventBus;
  /** Serves files from public/ (Node only; on Cloudflare, Workers Assets serves them first). */
  assets?: MiddlewareHandler;
  /** How to run work after the response: waitUntil on Workers. Tests pass `inline` to wait for it. */
  defer?: ((p: Promise<unknown>) => void) | 'inline';
}

/** Paths that read the session. Public, cacheable pages never do, so they can't leak one person's page to another. */
const SIGNED_IN_PATHS = ['/signin', '/signin/*', '/signout', '/account', '/account/*', '/business', '/business/*', '/products/:slug/write', '/reviews/*', '/write-a-review'];

export function createApp(deps: Deps, opts: AppOptions = {}) {
  const bus = opts.bus ?? createEventBus();
  const app = new Hono<AppEnv>();

  app.use('*', provideDeps(deps));
  app.use('*', securityHeaders);
  if (opts.assets) {
    app.use('/assets/*', opts.assets);
    app.use('/brand/*', opts.assets);
    app.use('/favicon.svg', opts.assets);
    app.use('/apple-touch-icon.png', opts.assets);
  }
  app.get('/favicon.ico', (c) => c.redirect('/favicon.svg', 301));
  app.use('*', canonicalPaths);
  // Forms are small; anything bigger is refused before it is parsed (section 15).
  app.use('*', bodyLimit({ maxSize: 64 * 1024, onError: (c) => c.text('Too large', 413) }));
  app.use('*', csrfProtection);
  for (const p of SIGNED_IN_PATHS) app.use(p, withViewer);

  // Run waiting events after every request that may have changed something.
  app.use('*', async (c, next) => {
    await next();
    if (c.req.method === 'GET' || c.req.method === 'HEAD') return;
    const work = bus.drain(deps).catch((err) => deps.log('error', 'event drain failed', { error: String(err) }));
    if (opts.defer === 'inline') await work;
    else if (opts.defer) opts.defer(work);
  });

  app.route('/', discoveryRoutes());
  app.route('/', identityRoutes());
  app.route('/', reviewRoutes());
  app.route('/', vendorRoutes());
  app.route('/', commerceRoutes());
  app.route('/', pageRoutes());

  app.notFound((c) => notFound(c));

  app.onError((err, c) => {
    if (err instanceof HTTPException) {
      if (err.status === 403) return forbidden(c, err.message === 'origin' || err.message === 'csrf' ? 'csrf' : 'denied');
      if (err.status === 400) {
        return render(
          c,
          { title: 'Something in the request was wrong | NaiView' },
          <StatusPage icon="alert" tone="warn" title="We couldn’t read that request">
            <p class="sub">Go back, check the form and try again.</p>
          </StatusPage>,
          400,
        );
      }
      return err.getResponse();
    }
    deps.log('error', 'unhandled error', { requestId: c.var.requestId, path: new URL(c.req.url).pathname, error: err instanceof Error ? (err.stack ?? err.message) : String(err) });
    return serverError(c);
  });

  return app;
}
