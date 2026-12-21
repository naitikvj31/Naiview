/** Reviews HTTP interface: pick a product, write (5 steps), sent page, My reviews. */
import { Hono } from 'hono';
import { randomToken } from '../../platform/crypto';
import { bool, type FieldError, str } from '../../platform/forms';
import { type AppEnv, type Ctx, clientIp, ipPrefix, putCookie, readCookie } from '../../platform/http/context';
import { csrfToken } from '../../platform/http/middleware';
import { formatUsd } from '../../platform/text';
import { notFound, tooMany } from '../../views/errors';
import { render } from '../../views/render';
import { Alert, Card, Icon, LinkButton, LogoTile } from '../../views/ui';
import { categoryById, firstListings, type ListingRow, listingBySlug, listingsByIds, type NeedRow, needsOf, searchListings } from '../catalog';
import { requireViewer, takeFlash } from '../identity';
import { REASON_TEXT } from '../trust';
import { EMPTY_FORM, isPublicId, MEMBER_REASONS, PARTS, type ReviewForm, type StepError, validateReview } from './domain';
import { findByPublicId, isLive, type ReviewRow } from './repo';
import * as svc from './service';
import { type ListingSummary, MyReviewsPage, ReportPage, ReportSentPage, SentPage, WritePage } from './views';

const DEVICE = 'nv_did';
const ONE_YEAR = 365 * 86400;

/** A random device cookie, used only to spot one device behind many accounts (section 36). */
function deviceId(c: Ctx): string {
  const existing = readCookie(c, DEVICE);
  if (existing && /^[A-Za-z0-9_-]{22}$/.test(existing)) return existing;
  const id = randomToken(16);
  putCookie(c, DEVICE, id, { maxAgeSec: ONE_YEAR });
  return id;
}

async function startToken(c: Ctx): Promise<string> {
  const ms = String(c.var.deps.now().getTime());
  const sig = await c.var.deps.keys.sign('form-start', `${c.var.viewer!.id}:${ms}`);
  return `${ms}.${sig}`;
}

/** Seconds spent on the form, from a signed start time; null if missing or tampered with. */
async function formSeconds(c: Ctx, token: string): Promise<number | null> {
  const [ms, sig] = token.split('.');
  if (!ms || !sig || !/^\d{13}$/.test(ms)) return null;
  if (!(await c.var.deps.keys.verify('form-start', `${c.var.viewer!.id}:${ms}`, sig))) return null;
  const secs = Math.round((c.var.deps.now().getTime() - Number(ms)) / 1000);
  return secs >= 0 && secs < 86400 ? secs : null;
}

function priceNote(l: ListingRow): string | null {
  const plans = l.pricing?.plans ?? [];
  const paid = plans.filter((p) => p.priceCents !== null && p.priceCents > 0).sort((a, b) => a.priceCents! - b.priceCents!);
  const first = paid[0];
  return first ? `from ${formatUsd(first.priceCents!)} ${first.unit}` : plans.some((p) => p.priceCents === 0) ? 'free plan' : null;
}

async function summary(c: Ctx, l: ListingRow): Promise<ListingSummary> {
  const cat = await categoryById(c.var.deps.db, l.primaryCategoryId);
  return { slug: l.slug, name: l.name, companyName: l.companyName, categoryName: cat?.name ?? '', logoColor: l.logoColor, priceNote: priceNote(l) };
}

function readForm(body: Record<string, unknown>, needs: NeedRow[]): ReviewForm {
  return {
    relationship: str(body, 'relationship', 30),
    role: str(body, 'role', 30),
    frequency: str(body, 'frequency', 30),
    duration: str(body, 'duration', 30),
    companySize: str(body, 'companySize', 30),
    industry: str(body, 'industry', 30),
    needs: Object.fromEntries(needs.map((n) => [n.id, str(body, `need_${n.slug}`, 3)])),
    rating: str(body, 'rating', 2),
    parts: Object.fromEntries(PARTS.map(([k]) => [k, str(body, `part_${k}`, 3)])),
    recommend: str(body, 'recommend', 3),
    title: str(body, 'title', 400),
    likes: str(body, 'likes', 6000),
    dislikes: str(body, 'dislikes', 6000),
    problem: str(body, 'problem', 6000),
    outsideReward: str(body, 'outsideReward', 5),
    display: str(body, 'display', 20),
    honest: bool(body, 'honest'),
  };
}

function writable(l: ListingRow | undefined): l is ListingRow {
  return !!l && (l.state === 'claimed' || l.state === 'unclaimed');
}

export function reviewRoutes() {
  const r = new Hono<AppEnv>();
  const meta = (name: string) => ({ title: `Write a review of ${name} | NaiView`, robots: 'noindex, nofollow' as const });

  r.get('/write-a-review', async (c) => {
    const q = (c.req.query('q') ?? '').trim().slice(0, 80);
    const list = q ? await searchListings(c.var.deps.db, q, 20) : await firstListings(c.var.deps.db, 24);
    return render(
      c,
      { title: 'Write a review of a product or service | NaiView', robots: 'noindex, follow', description: 'Pick the product or service you use and share an honest review. Every review is checked before it goes live.' },
      <div class="wrap wrap-narrow">
        <div class="stack stack-sm">
          <h1 class="h1">Write a review</h1>
          <p class="sub">Pick the product or service you use. It takes about 4 minutes, and every review is checked before it goes live.</p>
        </div>
        <form method="get" action="/write-a-review" class="big-search" role="search">
          <label class="box">
            <Icon name="search" />
            <span class="visually-hidden">Find a product</span>
            <input type="search" name="q" value={q} placeholder="Find a product, for example Patang CRM" maxlength={80} />
          </label>
          <button type="submit" class="btn btn-lg">
            Search
          </button>
        </form>
        {q && list.length === 0 ? <Alert tone="info">Nothing matches “{q}”. Check the spelling, or search for the company name.</Alert> : null}
        <div class="cards">
          {list.map((l) => (
            <Card class="card-tight">
              <div class="row">
                <LogoTile name={l.name} color={l.logoColor} size="sm" />
                <div class="stack-xs stack grow">
                  <span class="strong">{l.name}</span>
                  <span class="small">{l.companyName}</span>
                </div>
              </div>
              <LinkButton href={`/products/${l.slug}/write`} kind="secondary" icon="star" size="sm">
                Write a review
              </LinkButton>
            </Card>
          ))}
        </div>
      </div>,
    );
  });

  r.get('/products/:slug/write', requireViewer(), async (c) => {
    const l = await listingBySlug(c.var.deps.db, c.req.param('slug'));
    if (!writable(l)) return notFound(c);
    const viewer = c.var.viewer!;
    const [sum, needs] = await Promise.all([summary(c, l), needsOf(c.var.deps.db, l.primaryCategoryId)]);
    if (svc.isOwnCompany(viewer, l)) {
      return render(
        c,
        meta(l.name),
        <div class="status">
          <span class="status-ic bad">
            <Icon name="lock" size={28} />
          </span>
          <h1 class="h1">You can’t review {l.name}</h1>
          <p class="sub">
            You’re signed in with an email at {viewer.emailDomain}, which is {l.companyName}’s own domain. People can’t review their own company’s
            products. Your business account is where you manage {l.name}’s page instead.
          </p>
          <LinkButton href="/business">Go to your business account</LinkButton>
        </div>,
        403,
      );
    }
    const done = await svc.findMineForListing(c.var.deps, viewer.id, l.id);
    if (done) return c.redirect(`/reviews/sent/${done.publicId}`, 303);
    deviceId(c);
    const flash = takeFlash(c);
    return render(
      c,
      meta(l.name),
      <WritePage
        listing={sum}
        needs={needs}
        form={EMPTY_FORM}
        errors={[]}
        csrf={csrfToken(c)}
        startToken={await startToken(c)}
        notice={flash ? <Alert tone="ok" role="status">{flash}</Alert> : undefined}
      />,
    );
  });

  r.post('/products/:slug/write', requireViewer(), async (c) => {
    const deps = c.var.deps;
    const l = await listingBySlug(deps.db, c.req.param('slug'));
    if (!writable(l)) return notFound(c);
    const viewer = c.var.viewer!;
    const body = await c.req.parseBody();
    const [sum, needs] = await Promise.all([summary(c, l), needsOf(deps.db, l.primaryCategoryId)]);
    const form = readForm(body, needs);
    const intent = str(body, 'intent', 10) === 'preview' ? 'preview' : 'send';
    const token = str(body, 't', 80);
    const checked = validateReview(form, { product: l.name, company: l.companyName }, needs.map((n) => n.id));
    const again = async (errors: StepError[], preview: { displayName: string } | null = null) =>
      render(c, meta(l.name), <WritePage listing={sum} needs={needs} form={form} errors={errors} csrf={csrfToken(c)} startToken={token || (await startToken(c))} preview={preview} />, errors.length ? 422 : 200);

    if (!checked.ok) return again(checked.errors);
    if (intent === 'preview') return again([], { displayName: svc.displayFor(viewer, checked.value.display) });

    const result = await svc.submitReview(deps, {
      viewer,
      listing: l,
      review: checked.value,
      formSeconds: await formSeconds(c, token),
      ipPrefix: ipPrefix(clientIp(c)),
      deviceId: deviceId(c),
    });
    if (result.kind === 'own_company') return c.redirect(`/products/${l.slug}/write`, 303);
    if (result.kind === 'already') return c.redirect(`/reviews/sent/${result.publicId}`, 303);
    if (result.kind === 'rate_limited') return tooMany(c, result.retryAfterSec, 'reviews');
    return c.redirect(`/reviews/sent/${result.publicId}`, 303);
  });

  // ---- Reports (K04). Anyone signed in may report a live review, except its writer and the business it is about,
  // which reports from its own account (section 26). Every check runs again on POST.
  async function reportTarget(c: Ctx): Promise<{ review: ReviewRow; listing: ListingRow } | null> {
    const review = await findByPublicId(c.var.deps.db, c.req.param('publicId'));
    if (!review || !isLive(review.status)) return null;
    const [listing] = await listingsByIds(c.var.deps.db, [review.listingId]);
    return listing ? { review, listing } : null;
  }

  const REPORT_META = { title: 'Report a review | NaiView', robots: 'noindex, nofollow' } as const;

  /** The writer, or the business itself: explain where to go instead. Null when this person may report. */
  function cannotReport(c: Ctx, review: ReviewRow, l: ListingRow) {
    const viewer = c.var.viewer!;
    if (review.authorId === viewer.id) {
      return render(
        c,
        REPORT_META,
        <div class="status">
          <span class="status-ic">
            <Icon name="info" size={28} />
          </span>
          <h1 class="h1">This is your review</h1>
          <p class="sub">You can’t report your own review. You can edit or delete it from My reviews.</p>
          <LinkButton href="/account/reviews">Go to My reviews</LinkButton>
        </div>,
        403,
      );
    }
    if (svc.isOwnCompany(viewer, l)) {
      const claimed = l.state === 'claimed';
      return render(
        c,
        REPORT_META,
        <div class="status">
          <span class="status-ic">
            <Icon name="info" size={28} />
          </span>
          <h1 class="h1">Report it from your business account</h1>
          <p class="sub">
            You’re signed in with an email at {viewer.emailDomain}, which is {l.companyName}’s own domain. Businesses report reviews of their own
            listings from their business account, where the Trust desk can see the records you checked.
          </p>
          <LinkButton href={claimed ? `/business/listings/${l.slug}/reviews/${review.publicId}/report` : `/business/claim/${l.slug}`}>
            {claimed ? 'Report from your business account' : `Claim ${l.name} first`}
          </LinkButton>
        </div>,
        403,
      );
    }
    return null;
  }

  type Target = { review: ReviewRow; listing: ListingRow };
  const backTo = (t: Target) => `/products/${t.listing.slug}/reviews#r-${t.review.publicId}`;
  const reportForm = (c: Ctx, t: Target, form = { reason: '', details: '' }, errors: FieldError[] = []) =>
    render(
      c,
      REPORT_META,
      <ReportPage
        review={t.review}
        listingName={t.listing.name}
        crumbs={[{ name: 'Home', href: '/' }, { name: t.listing.name, href: `/products/${t.listing.slug}/reviews` }, { name: 'Report a review' }]}
        kind="member"
        reasons={MEMBER_REASONS}
        action={`/reviews/${t.review.publicId}/report`}
        back={backTo(t)}
        form={form}
        errors={errors}
        csrf={csrfToken(c)}
      />,
      errors.length ? 422 : 200,
    );

  r.get('/reviews/:publicId/report', requireViewer(), async (c) => {
    const t = await reportTarget(c);
    if (!t) return notFound(c);
    const blocked = cannotReport(c, t.review, t.listing);
    if (blocked) return blocked;
    const mine = await svc.reportOf(c.var.deps, t.review.id, c.var.viewer!.id);
    if (!mine) return reportForm(c, t);
    return render(c, REPORT_META, <ReportSentPage report={mine} already={c.req.query('sent') !== '1'} back={backTo(t)} backLabel={`Back to ${t.listing.name} reviews`} />);
  });

  r.post('/reviews/:publicId/report', requireViewer(), async (c) => {
    const t = await reportTarget(c);
    if (!t) return notFound(c);
    const blocked = cannotReport(c, t.review, t.listing);
    if (blocked) return blocked;
    const body = await c.req.parseBody();
    const form = { reason: str(body, 'reason', 40), details: str(body, 'details', 2000) };
    const result = await svc.fileReport(c.var.deps, { review: t.review, reporterId: c.var.viewer!.id, kind: 'member', ...form });
    if (result.kind === 'not_live') return notFound(c);
    if (result.kind === 'too_many') return tooMany(c, result.retryAfterSec, 'reports');
    if (result.kind === 'invalid') return reportForm(c, t, form, result.errors);
    // ok, already, own_review: the page explains each.
    return c.redirect(`/reviews/${t.review.publicId}/report${result.kind === 'ok' ? '?sent=1' : ''}`, 303);
  });

  r.get('/reviews/sent/:publicId', requireViewer(), async (c) => {
    const id = c.req.param('publicId');
    if (!isPublicId(id)) return notFound(c);
    const review = await svc.findMine(c.var.deps, c.var.viewer!.id, id);
    if (!review) return notFound(c);
    const [l] = await listingsByIds(c.var.deps.db, [review.listingId]);
    const reasons = review.status === 'rejected' ? review.reasonCodes.map((code) => REASON_TEXT[code]).filter((t): t is string => !!t) : [];
    return render(
      c,
      { title: 'Your review | NaiView', robots: 'noindex, nofollow' },
      <SentPage review={review} listing={{ name: l?.name ?? 'the product', slug: l?.slug ?? '' }} reasons={reasons} />,
    );
  });

  r.get('/account/reviews', requireViewer(), async (c) => {
    const mine = await svc.myReviews(c.var.deps, c.var.viewer!.id);
    const listings = await listingsByIds(c.var.deps.db, [...new Set(mine.map((m) => m.listingId))]);
    const byId = new Map(listings.map((l) => [l.id, l]));
    const items = mine.map((review) => ({ review, listingName: byId.get(review.listingId)?.name ?? 'Product', listingSlug: byId.get(review.listingId)?.slug ?? '' }));
    return render(c, { title: 'My reviews | NaiView', robots: 'noindex, nofollow', tab: 'account' }, <MyReviewsPage items={items} flash={takeFlash(c)} />);
  });

  return r;
}
