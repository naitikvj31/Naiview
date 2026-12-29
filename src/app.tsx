/** Composes the application: platform middleware, module routes, event handlers and error pages. Runtime-neutral. */
import { type Context, Hono, type MiddlewareHandler } from 'hono';
import { matchedRoutes } from 'hono/route';
import { bodyLimit } from 'hono/body-limit';
import { HTTPException } from 'hono/http-exception';
import { recordRun, type RunResult, sweepCronRuns } from './platform/cron-log';
import type { Deps, ZoneOf } from './platform/deps';
import { EventBus, sweepSentEvents } from './platform/events';
import { type AppEnv, type Ctx, type Defer, EDGE_TAG, withReaderZone } from './platform/http/context';
import { canonicalPaths, csrfProtection, provideDeps, refuseNul, securityHeaders } from './platform/http/middleware';
import { safeError, stackFrames } from './platform/safe-error';
import { recordServerError, sweepServerErrors } from './platform/server-errors';
import { dailyAuditCheck, sweepRateLimits } from './platform/store';
import { sweepTrust } from './modules/trust';
import { listingById, logoHandlers, sweepDeclinedDrafts, sweepLogos } from './modules/catalog';
import { buyerActivity, commerceRoutes, leadEmailHandlers, runDemoClock, sweepConversions, sweepDemoSlots, sweepInterest, sweepLeads } from './modules/commerce';
import { communityHandlers, communityRoutes, sendFollowed, sweepFollows } from './modules/community';
import { deskHandlers, deskRoutes } from './modules/desk';
import { discoveryRoutes, manualRedirects, refreshListingStats, rerankMoved, sweepTrustMaps } from './modules/discovery';
import { banRoutes, emailChangeRoutes, finishEmailChanges, identityEmailHandlers, identityRoutes, memberZone, passkeyRoutes, passwordRoutes, requireViewer, sweepBans, sweepIdentity, twoStepRoutes, withViewer } from './modules/identity';
import { insightsRoutes } from './modules/insights';
import { apiPages, apiRoutes, sweepApi } from './modules/api';
import { automationHandlers, automationRoutes, runAutomations, sweepAutomations } from './modules/automations';
import { billingHandlers, billingRoutes, runBilling } from './modules/billing';
import { invitesHandlers, invitesRoutes, sweepInvites, waitingFor } from './modules/invites';
import { helpRoutes, sweepHelp } from './modules/help';
import { safetyHandlers, safetyRoutes, sweepSafety } from './modules/safety';
import { statusRoutes, sweepStatus } from './modules/status';
import { shortlistRoutes } from './modules/shortlists';
import { supportHandlers, supportRoutes, sweepSupport } from './modules/support';
import { noticeHandlers, noticeRoutes, sendNotices, sweepNotices } from './modules/notices';
import { newsHandlers, newsRoutes, sendNews, sweepNews } from './modules/news';
import { pageRoutes } from './modules/pages';
import { mayUploadProof, privacyHandlers, privacyRoutes, recoveryRoutes, sweepPrivacy } from './modules/privacy';
import { awardHandlers, keptHandlers, promiseRoutes } from './modules/promises';
import { badgeHandlers, liveListingIdsOf, reviewHandlers, reviewRoutes, sweepReviews, writerOf } from './modules/reviews';
import { accessGate, askAccessReview, staffHandlers, staffRoutes, staffZone, sweepStaff } from './modules/staff';
import { proposalHandlers, proposalRoutes, sweepSales } from './modules/sales';
import { agencyGate, billingAccess, businessRoleOf, canEditListing, clientsInConflict, checkDomains, endSanctions, insiderOf, roleFor, sendWeeklies, sweepAgencies, sweepDisputes, sweepTeam, vendorEmailHandlers, vendorRoutes } from './modules/vendors';
import { forbidden, notFound, serverError, StatusPage } from './views/errors';
import { render } from './views/render';

/** Every module's reactions to other modules' events, in one place. */
export function createEventBus(): EventBus {
  const refresh = async (deps: Deps, p: Record<string, unknown>) => {
    if (typeof p.listingId === 'string') await refreshListingStats(deps, p.listingId);
  };
  // A review that comes down, or goes back up, must leave every copy of the pages that showed it (section 26).
  // New reviews don't purge: they show within 15 minutes anyway.
  const purge = async (deps: Deps, p: Record<string, unknown>) => {
    const listing = typeof p.listingId === 'string' ? await listingById(deps.db, p.listingId) : undefined;
    if (listing) await deps.edge.purge([EDGE_TAG.listing(listing.id), EDGE_TAG.category(listing.primaryCategoryId), EDGE_TAG.lists]);
  };
  // A profile turned on or off changes the name links on every product page with one of the person's reviews.
  const purgeAuthor = async (deps: Deps, p: Record<string, unknown>) => {
    const ids = typeof p.userId === 'string' ? await liveListingIdsOf(deps.db, p.userId) : [];
    if (ids.length) await deps.edge.purge(ids.map(EDGE_TAG.listing));
  };
  // A moved review leaves one product's numbers and pages and joins another's.
  const reviewMoved = async (deps: Deps, p: Record<string, unknown>) => {
    for (const listingId of [p.fromListingId, p.listingId]) {
      await refresh(deps, { listingId });
      await purge(deps, { listingId });
    }
  };
  const purgeCategory = async (deps: Deps, p: Record<string, unknown>) => {
    if (typeof p.categoryId === 'string') await deps.edge.purge([EDGE_TAG.category(p.categoryId), EDGE_TAG.lists]);
  };
  // A product moved to another category leaves the old one's ranks and pages; listing.changed purges the new one's.
  const listingMoved = async (deps: Deps, p: Record<string, unknown>) => {
    if (typeof p.listingId !== 'string' || typeof p.from !== 'string') return;
    await rerankMoved(deps, p.listingId, p.from);
    await deps.edge.purge([EDGE_TAG.category(p.from)]);
  };
  const bus = new EventBus()
    .on('review.published', refresh)
    .on('review.status_changed', refresh)
    .on('review.status_changed', purge)
    // An edit changes stars and words in place: the counts and every copy of the page that showed the old ones.
    .on('review.edited', refresh)
    .on('review.edited', purge)
    // An erased account's reviews: deleted ones leave the counts, kept ones change name.
    .on('review.erased', refresh)
    .on('review.source_changed', refresh)
    .on('review.source_changed', purge)
    .on('review.erased', purge)
    .on('review.moved', reviewMoved)
    .on('listing.changed', purge)
    .on('profile.changed', purgeAuthor)
    .on('category.changed', purgeCategory)
    .on('listing.moved', listingMoved);
  // Emails go last, after the page data they may link to is up to date.
  for (const handlers of [identityEmailHandlers, reviewHandlers, badgeHandlers, vendorEmailHandlers, logoHandlers, leadEmailHandlers, privacyHandlers, invitesHandlers, safetyHandlers, supportHandlers, awardHandlers, keptHandlers, staffHandlers, noticeHandlers, newsHandlers, deskHandlers, communityHandlers, automationHandlers, proposalHandlers, billingHandlers(billingAccess)]) {
    for (const [topic, h] of Object.entries(handlers)) bus.on(topic, h);
  }
  return bus;
}

/** The zone of whoever an email goes to: their account's, or theirs on the team. */
export const recipientZone: ZoneOf = async (deps, email) => (await memberZone(deps, email)) ?? (await staffZone(deps, email));

/** Cron triggers. wrangler.jsonc must list exactly these; a test checks that. */
export const CRONS = { deliver: '*/5 * * * *', housekeeping: '7 * * * *' } as const;

/** Deletes records whose retention has run out (section 13). Safe to run at any time, and twice. */
/** A turned-down new listing stays on the business's home page with the reason this long. */
const DECLINED_DRAFT_DAYS = 30;

export async function runHousekeeping(deps: Deps): Promise<Record<string, number>> {
  const now = deps.now();
  // One step that fails must not leave the ones after it undone, hour after hour. The run still counts as failed.
  const counts: Record<string, number> = {};
  const failed: string[] = [];
  const step = async (name: string, run: () => Promise<Record<string, number>>) => {
    try {
      Object.assign(counts, await run());
    } catch (err) {
      failed.push(`${name}: ${safeError(err)}`);
      deps.log('error', 'housekeeping step failed', { step: name, error: safeError(err) });
    }
  };
  await step('sweepIdentity', () => sweepIdentity(deps));
  await step('finishEmailChanges', () => finishEmailChanges(deps));
  await step('sweepBans', () => sweepBans(deps));
  await step('sweepStaff', () => sweepStaff(deps));
  await step('askAccessReview', () => askAccessReview(deps));
  await step('sweepReviews', () => sweepReviews(deps));
  await step('sweepPrivacy', () => sweepPrivacy(deps));
  await step('sweepInvites', () => sweepInvites(deps));
  await step('sweepTrust', () => sweepTrust(deps));
  await step('sweepSafety', () => sweepSafety(deps));
  await step('sweepStatus', () => sweepStatus(deps));
  await step('sweepHelp', () => sweepHelp(deps));
  await step('sweepSupport', () => sweepSupport(deps));
  await step('sweepTeam', () => sweepTeam(deps));
  await step('sweepAgencies', () => sweepAgencies(deps));
  await step('endSanctions', () => endSanctions(deps));
  await step('sweepDisputes', () => sweepDisputes(deps));
  await step('sendWeeklies', () => sendWeeklies(deps));
  await step('checkDomains', () => checkDomains(deps));
  await step('sweepTrustMaps', () => sweepTrustMaps(deps));
  await step('sweepNotices', () => sweepNotices(deps));
  await step('sweepFollows', () => sweepFollows(deps));
  await step('sendFollowed', () => sendFollowed(deps));
  await step('sweepAutomations', () => sweepAutomations(deps));
  await step('sweepApi', () => sweepApi(deps));
  await step('conversions', async () => ({ conversions: await sweepConversions(deps.db, now) }));
  await step('sweepNews', () => sweepNews(deps));
  await step('sweepSales', () => sweepSales(deps));
  // Renewals, retries and the end of the 7 days run with the rest, every hour.
  await step('runBilling', () => runBilling(deps));
  await step('leadDetails', async () => ({ leadDetails: await sweepLeads(deps) }));
  await step('demoSlots', async () => ({ demoSlots: await sweepDemoSlots(deps) }));
  await step('interestVisits', async () => ({ interestVisits: await sweepInterest(deps) }));
  await step('declinedListings', async () => ({ declinedListings: await sweepDeclinedDrafts(deps.db, new Date(now.getTime() - DECLINED_DRAFT_DAYS * 86_400_000)) }));
  await step('logoAnswers', async () => ({ logoAnswers: await sweepLogos(deps) }));
  await step('rateLimits', async () => ({ rateLimits: await sweepRateLimits(deps.db, now) }));
  await step('auditChecks', async () => ({ auditChecks: await dailyAuditCheck(deps.db, now) }));
  await step('sentEvents', async () => ({ sentEvents: await sweepSentEvents(deps.db, now) }));
  await step('jobRuns', async () => ({ jobRuns: await sweepCronRuns(deps.db, now) }));
  await step('serverErrors', async () => ({ serverErrors: await sweepServerErrors(deps.db, now) }));
  deps.log('info', 'housekeeping done', counts);
  if (failed.length) throw new Error(failed.join('; '));
  return counts;
}

/** "proof files 2, sessions 1": what a housekeeping run changed. */
const inWords = (counts: Record<string, number>) =>
  Object.entries(counts)
    .filter(([, n]) => n > 0)
    .map(([k, n]) => `${k.replace(/[A-Z]/g, (l) => ` ${l.toLowerCase()}`)} ${n}`)
    .join(', ') || 'Nothing was due';

/** What each cron trigger runs. An unknown schedule still delivers events, the safe default. */
export async function runScheduled(deps: Deps, cron: string): Promise<void> {
  if (cron === CRONS.housekeeping) return recordRun(deps, 'housekeeping', async () => ({ note: inWords(await runHousekeeping(deps)) }));
  if (cron !== CRONS.deliver) deps.log('warn', 'unknown cron, delivering events', { cron });
  return recordRun(deps, 'deliver', () => deliver(deps));
}

async function deliver(deps: Deps): Promise<RunResult> {
  // A problem queueing notices or news must not hold up every other email.
  let problem: string | undefined;
  const failed = (what: string) => (err: unknown) => {
    problem = `${what}: ${safeError(err)}`;
    deps.log('error', what, { error: safeError(err) });
  };
  const queued = await sendNotices(deps).catch(failed('Queueing notices failed'));
  if (queued && queued.policyEmails + queued.subprocessorEmails) deps.log('info', 'notices queued', queued);
  const news = await sendNews(deps).catch(failed('Queueing news failed'));
  if (news?.newsEmails) deps.log('info', 'news queued', news);
  const demos = await runDemoClock(deps).catch(failed('Demo reminders failed'));
  if (demos) deps.log('info', 'demo reminders queued', { demos });
  const bus = createEventBus();
  let n = await bus.drainAll(deps);
  // After the emails that wait: a business's slow webhook must not hold them up.
  const ran = await runAutomations(deps).catch(failed('Running automations failed'));
  if (ran) {
    deps.log('info', 'automations ran', { automationRuns: ran });
    n += await bus.drainAll(deps);
  }
  return { note: n ? `Events delivered: ${n}` : 'Nothing was waiting', problem };
}

export interface AppOptions {
  bus?: EventBus;
  /** Serves files from public/ (Node only; on Cloudflare, Workers Assets serves them first). */
  assets?: MiddlewareHandler;
  defer?: Defer;
}

/** Paths that read the session. Public, cacheable pages never do, so they can't leak one person's page to another. */
const SIGNED_IN_PATHS = ['/signin', '/signin/*', '/signout', '/account', '/account/*', '/business', '/business/*', '/products/:slug/write', '/products/:slug/demo', '/reviews/*', '/write-a-review', '/appeals/*', '/r/*', '/support', '/support/*'];

/** Forms are small; anything bigger is refused before it is parsed (section 15). */
const smallBodies = bodyLimit({ maxSize: 64 * 1024, onError: (c) => c.text('Too large', 413) });

/** Forms that can carry a proof file: 5 MB, and room for the text around it. */
const fileBodies = bodyLimit({
  maxSize: 5.5 * 1024 * 1024,
  onError: (c) =>
    render(
      c as Ctx,
      { title: 'That file is too big | NaiView', robots: 'noindex, nofollow' },
      <StatusPage icon="alert" tone="warn" title="That file is too big">
        <p class="sub">Go back and choose one under 5 MB. What you wrote is still in the form.</p>
      </StatusPage>,
      413,
    ),
});
const FILE_FORMS = /^\/(products\/[^/]+\/write|account\/reviews\/[^/]+\/(fix|respond|claim)|account\/privacy\/requests\/PR-[0-9A-Z]{6}\/proof|appeals\/new|business\/claims\/CL-[0-9A-Z]{6}\/files)$/;

/** A support case: up to 3 files of 10 MB each, and room for the text around them. */
const supportBodies = bodyLimit({
  maxSize: 31 * 1024 * 1024,
  onError: (c) =>
    render(
      c as Ctx,
      { title: 'Those files are too big | NaiView', robots: 'noindex, nofollow' },
      <StatusPage icon="alert" tone="warn" title="Those files are too big">
        <p class="sub">Go back and attach up to 3 files, each under 10 MB. What you wrote is still in the form.</p>
      </StatusPage>,
      413,
    ),
});

/** A customer list or conversions: up to 500 KB of CSV, and room for the form around it. */
const csvBodies = bodyLimit({
  maxSize: 600 * 1024,
  onError: (c) =>
    render(
      c as Ctx,
      { title: 'That file is too big | NaiView', robots: 'noindex, nofollow' },
      <StatusPage icon="alert" tone="warn" title="That file is too big">
        <p class="sub">Go back and choose a CSV file under 500 KB. You can split a long list and check each part.</p>
      </StatusPage>,
      413,
    ),
});
const CSV_FORMS = /^\/business\/listings\/[^/]+\/(invites\/check|visits\/conversions)$/;

/** A logo: 512 KB, and room for the form around it. */
const logoBodies = bodyLimit({
  maxSize: 520 * 1024,
  onError: (c) =>
    render(
      c as Ctx,
      { title: 'That picture is too big | NaiView', robots: 'noindex, nofollow' },
      <StatusPage icon="alert" tone="warn" title="That picture is too big">
        <p class="sub">Go back and choose a logo under 512 KB.</p>
      </StatusPage>,
      413,
    ),
});
const LOGO_FORM = /^\/business\/listings\/[^/]+\/logo$/;

/** Account recovery for a business owner: one proof file of 10 MB, from a browser whose recovery is asking. */
const recoveryBodies = bodyLimit({
  maxSize: 10.5 * 1024 * 1024,
  onError: (c) =>
    render(
      c as Ctx,
      { title: 'That file is too big | NaiView', robots: 'noindex, nofollow' },
      <StatusPage icon="alert" tone="warn" title="That file is too big">
        <p class="sub">Go back and choose one under 10 MB.</p>
      </StatusPage>,
      413,
    ),
});

/** Only someone signed in may send a large body, and only to a form that takes a file. Needs withViewer before it. */
const bodyLimits: MiddlewareHandler<AppEnv> = async (c, next) => {
  if (c.req.path === '/signin/recover/answer' && c.req.method === 'POST' && (await mayUploadProof(c))) return recoveryBodies(c, next);
  if (!c.var.viewer) return smallBodies(c, next);
  if (FILE_FORMS.test(c.req.path)) return fileBodies(c, next);
  if (c.req.path === '/support/new') return supportBodies(c, next);
  if (LOGO_FORM.test(c.req.path)) return logoBodies(c, next);
  return (CSV_FORMS.test(c.req.path) ? csvBodies : smallBodies)(c, next);
};

/** Runs waiting events after every request that may have changed something. */
function drainAfterWrites(deps: Deps, bus: EventBus): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    await next();
    if (c.req.method === 'GET' || c.req.method === 'HEAD') return;
    // A handler may emit the next step (a built copy, then its email); a few passes deliver that now, not at the next cron.
    await c.var.later(bus.drainAll(deps, 3).catch((err) => deps.log('error', 'event drain failed', { error: safeError(err) })));
  };
}

/** "GET /products/:slug/reviews": the pattern, never the address, which can hold a key or a name. */
const routeOf = (c: Ctx) => `${c.req.method} ${matchedRoutes(c).find((r) => r.method !== 'ALL')?.path ?? '(no route)'}`;

/** A crash in the log and on the reliability page, by route and request id. */
async function noteCrash(c: Ctx, deps: Deps, site: 'site' | 'desk', err: unknown): Promise<void> {
  const route = routeOf(c);
  deps.log('error', 'unhandled error', { requestId: c.var.requestId, site, route, error: safeError(err), stack: stackFrames(err) });
  await c.var.later(recordServerError(deps, { ref: c.var.requestId, site, route, err }));
}

function handleErrors(app: Hono<AppEnv>, deps: Deps, site: 'site' | 'desk'): void {
  app.notFound((c) => notFound(c));
  app.onError(async (err, c) => {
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
    await noteCrash(c, deps, site, err);
    return serverError(c);
  });
}

export function createSite(deps: Deps, opts: AppOptions, bus: EventBus) {
  const app = new Hono<AppEnv>();

  app.use('*', provideDeps(deps, opts.defer));
  app.use('*', securityHeaders);
  if (opts.assets) {
    app.use('/assets/*', opts.assets);
    app.use('/brand/*', opts.assets);
    app.use('/widget/v1.js', opts.assets);
    app.use('/favicon.svg', opts.assets);
    app.use('/apple-touch-icon.png', opts.assets);
  }
  app.get('/favicon.ico', (c) => c.redirect('/favicon.svg', 301));
  // Before sessions, forms and redirects: the API answers by itself, so none of them can ever apply to it.
  app.use('/v1/*', drainAfterWrites(deps, bus));
  app.route('/', apiRoutes({ failed: (c, err) => noteCrash(c, deps, 'site', err) }));
  app.use('*', refuseNul);
  app.use('*', canonicalPaths);
  for (const p of SIGNED_IN_PATHS) app.use(p, withViewer, withReaderZone);
  app.use('*', bodyLimits);
  app.use('*', csrfProtection('public'));
  app.use('*', drainAfterWrites(deps, bus));
  app.use('*', manualRedirects);
  // Before every business page, so what an agency may open is decided in one place.
  app.use('/business/*', agencyGate);

  app.route('/', discoveryRoutes());
  app.route('/', identityRoutes({ businessRole: businessRoleOf }));
  app.route('/', passwordRoutes());
  app.route('/', passkeyRoutes());
  app.route('/', twoStepRoutes());
  app.route('/', emailChangeRoutes());
  app.route('/', banRoutes());
  app.route('/', supportRoutes());
  app.route('/', privacyRoutes());
  app.route('/', recoveryRoutes());
  app.route('/', reviewRoutes({ teams: insiderOf, clients: clientsInConflict, invites: waitingFor }));
  // Owners, admins and editors answer questions for their business, as they reply to reviews.
  app.route('/', communityRoutes({ teams: insiderOf, speaksFor: async (d, userId, listing) => canEditListing(await roleFor(d, userId, listing)) }));
  app.route('/', vendorRoutes({ buyers: buyerActivity }));
  app.route('/', commerceRoutes());
  app.route('/', invitesRoutes());
  app.route('/', automationRoutes());
  app.route('/', apiPages());
  app.route('/', billingRoutes(billingAccess));
  app.route('/', insightsRoutes());
  app.route('/', shortlistRoutes());
  app.route('/', safetyRoutes({ member: requireViewer(), writerOf }));
  app.route('/', statusRoutes());
  app.route('/', helpRoutes());
  app.route('/', promiseRoutes());
  app.route('/', pageRoutes());
  app.route('/', noticeRoutes());
  app.route('/', newsRoutes());
  app.route('/', proposalRoutes());

  handleErrors(app, deps, 'site');
  return app;
}

/** The staff desk: its own site (admin.naiview.com), so staff cookies never reach public pages and search engines never see it. */
function createDesk(deps: Deps, opts: AppOptions, bus: EventBus) {
  const app = new Hono<AppEnv>();

  app.use('*', provideDeps(deps, opts.defer));
  app.use('*', securityHeaders);
  app.use('*', async (c, next) => {
    await next();
    c.header('X-Robots-Tag', 'noindex, nofollow');
  });
  if (opts.assets) {
    app.use('/assets/*', opts.assets);
    app.use('/favicon.svg', opts.assets);
  }
  app.get('/robots.txt', (c) => c.text('User-agent: *\nDisallow: /\n'));
  app.use('*', refuseNul);
  app.use('*', smallBodies);
  app.use('*', accessGate);
  app.use('*', withReaderZone);
  app.use('*', csrfProtection('desk'));
  app.use('*', drainAfterWrites(deps, bus));

  app.route('/', staffRoutes());
  app.route('/', deskRoutes());

  handleErrors(app, deps, 'desk');
  return app;
}

/** On Workers the request carries an execution context; in Node and in tests it doesn't. */
function executionCtxOf(c: Context) {
  try {
    return c.executionCtx;
  } catch {
    return undefined;
  }
}

/** One Worker serves both sites; the host decides which one answers. */
export function createApp(deps: Deps, opts: AppOptions = {}) {
  const bus = opts.bus ?? createEventBus();
  const site = createSite(deps, opts, bus);
  const desk = createDesk(deps, opts, bus);
  const deskHost = new URL(deps.config.adminUrl).host;
  const app = new Hono();
  app.all('*', (c) => (new URL(c.req.url).host === deskHost ? desk : site).fetch(c.req.raw, c.env, executionCtxOf(c)));
  return app;
}
