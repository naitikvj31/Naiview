/** Business HTTP interface: home, find and claim a listing, listing dashboard. */
import { Hono } from 'hono';
import { type AppEnv, type Ctx, cachePublic } from '../../platform/http/context';
import { type FieldError, str } from '../../platform/forms';
import { csrfToken } from '../../platform/http/middleware';
import { formatDate, num } from '../../platform/text';
import { notFound, tooMany } from '../../views/errors';
import { absUrl, render } from '../../views/render';
import { Alert, Button, Card, Chip, CsrfField, Icon, LinkButton, LogoTile } from '../../views/ui';
import { listingBySlug, searchListings } from '../catalog';
import { requireViewer, takeFlash } from '../identity';
import { fileReport, findByPublicId, isLive, isPublicId, listPublished, repliesFor, replyCounts, REPLY_MAX, ReportPage, ReportSentPage, reportOf, saveReply, STATUS_LABEL, statusCounts, VENDOR_REASONS } from '../reviews';
import { canEditListing, checkClaimEmail } from './domain';
import { vendorById } from './repo';
import * as svc from './service';
import { ForBusinessesPage, type InboxTab, ReviewsInboxPage } from './views';

const META = { robots: 'noindex, nofollow' as const, area: 'business' as const };

export function vendorRoutes() {
  const r = new Hono<AppEnv>();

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
      <ForBusinessesPage />,
    );
  });

  r.get('/business', requireViewer('business'), async (c) => {
    const mine = await svc.myListings(c.var.deps, c.var.viewer!.id);
    const flash = takeFlash(c);
    return render(
      c,
      { ...META, title: 'Your business listings | NaiView' },
      <div class="wrap">
        {flash ? <Alert tone="ok" role="status">{flash}</Alert> : null}
        <div class="row row-between">
          <div class="stack stack-sm">
            <h1 class="h1">Your business listings</h1>
            <p class="sub">Signed in as {c.var.viewer!.emailMasked}.</p>
          </div>
          <LinkButton href="/business/claim" icon="search">
            Find and claim a listing
          </LinkButton>
        </div>
        {mine.length === 0 ? (
          <Card>
            <h2 class="h2">You don’t manage any listing yet</h2>
            <p class="p">Find your product or service and claim it free with an email at your company’s domain. Claiming lets you add website buttons to your page and see how many buyers use them.</p>
            <LinkButton href="/business/claim">Find your listing</LinkButton>
          </Card>
        ) : (
          <div class="cards">
            {mine.map(({ listing: l, role, status }) => (
              <Card>
                <div class="row">
                  <LogoTile name={l.name} color={l.logoColor} />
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
            ))}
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
          <button type="submit" class="btn btn-lg">
            Search
          </button>
        </form>
        {q && found.length === 0 ? <Alert tone="info">We couldn’t find “{q}”. Listing a new business from your website address is coming soon.</Alert> : null}
        <div class="stack">
          {found.map((l) => (
            <Card class="card-tight">
              <div class="row">
                <LogoTile name={l.name} color={l.logoColor} size="sm" />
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
    const check = checkClaimEmail(v.emailDomain, l.websiteDomain);
    const role = await svc.roleFor(c.var.deps, v.id, l);
    if (role) return c.redirect(`/business/listings/${l.slug}`, 303);
    return render(
      c,
      { ...META, title: `Claim ${l.name} | NaiView` },
      <div class="wrap wrap-narrow">
        <Card>
          <div class="row">
            <LogoTile name={l.name} color={l.logoColor} />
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
            </>
          ) : (
            <>
              <Alert tone="warn" title={check === 'free_email' ? 'Use your work email' : `Use an email at ${l.websiteDomain}`}>
                {check === 'free_email'
                  ? `You’re signed in as ${v.emailMasked}, a personal email. To claim ${l.name}, sign in with an email at ${l.websiteDomain}.`
                  : `You’re signed in as ${v.emailMasked}. To claim ${l.name}, sign in with an email at ${l.websiteDomain}. Lookalike domains don’t count.`}
              </Alert>
              <p class="small">Can’t get an email at that domain? A DNS check is coming soon.</p>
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
    const l = await listingBySlug(c.var.deps.db, c.req.param('slug'));
    // Another company's pages answer 404, never 403, so nobody learns what exists (section 77).
    if (!l) return notFound(c);
    const role = await svc.roleFor(c.var.deps, c.var.viewer!.id, l);
    if (!role) return notFound(c);
    const [allCounts, replies] = await Promise.all([statusCounts(c.var.deps.db, [l.id]), replyCounts(c.var.deps.db, l.id)]);
    const counts = allCounts[l.id] ?? {};
    const waiting = replies.needs;
    const groups: [string, string[]][] = [
      ['Live', ['published']],
      ['Being checked', ['submitted', 'screening', 'in_review', 'needs_info', 'flagged']],
      ['Not published', ['rejected', 'removed']],
    ];
    return render(
      c,
      { ...META, title: `${l.name} dashboard | NaiView` },
      <div class="wrap">
        <div class="row row-between">
          <div class="row">
            <LogoTile name={l.name} color={l.logoColor} />
            <div class="stack-xs stack">
              <h1 class="h1">{l.name}</h1>
              <span class="small">
                {l.websiteDomain} · <Chip tone="ok">Verified business</Chip>
              </span>
            </div>
          </div>
          <LinkButton href={`/products/${l.slug}/reviews`} kind="secondary" iconRight="external">
            Public page
          </LinkButton>
        </div>
        <div class="cards">
          {groups.map(([label, sts]) => (
            <Card>
              <div class="stat">
                <span class="n">{sts.reduce((t, s) => t + (counts[s] ?? 0), 0)}</span>
                <span class="l">Reviews: {label.toLowerCase()}</span>
              </div>
            </Card>
          ))}
        </div>
        <div class="cards">
          <Card>
            <h2 class="h2">Reviews and replies</h2>
            <p class="p">
              {waiting === 0 ? 'Every live review has a reply.' : `${waiting === 1 ? '1 review needs' : `${num(waiting)} reviews need`} a reply.`} Replies are public and show your company’s name.
            </p>
            <LinkButton href={`/business/listings/${l.slug}/reviews`} icon="chat">
              Reply to reviews
            </LinkButton>
          </Card>
          <Card>
            <h2 class="h2">Promises</h2>
            <p class="p">Say what {l.name} does best. When reviewers agree, your page says so and you get a badge for your website.</p>
            <LinkButton href={`/business/listings/${l.slug}/promises`} icon="check">
              {l.promises.length ? 'See your promises' : 'Make a promise'}
            </LinkButton>
          </Card>
          <Card>
            <h2 class="h2">Website links</h2>
            <p class="p">Choose where Visit website, Pricing and Free trial send buyers, and see how many visits NaiView sends you.</p>
            <LinkButton href={`/business/listings/${l.slug}/links`} icon="link">
              Manage website links
            </LinkButton>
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

  // Screen S09: reviews and replies. Another company's listing answers 404, like every business page.
  const INBOX_PER_PAGE = 20;
  const inboxTab = (v: unknown): InboxTab => (v === 'all' ? 'all' : 'needs');

  async function inbox(c: Ctx, tab: InboxTab, page: number, extra: { refused?: { publicId: string; text: string; message: string }; flash?: string } = {}, status: 200 | 422 = 200) {
    const deps = c.var.deps;
    const l = await listingBySlug(deps.db, c.req.param('slug') ?? '');
    if (!l) return notFound(c);
    const role = await svc.roleFor(deps, c.var.viewer!.id, l);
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
    if (!canEditListing(await svc.roleFor(deps, c.var.viewer!.id, l))) return notFound(c);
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
