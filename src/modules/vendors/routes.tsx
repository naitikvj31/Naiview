/** Business HTTP interface: home, find and claim a listing, listing dashboard. */
import { Hono } from 'hono';
import type { MiddlewareHandler } from 'hono';
import { type AppEnv, type Ctx, cachePublic, clientIp, ipPrefix } from '../../platform/http/context';
import { type FieldError, str } from '../../platform/forms';
import { csrfToken } from '../../platform/http/middleware';
import { formatDate } from '../../platform/text';
import { notFound, tooMany } from '../../views/errors';
import { absUrl, render } from '../../views/render';
import { Alert, Button, Card, Chip, CsrfField, Icon, LinkButton, LogoTile } from '../../views/ui';
import { allCategories, categoryById, changesOf, checkListingDetails, LOGO_COLORS, type ListingRow, listingBySlug, listingsByIds, logosOf, MAX_PLANS, openFixesFor, requestsBy, searchListings, TEAM_SIZES } from '../catalog';
import { businessGraceEnds, requireViewer, takeFlash, twoStepSince } from '../identity';
import { fileReport, findByPublicId, isLive, isPublicId, listPublished, repliesFor, replyCounts, replyRateFor, REPLY_MAX, ReportPage, ReportSentPage, reportOf, reviewPulse, saveReply, STATUS_LABEL, statusCounts, VENDOR_REASONS } from '../reviews';
import { healthOf } from './dashboard';
import { type Buyers, type DashboardData, HealthCard, KpiTiles, NeedsYou, WeeklyReviews } from './dashboard-views';
import type { Db } from '../../platform/db/client';
import { canEditListing, canManageTeam, REQUEST_ROLES } from './domain';
import { changeLine, changeRoutes, decisionLine } from './change-routes';
import { fixRoutes } from './fixes';
import { LogoCard, logoRoutes } from './logo-routes';
import { draftNote, newListingRoutes } from './new-listing';
import { stepFirst } from './step-up';
import { agencyAsks, seatOf } from './agency';
import { roleIn } from './agency-gate';
import { agencyRoutes } from './agency-routes';
import { requestsWaiting } from './team';
import { companyStepDue } from './security';
import { companyStepGate, securityRoutes } from './security-routes';
import { teamRoutes } from './team-routes';
import { disputeRoutes } from './dispute-routes';
import { disputesOf, openDisputeOf } from './disputes';
import { firstJoinedAt, vendorById } from './repo';
import { activeSanctions } from './sanctions';
import { SanctionNotices } from './sanction-views';
import * as svc from './service';
import { selling } from '../billing';
import { type DetailsValues, ForBusinessesPage, type InboxTab, ListingDetailsPage, type PlanValues, ReviewsInboxPage } from './views';

const META = { robots: 'noindex, nofollow' as const, area: 'business' as const };
/** A name or category decision stays on the dashboard this long. */
const CHANGE_NEWS_DAYS = 14;

const DETAILS_DONE: Record<string, string> = {
  saved: 'Saved. Your public page shows it within a minute.',
  logo: 'Logo sent. We’ll email you when our team has checked it.',
  'logo-gone': 'Logo removed. Buyers see your initials.',
};

/** Business pages note the team's network, so a review of the business's own product from it gets a person's look. */
const noteTeamNetwork: MiddlewareHandler<AppEnv> = async (c, next) => {
  await next();
  const v = c.var.viewer;
  if (!v || c.req.method !== 'GET') return;
  await c.var.later(svc.noteNetwork(c.var.deps, v.id, ipPrefix(clientIp(c))).catch((err) => c.var.deps.log('warn', 'team network not noted', { error: String(err) })));
};

/** Numbers other modules own. app.tsx passes them in, so vendors needs no import of commerce. */
export interface VendorFeeds {
  buyers?: (db: Db, listingId: string, now: Date) => Promise<Buyers>;
}

/** J08: business team members turn on two-step sign-in within 7 days of joining; after that, team changes and removal requests need it. */
function TwoStepDue(props: { by: Date; now: Date; team?: string }) {
  const late = props.now >= props.by;
  const after = props.team ? `${props.team} asks everyone for it. After that, the business pages wait until it’s on.` : 'After that, team changes and removal requests need it.';
  return (
    <Alert tone={late ? 'warn' : 'info'} title={late ? 'Turn on two-step sign-in' : `Turn on two-step sign-in by ${formatDate(props.by)}`}>
      {late ? 'Team changes and removal requests need it now.' : after} <a href="/account/two-step">Turn it on</a>, it takes two minutes.
    </Alert>
  );
}

export function vendorRoutes(feeds: VendorFeeds = {}) {
  const r = new Hono<AppEnv>();
  r.use('/business', noteTeamNetwork, companyStepGate);
  r.use('/business/*', noteTeamNetwork, companyStepGate);
  newListingRoutes(r);
  teamRoutes(r);
  securityRoutes(r);
  fixRoutes(r);
  changeRoutes(r);
  disputeRoutes(r);
  agencyRoutes(r);

  // Public and cacheable, so it lives apart from /business, which is private to each signed-in person.
  r.get('/for-businesses', (c) => {
    cachePublic(c, 3600);
    return render(
      c,
      {
        title: 'List your business on NaiView for free | NaiView',
        description: 'Claim your free NaiView page with a work email, reply to reviews and add website buttons. Money never changes a rating or removes an honest review.',
        canonical: absUrl(c, '/for-businesses'),
        robots: 'index, follow',
        area: 'business',
      },
      <ForBusinessesPage open={!!selling(c.var.deps)} />,
    );
  });

  r.get('/business', requireViewer('business'), async (c) => {
    const id = c.var.viewer!.id;
    const [mine, asked, waiting, twoStepOn, joinedAt, companyDue, disputes, agencyWaiting, seat] = await Promise.all([
      svc.myListings(c.var.deps, id),
      requestsBy(c.var.deps.db, id),
      requestsWaiting(c.var.deps, id),
      twoStepSince(c.var.deps.db, id),
      firstJoinedAt(c.var.deps.db, id),
      companyStepDue(c.var.deps.db, id, c.var.deps.now()),
      disputesOf(c.var.deps, id),
      agencyAsks(c.var.deps, id),
      seatOf(c.var.deps.db, c.var.viewer!),
    ]);
    const firstDue = [...companyDue].sort((a, b) => a.due.getTime() - b.due.getTime())[0];
    const requests = new Map(asked.map((a) => [a.listing.id, a.request]));
    const sent = asked.find((a) => a.listing.slug === c.req.query('sent') && !a.request.declinedAt)?.listing;
    const joined = c.req.query('joined') === '1' && mine.some((m) => m.status === 'active');
    const flash = sent ? `Thanks. A person checks ${sent.name} before it goes live, and we email you when it does.` : joined ? 'You’re on the team now. Its listings are below.' : takeFlash(c);
    const onTeam = mine.some((m) => m.status === 'active');
    return render(
      c,
      { ...META, title: 'Your business listings | NaiView' },
      <div class="wrap">
        {flash ? <Alert tone="ok" role="status">{flash}</Alert> : null}
        {onTeam && !twoStepOn && firstDue ? (
          <TwoStepDue by={firstDue.due} now={c.var.deps.now()} team={firstDue.name} />
        ) : onTeam && !twoStepOn && joinedAt ? (
          <TwoStepDue by={businessGraceEnds(joinedAt)} now={c.var.deps.now()} />
        ) : null}
        {waiting.map((w) => (
          <Alert tone="info" title={`${w.n === 1 ? '1 person is' : `${w.n} people are`} asking to join ${w.name}`}>
            <a href={`/business/team/${w.vendorId}`}>Let them in or turn them down</a>
          </Alert>
        ))}
        {agencyWaiting.map((w) => (
          <Alert tone="info" title={`${w.agency} asks to work on ${w.business}’s page`}>
            <a href={`/business/agencies/${w.vendorId}`}>Answer {w.agency}</a>
          </Alert>
        ))}
        {disputes.map((d) => (
          <Alert tone="warn" title={d.side === 'business' ? `Someone disputes who owns ${d.product}` : `Your dispute about ${d.product} is open`}>
            Send documents by {formatDate(d.dueAt)}. <a href={`/business/claims/${d.ref}`}>See claim {d.ref}</a>
          </Alert>
        ))}
        <div class="row row-between">
          <div class="stack stack-sm">
            <h1 class="h1">Your business listings</h1>
            <p class="sub">Signed in as {c.var.viewer!.emailMasked}.</p>
          </div>
          <div class="row">
            <LinkButton href="/business/claim" icon="search">
              Find and claim a listing
            </LinkButton>
            <LinkButton href="/business/new" kind="secondary">
              List a new product
            </LinkButton>
            {mine.some((m) => m.status === 'active' && REQUEST_ROLES.includes(m.role)) ? (
              <LinkButton href="/business/my-day" kind="secondary" icon="mail">
                My day
              </LinkButton>
            ) : null}
            {onTeam ? (
              <LinkButton href="/business/team" kind="secondary" icon="users">
                Team
              </LinkButton>
            ) : null}
            {seat?.status === 'active' ? (
              <LinkButton href="/business/agency" kind="secondary" icon="shop">
                {seat.agency.name} workspace
              </LinkButton>
            ) : null}
            {mine.some((m) => m.status === 'active' && (m.role === 'owner' || m.role === 'billing')) ? (
              <LinkButton href="/business/billing" kind="secondary" icon="file">
                Billing
              </LinkButton>
            ) : null}
          </div>
        </div>
        {mine.length === 0 ? (
          <Card>
            <h2 class="h2">You don’t manage any listing yet</h2>
            <p class="p">Find your product or service and claim it free with an email at your company’s domain. Claiming lets you add website buttons to your page and see how many buyers use them.</p>
            <div class="row">
              <LinkButton href="/business/claim">Find your listing</LinkButton>
              <LinkButton href="/business/new" kind="secondary">
                Not on NaiView? List it
              </LinkButton>
            </div>
            {seat ? null : (
              <p class="small">
                Work for an agency? <a href="/business/agency">Set up your agency</a> and ask businesses for access.
              </p>
            )}
          </Card>
        ) : (
          <div class="cards">
            {mine.map(({ listing: l, role, status }) => {
              if (l.state === 'draft') {
                const req = requests.get(l.id);
                const declined = req?.declinedAt && req.declineReason ? { at: req.declinedAt, reason: req.declineReason } : null;
                return (
                  <Card>
                    <div class="row">
                      <LogoTile name={l.name} color={l.logoColor} logo={l.logo} />
                      <div class="stack-xs stack grow">
                        <span class="strong">{l.name}</span>
                        <span class="small">{l.websiteDomain}</span>
                      </div>
                    </div>
                    <div class="chips">{declined ? <Chip tone="bad">Not added</Chip> : <Chip tone="warn">Being checked</Chip>}</div>
                    <p class="small">{draftNote(l, declined)}</p>
                  </Card>
                );
              }
              return (
              <Card>
                <div class="row">
                  <LogoTile name={l.name} color={l.logoColor} logo={l.logo} />
                  <div class="stack-xs stack grow">
                    <span class="strong">{l.name}</span>
                    <span class="small">{l.websiteDomain}</span>
                  </div>
                </div>
                <div class="chips">
                  {status === 'active' ? <Chip tone="ok">{role === 'owner' ? 'Owner' : role[0]!.toUpperCase() + role.slice(1)}</Chip> : <Chip tone="warn">Waiting for the owner to approve</Chip>}
                </div>
                {status === 'active' ? (
                  <div class="row">
                    <LinkButton href={`/business/listings/${l.slug}`} size="sm">
                      Open dashboard
                    </LinkButton>
                    <LinkButton href={`/products/${l.slug}/reviews`} kind="secondary" size="sm">
                      Public page
                    </LinkButton>
                  </div>
                ) : null}
              </Card>
              );
            })}
          </div>
        )}
      </div>,
    );
  });

  r.get('/business/claim', async (c) => {
    const q = (c.req.query('q') ?? '').trim().slice(0, 80);
    const found = q ? await searchListings(c.var.deps.db, q, 12) : [];
    return render(
      c,
      { ...META, title: 'Claim your business listing | NaiView', robots: 'noindex, follow', description: 'Find your product or service on NaiView and claim it free with a work email at your company’s domain.' },
      <div class="wrap wrap-narrow">
        <div class="stack stack-sm">
          <h1 class="h1">Claim your business listing</h1>
          <p class="sub">Free. You’ll need an email at your company’s own domain, so only real staff can claim a page.</p>
        </div>
        <form method="get" action="/business/claim" class="big-search" role="search">
          <label class="box">
            <Icon name="search" />
            <span class="visually-hidden">Find your business</span>
            <input type="search" name="q" value={q} placeholder="Your product or company name" maxlength={80} />
          </label>
          <button type="submit" class="btn btn-lg" aria-label="Search listings">
            Search
          </button>
        </form>
        {q && found.length === 0 ? (
          <Alert tone="info">
            We couldn’t find “{q}”. <a href="/business/new">List it on NaiView</a>: it’s free, and a person checks it before it goes live.
          </Alert>
        ) : null}
        <div class="stack">
          {found.map((l) => (
            <Card class="card-tight">
              <div class="row">
                <LogoTile name={l.name} color={l.logoColor} logo={l.logo} size="sm" />
                <div class="stack-xs stack grow">
                  <span class="strong">{l.name}</span>
                  <span class="small">
                    {l.companyName} · {l.websiteDomain}
                  </span>
                </div>
                {l.state === 'claimed' ? <Chip tone="ok">Claimed</Chip> : null}
                <LinkButton href={`/business/claim/${l.slug}`} size="sm" kind={l.state === 'claimed' ? 'secondary' : 'primary'}>
                  {l.state === 'claimed' ? 'Ask to join' : 'Claim'}
                </LinkButton>
              </div>
            </Card>
          ))}
        </div>
      </div>,
    );
  });

  r.get('/business/claim/:slug', requireViewer('business'), async (c) => {
    const l = await listingBySlug(c.var.deps.db, c.req.param('slug'));
    if (!l || (l.state !== 'unclaimed' && l.state !== 'claimed')) return notFound(c);
    const v = c.var.viewer!;
    const check = await svc.claimCheck(c.var.deps, v.emailDomain, l);
    const role = await svc.roleFor(c.var.deps, v.id, l);
    if (role) return c.redirect(`/business/listings/${l.slug}`, 303);
    return render(
      c,
      { ...META, title: `Claim ${l.name} | NaiView` },
      <div class="wrap wrap-narrow">
        <Card>
          <div class="row">
            <LogoTile name={l.name} color={l.logoColor} logo={l.logo} />
            <div class="stack-xs stack grow">
              <h1 class="h2-lg">{l.state === 'claimed' ? `Join ${l.name}` : `Claim ${l.name}`}</h1>
              <span class="small">
                {l.companyName} · {l.websiteDomain}
              </span>
            </div>
          </div>
          {check === 'ok' ? (
            <>
              <Alert tone="ok">
                You’re signed in as {v.emailMasked}, an email at {l.websiteDomain}. That proves you work there.
              </Alert>
              <p class="p">
                {l.state === 'claimed'
                  ? `${l.name} is already managed by a colleague. We’ll ask the owner to add you.`
                  : 'Claiming is free. You can add website buttons to your page and see their clicks. You can never pay to hide or remove an honest review.'}
              </p>
              <form method="post" action={`/business/claim/${l.slug}`}>
                <CsrfField token={csrfToken(c)} />
                <Button size="lg">{l.state === 'claimed' ? 'Ask to join' : `Claim ${l.name}`}</Button>
              </form>
              {l.state === 'claimed' ? (
                <p class="small">
                  Think the wrong people manage it? <a href={`/business/claim/${l.slug}/dispute`}>Dispute ownership</a>
                </p>
              ) : null}
            </>
          ) : (
            <>
              <Alert tone="warn" title={check === 'free_email' ? 'Use your work email' : `Use an email at ${l.websiteDomain}`}>
                {check === 'free_email'
                  ? `You’re signed in as ${v.emailMasked}, a personal email. To claim ${l.name}, sign in with an email at ${l.websiteDomain}.`
                  : `You’re signed in as ${v.emailMasked}. To claim ${l.name}, sign in with an email at ${l.websiteDomain}. Lookalike domains don’t count.`}
              </Alert>
              <p class="small">Can’t get an email at that domain? Ask a colleague who has one to claim it.</p>
              <form method="post" action="/signout">
                <CsrfField token={csrfToken(c)} />
                <Button kind="secondary">Sign out and use another email</Button>
              </form>
            </>
          )}
        </Card>
      </div>,
      check === 'ok' ? 200 : 403,
    );
  });

  r.post('/business/claim/:slug', requireViewer('business'), async (c) => {
    const l = await listingBySlug(c.var.deps.db, c.req.param('slug'));
    if (!l) return notFound(c);
    const result = await svc.claimListing(c.var.deps, c.var.viewer!, l);
    if (result.kind === 'claimed' || result.kind === 'already_member') return c.redirect(`/business/listings/${l.slug}`, 303);
    if (result.kind === 'requested') return c.redirect('/business', 303);
    return c.redirect(`/business/claim/${l.slug}`, 303);
  });

  r.get('/business/listings/:slug', requireViewer('business'), async (c) => {
    const deps = c.var.deps;
    const l = await listingBySlug(deps.db, c.req.param('slug'));
    // Another company's pages answer 404, never 403, so nobody learns what exists (section 77).
    if (!l) return notFound(c);
    const role = await svc.roleFor(deps, c.var.viewer!.id, l);
    if (!role) return notFound(c);
    const now = deps.now();
    const [allCounts, replies, pulse, replyRate, buyers, fixes, changes, sanctions, dispute] = await Promise.all([
      statusCounts(deps.db, [l.id]),
      replyCounts(deps.db, l.id),
      reviewPulse(deps.db, l.id, now),
      replyRateFor(deps, l),
      feeds.buyers ? feeds.buyers(deps.db, l.id, now) : Promise.resolve(null),
      openFixesFor(deps.db, [l.id]),
      changesOf(deps.db, l.id),
      l.vendorId ? activeSanctions(deps.db, l.vendorId, now) : [],
      (role === 'owner' || role === 'admin') && l.vendorId ? openDisputeOf(deps.db, l.vendorId) : undefined,
    ]);
    const recent = changes.last?.decidedAt && now.getTime() - changes.last.decidedAt.getTime() < CHANGE_NEWS_DAYS * 86_400_000 ? changes.last : null;
    const cats = changes.open || recent ? await allCategories(deps.db) : [];
    const changeHref = canManageTeam(role) ? `/business/listings/${l.slug}/change` : null;
    const others = [...new Set(sanctions.map((s) => s.listingId))].filter((id) => id !== l.id);
    const products = new Map([[l.id, l.name], ...(others.length ? (await listingsByIds(deps.db, others)).map((x): [string, string] => [x.id, x.name]) : [])]);
    const counts = allCounts[l.id] ?? {};
    const d: DashboardData = { pulse, replyRate, waiting: replies.needs, buyers, fixes: fixes.length, health: healthOf(pulse, replyRate, l, now), now };
    return render(
      c,
      { ...META, title: `${l.name} dashboard | NaiView` },
      <div class="wrap">
        <SanctionNotices items={sanctions} products={products} now={now} />
        {dispute ? (
          <Alert tone="warn" title={`Someone disputes who owns ${l.name}`}>
            Send documents by {formatDate(dispute.docsDueAt)}. <a href={`/business/claims/${dispute.ref}`}>See claim {dispute.ref}</a>
          </Alert>
        ) : null}
        <div class="row row-between">
          <div class="row">
            <LogoTile name={l.name} color={l.logoColor} logo={l.logo} />
            <div class="stack-xs stack">
              <h1 class="h1">{l.name}</h1>
              <span class="small">
                {l.websiteDomain} · <Chip tone="ok">Verified business</Chip>
              </span>
            </div>
          </div>
          <div class="row">
            <LinkButton href={`/business/listings/${l.slug}/invites`} icon="mail">
              Invite customers
            </LinkButton>
            <LinkButton href={`/products/${l.slug}/reviews`} kind="secondary" iconRight="external">
              Public page
            </LinkButton>
          </div>
        </div>
        {changes.open ? (
          <Alert tone="info">
            Our team is checking a request to change the {changeLine(changes.open, cats)}. {changeHref ? <a href={changeHref}>See the request</a> : null}
          </Alert>
        ) : recent ? (
          <Alert tone={recent.status === 'approved' ? 'ok' : 'warn'}>
            {decisionLine(recent, cats)} {changeHref && recent.status === 'refused' ? <a href={changeHref}>Ask again</a> : null}
          </Alert>
        ) : null}
        <KpiTiles d={d} />
        <div class="two-col">
          <div class="main">
            <WeeklyReviews d={d} />
            <NeedsYou l={l} d={d} canEdit={canEditListing(role)} />
          </div>
          <div class="side">
            <HealthCard health={d.health} />
          </div>
        </div>
        <div class="cards">
          <Card>
            <h2 class="h2">Reviews and replies</h2>
            <p class="p">Replies are public and show your company’s name.</p>
            <div class="row">
              <LinkButton href={`/business/listings/${l.slug}/reviews`} icon="chat">
                Reply to reviews
              </LinkButton>
              <LinkButton href={`/business/listings/${l.slug}/insights`} kind="secondary" icon="chart">
                Review insights
              </LinkButton>
            </div>
          </Card>
          <Card>
            <h2 class="h2">Invite customers</h2>
            <p class="p">Send customers a link that works once, or share a review link and QR code with everyone. Every review is checked before it goes live.</p>
            <div class="row">
              <LinkButton href={`/business/listings/${l.slug}/invites`} icon="mail">
                Invite by email
              </LinkButton>
              <LinkButton href={`/business/listings/${l.slug}/review-links`} kind="secondary" icon="link">
                Review links
              </LinkButton>
              <LinkButton href={`/business/listings/${l.slug}/print`} kind="secondary" icon="file">
                Print kit
              </LinkButton>
            </div>
          </Card>
          <Card>
            <h2 class="h2">Automations</h2>
            <p class="p">Ask for reviews after a delivery, tell the team what needs a reply, or call your own system.</p>
            <div class="row">
              <LinkButton href={`/business/listings/${l.slug}/automations`} kind="secondary" icon="clock">
                See automations
              </LinkButton>
              {canManageTeam(role) ? (
                <LinkButton href={`/business/api/${l.vendorId}`} kind="secondary" icon="lock">
                  API keys
                </LinkButton>
              ) : null}
            </div>
          </Card>
          <Card>
            <h2 class="h2">Badges and widget</h2>
            <p class="p">Say what {l.name} does best. When reviewers agree, you earn a badge. Show your badges, rating and reviews on your own website.</p>
            <div class="row">
              <LinkButton href={`/business/listings/${l.slug}/badges`} icon="award">
                Badges
              </LinkButton>
              <LinkButton href={`/business/listings/${l.slug}/promises`} kind="secondary" icon="check">
                {l.promises.length ? 'See your promises' : 'Make a promise'}
              </LinkButton>
              <LinkButton href={`/business/listings/${l.slug}/widget`} kind="secondary" icon="grid">
                Reviews widget
              </LinkButton>
            </div>
          </Card>
          {canEditListing(role) ? (
            <Card>
              <h2 class="h2">Listing details</h2>
              <p class="p">Prices, features and company facts. Prices older than 90 days drop out of search.</p>
              <LinkButton href={`/business/listings/${l.slug}/details`} kind="secondary">
                Edit details
              </LinkButton>
            </Card>
          ) : null}
          <Card>
            <h2 class="h2">Website links</h2>
            <p class="p">Choose where Visit website, Pricing and Free trial send buyers, and see how many visits NaiView sends you.</p>
            <div class="row">
              <LinkButton href={`/business/listings/${l.slug}/links`} icon="link">
                Manage website links
              </LinkButton>
              <LinkButton href={`/business/listings/${l.slug}/visits`} kind="secondary" icon="chart">
                Visits report
              </LinkButton>
            </div>
          </Card>
          <Card>
            <h2 class="h2">Getting found</h2>
            <p class="p">Which NaiView pages show {l.name}, which of them search engines may list, and what each still needs.</p>
            <div class="row">
              <LinkButton href={`/business/listings/${l.slug}/getting-found`} kind="secondary" icon="search">
                See where it shows
              </LinkButton>
            </div>
          </Card>
          <Card>
            <h2 class="h2">Requests from buyers</h2>
            <p class="p">Buyers book a demo or ask for a pricing call from your page. Give each one to someone on your team. Only owners, admins and that person see who asked.</p>
            <div class="row">
              <LinkButton href={`/business/listings/${l.slug}/leads`} kind="secondary" icon="mail">
                See requests
              </LinkButton>
              <LinkButton href={`/business/listings/${l.slug}/interest`} kind="secondary" icon="chart">
                Buyer interest
              </LinkButton>
            </div>
          </Card>
          <Card>
            <h2 class="h2">Review statuses</h2>
            <p class="small">You see counts only. Reviewers’ details and fraud signals are never shared with businesses.</p>
            <div class="chips">
              {Object.entries(counts).map(([s, n]) => (
                <Chip tone={STATUS_LABEL[s]?.[1] ?? 'neutral'}>
                  {STATUS_LABEL[s]?.[0] ?? s}: {n}
                </Chip>
              ))}
            </div>
          </Card>
        </div>
      </div>,
    );
  });

  // Screen 20: the details a business keeps on its own page. Viewers can't open it; another company's listing answers 404.
  async function editableListing(c: Ctx): Promise<ListingRow | null> {
    const l = await listingBySlug(c.var.deps.db, c.req.param('slug') ?? '');
    if (!l || !canEditListing(await svc.roleFor(c.var.deps, c.var.viewer!.id, l))) return null;
    return l;
  }

  const BLANK_PLAN: PlanValues = { name: '', price: '', unit: '', bestFor: '', trial: '' };
  const dollars = (cents: number | null) => (cents === null ? '' : cents % 100 ? (cents / 100).toFixed(2) : String(cents / 100));

  function valuesOf(l: ListingRow): DetailsValues {
    const a = l.attributes;
    const plans = (l.pricing?.plans ?? []).map((p) => ({ name: p.name, price: dollars(p.priceCents), unit: p.unit, bestFor: p.bestFor, trial: p.trialDays === null ? '' : String(p.trialDays) }));
    return {
      tagline: l.tagline,
      plans: plans.length ? plans : [{ ...BLANK_PLAN }],
      features: (a.features ?? []).join('\n'),
      integrations: (a.integrations ?? []).join('\n'),
      founded: a.founded ? String(a.founded) : '',
      team: a.teamSize ?? '',
      languages: (a.languages ?? []).join(', '),
      support: a.supportHours ?? '',
      colour: l.logoColor,
    };
  }

  function formValues(body: Record<string, unknown>): DetailsValues {
    // Rows past the limit still come back, so the error can say so; past that, the rest is dropped unread.
    const list = (key: string) => {
      const v = body[key];
      return (Array.isArray(v) ? v : [v]).slice(0, MAX_PLANS + 4).map((x) => (typeof x === 'string' ? x.slice(0, 200).replaceAll('\0', '') : ''));
    };
    const names = list('plan_name');
    const [prices, units, best, trials] = [list('plan_price'), list('plan_unit'), list('plan_best'), list('plan_trial')];
    return {
      tagline: str(body, 'tagline', 400),
      plans: names.map((name, i) => ({ name, price: prices[i] ?? '', unit: units[i] ?? '', bestFor: best[i] ?? '', trial: trials[i] ?? '' })),
      features: str(body, 'features', 2000),
      integrations: str(body, 'integrations', 2000),
      founded: str(body, 'founded', 10),
      team: str(body, 'team', 20),
      languages: str(body, 'languages', 500),
      support: str(body, 'support', 200),
      colour: str(body, 'colour', 20),
    };
  }

  async function detailsPage(c: Ctx, l: ListingRow, values: DetailsValues, extra: { errors?: FieldError[]; flash?: { tone: 'ok' | 'warn'; text: string } } = {}, status: 200 | 409 | 422 = 200) {
    const db = c.var.deps.db;
    const [cat, changes, role, logos] = await Promise.all([categoryById(db, l.primaryCategoryId), changesOf(db, l.id), svc.roleFor(c.var.deps, c.var.viewer!.id, l), logosOf(db, l.id)]);
    const change = { open: changes.open ? changeLine(changes.open, await allCategories(db)) : null, canAsk: canManageTeam(role) };
    return render(
      c,
      { ...META, title: `${l.name} details | NaiView` },
      <ListingDetailsPage
        listing={l}
        categoryName={cat?.name ?? ''}
        change={change}
        logo={<LogoCard listing={l} logos={logos} csrf={csrfToken(c)} error={extra.errors?.find((e) => e.field === 'logo')?.message} />}
        values={values}
        version={l.updatedAt.getTime()}
        csrf={csrfToken(c)}
        errors={extra.errors}
        flash={extra.flash}
        teamSizes={TEAM_SIZES}
        colours={LOGO_COLORS}
        maxPlans={MAX_PLANS}
      />,
      status,
    );
  }

  r.get('/business/listings/:slug/details', requireViewer('business'), async (c) => {
    const l = await editableListing(c);
    if (!l) return notFound(c);
    const text = DETAILS_DONE[c.req.query('done') ?? ''];
    return detailsPage(c, l, valuesOf(l), { flash: text ? { tone: 'ok', text } : undefined });
  });

  logoRoutes(r, { listing: editableListing, refused: (c, l, message) => detailsPage(c, l, valuesOf(l), { errors: [{ field: 'logo', message }] }, 422) });

  r.post('/business/listings/:slug/details', requireViewer('business'), async (c) => {
    const l = await editableListing(c);
    if (!l) return notFound(c);
    const body = await c.req.parseBody({ all: true });
    const values = formValues(body);
    // Add and Remove redraw the form with the rows changed; only Save writes anything.
    const remove = str(body, 'remove', 4);
    if (/^\d{1,2}$/.test(remove)) {
      values.plans.splice(Number(remove), 1);
      if (!values.plans.length) values.plans.push({ ...BLANK_PLAN });
      return detailsPage(c, l, values);
    }
    if (str(body, 'op', 10) === 'add') {
      if (values.plans.length < MAX_PLANS) values.plans.push({ ...BLANK_PLAN });
      return detailsPage(c, l, values);
    }
    const checked = checkListingDetails(values, c.var.deps.now());
    if (!checked.ok) return detailsPage(c, l, values, { errors: checked.errors }, 422);
    const seen = Number(str(body, 'v', 20));
    const saved = Number.isSafeInteger(seen) && (await svc.saveDetails(c.var.deps, c.var.viewer!, l, new Date(seen), checked.value));
    if (!saved) {
      const text = 'Someone on your team saved this page while you were editing. Nothing of yours is saved yet: check it and save again.';
      return detailsPage(c, l, values, { flash: { tone: 'warn', text } }, 409);
    }
    return c.redirect(`/business/listings/${l.slug}/details?done=saved`, 303);
  });

  // Screen S09: reviews and replies. Another company's listing answers 404, like every business page.
  const INBOX_PER_PAGE = 20;
  const inboxTab = (v: unknown): InboxTab => (v === 'all' ? 'all' : 'needs');

  async function inbox(c: Ctx, tab: InboxTab, page: number, extra: { refused?: { publicId: string; text: string; message: string }; flash?: string } = {}, status: 200 | 422 = 200) {
    const deps = c.var.deps;
    const l = await listingBySlug(deps.db, c.req.param('slug') ?? '');
    if (!l) return notFound(c);
    const role = await roleIn(c, l);
    if (!role) return notFound(c);
    const [list, counts] = await Promise.all([
      listPublished(deps.db, l.id, { page, perPage: INBOX_PER_PAGE, sort: 'recent', unanswered: tab === 'needs' }),
      replyCounts(deps.db, l.id),
    ]);
    const pages = Math.max(1, Math.ceil(list.total / INBOX_PER_PAGE));
    if (page > pages) return notFound(c);
    const replies = await repliesFor(deps.db, list.items.map((x) => x.id));
    const edit = c.req.query('edit');
    return render(
      c,
      { ...META, title: `Reviews of ${l.name} | NaiView` },
      <ReviewsInboxPage
        listing={l}
        tab={tab}
        counts={counts}
        items={list.items}
        replies={replies}
        canEdit={canEditListing(role)}
        csrf={csrfToken(c)}
        editing={isPublicId(edit) ? edit : undefined}
        refused={extra.refused}
        flash={extra.flash}
        page={page}
        pages={pages}
      />,
      status,
    );
  }

  r.get('/business/listings/:slug/reviews', requireViewer('business'), (c) => {
    const page = Number(c.req.query('page') ?? '1');
    if (!Number.isInteger(page) || page < 1 || page > 10_000) return notFound(c);
    const done = c.req.query('done');
    const flash = done === 'posted' ? 'Reply posted. It shows on your public page now.' : done === 'edited' ? 'Reply saved. The page shows that it was edited.' : undefined;
    return inbox(c, inboxTab(c.req.query('show')), page, { flash });
  });

  // The form's own address, opened directly (say, copied after a refused reply): back to that review in the inbox.
  r.get('/business/listings/:slug/reviews/:publicId/reply', requireViewer('business'), (c) => {
    const slug = c.req.param('slug');
    const id = c.req.param('publicId');
    if (!/^[a-z0-9-]{1,80}$/.test(slug) || !isPublicId(id)) return notFound(c);
    return c.redirect(`/business/listings/${slug}/reviews?show=all#r-${id}`, 303);
  });

  r.post('/business/listings/:slug/reviews/:publicId/reply', requireViewer('business'), async (c) => {
    const deps = c.var.deps;
    const l = await listingBySlug(deps.db, c.req.param('slug'));
    if (!l?.vendorId) return notFound(c);
    if (!canEditListing(await roleIn(c, l))) return notFound(c);
    const review = await findByPublicId(deps.db, c.req.param('publicId'));
    if (!review) return notFound(c);
    const vendor = await vendorById(deps.db, l.vendorId);
    if (!vendor) return notFound(c);
    const body = await c.req.parseBody();
    const text = str(body, 'reply', REPLY_MAX + 200);
    const tab = inboxTab(body.show);
    const result = await saveReply(deps, { review, listingId: l.id, vendorId: vendor.id, vendorName: vendor.name, authorId: c.var.viewer!.id, text });
    if (result.kind === 'not_live') return notFound(c);
    if (result.kind === 'too_many') return tooMany(c, 3600, 'replies');
    if (result.kind === 'invalid') return inbox(c, tab, 1, { refused: { publicId: review.publicId, text, message: result.errors[0]!.message } }, 422);
    // In "Needs reply" the answered review leaves the list, so there is nothing to jump to.
    const jump = tab === 'all' ? `#r-${review.publicId}` : '';
    return c.redirect(`/business/listings/${l.slug}/reviews?show=${tab}&done=${result.edited ? 'edited' : 'posted'}${jump}`, 303);
  });

  // Section 26: the business reports a review of its own listing to the Trust desk. Same people as replies.
  async function vendorReportTarget(c: Ctx) {
    const deps = c.var.deps;
    const l = await listingBySlug(deps.db, c.req.param('slug') ?? '');
    if (!l) return null;
    if (!canEditListing(await svc.roleFor(deps, c.var.viewer!.id, l))) return null;
    const review = await findByPublicId(deps.db, c.req.param('publicId'));
    if (!review || review.listingId !== l.id || !isLive(review.status)) return null;
    return { listing: l, review };
  }

  const vendorReportPage = (c: Ctx, t: NonNullable<Awaited<ReturnType<typeof vendorReportTarget>>>, form = { reason: '', details: '' }, errors: FieldError[] = []) => {
    const base = `/business/listings/${t.listing.slug}/reviews`;
    return render(
      c,
      { ...META, title: 'Report a review | NaiView' },
      <ReportPage
        review={t.review}
        listingName={t.listing.name}
        crumbs={[{ name: 'Your listings', href: '/business' }, { name: t.listing.name, href: `/business/listings/${t.listing.slug}` }, { name: 'Reviews', href: base }, { name: 'Report' }]}
        kind="vendor"
        reasons={VENDOR_REASONS}
        action={`${base}/${t.review.publicId}/report`}
        back={`${base}?show=all#r-${t.review.publicId}`}
        form={form}
        errors={errors}
        csrf={csrfToken(c)}
      />,
      errors.length ? 422 : 200,
    );
  };

  r.get('/business/listings/:slug/reviews/:publicId/report', requireViewer('business'), async (c) => {
    const t = await vendorReportTarget(c);
    if (!t) return notFound(c);
    const mine = await reportOf(c.var.deps, t.review.id, c.var.viewer!.id);
    if (mine) {
      const back = `/business/listings/${t.listing.slug}/reviews?show=all#r-${t.review.publicId}`;
      return render(c, { ...META, title: 'Report a review | NaiView' }, <ReportSentPage report={mine} already={c.req.query('sent') !== '1'} back={back} backLabel="Back to your reviews" />);
    }
    return vendorReportPage(c, t);
  });

  r.post('/business/listings/:slug/reviews/:publicId/report', requireViewer('business'), async (c) => {
    const t = await vendorReportTarget(c);
    if (!t) return notFound(c);
    const step = await stepFirst(c, `/business/listings/${t.listing.slug}/reviews/${t.review.publicId}/report`);
    if (step) return step;
    const body = await c.req.parseBody();
    const form = { reason: str(body, 'reason', 40), details: str(body, 'details', 2000) };
    const result = await fileReport(c.var.deps, { review: t.review, reporterId: c.var.viewer!.id, kind: 'vendor', ...form });
    if (result.kind === 'not_live') return notFound(c);
    if (result.kind === 'too_many') return tooMany(c, result.retryAfterSec, 'reports');
    if (result.kind === 'invalid') return vendorReportPage(c, t, form, result.errors);
    if (result.kind === 'paused') {
      const message = `Removal requests for ${t.listing.name} are paused until ${formatDate(result.until)}: more than 5 were turned down in 30 days. You can still reply to the review.`;
      return vendorReportPage(c, t, form, [{ field: 'reason', message }]);
    }
    return c.redirect(`/business/listings/${t.listing.slug}/reviews/${t.review.publicId}/report${result.kind === 'ok' ? '?sent=1' : ''}`, 303);
  });

  return r;
}
