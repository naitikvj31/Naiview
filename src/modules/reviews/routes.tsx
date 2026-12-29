/** Reviews HTTP interface: pick a product, write (5 steps), sent page, My reviews, changing a review, appeals and reports. */
import { Hono } from 'hono';
import { randomToken } from '../../platform/crypto';
import { bool, type FieldError, str } from '../../platform/forms';
import type { Deps } from '../../platform/deps';
import { type AppEnv, type Ctx, cachePublic, clientIp, clientNetwork, ipPrefix, putCookie, readCookie } from '../../platform/http/context';
import { csrfToken } from '../../platform/http/middleware';
import { displayNameFor, formatUsd } from '../../platform/text';
import { notFound, StatusPage, tooMany } from '../../views/errors';
import { absUrl, render } from '../../views/render';
import { Alert, Card, Icon, LinkButton, LogoTile } from '../../views/ui';
import { categoryById, firstListings, type ListingRow, listingBySlug, listingsByIds, type NeedRow, needsOf, searchListings } from '../catalog';
import { requireViewer, setFlash, takeFlash, withViewer } from '../identity';
import { REASON_TEXT } from '../trust';
import { type EditForm, EMPTY_FORM, isOwnCompany, isPublicId, keepDown, MEMBER_REASONS, PARTS, partsDown, REPORT_REASON_TEXT, type ReviewForm, type StepError, validateReview } from './domain';
import { editState, sendEdit } from './edits';
import { decisionFor, fileAppeal, reviewByDecision } from './moderation';
import { draftOf, dropDraft, saveDraft } from './drafts';
import { type ExtraQuestion, extraFormValue } from './question-rules';
import { liveQuestions, questionsToFix } from './questions';
import { draftProof, dropDraftProof, proofFor, saveDraftProof } from './proofs';
import { answerRequest, requestToAnswer } from './reports';
import { canDelete, deleteOwnReview } from './privacy';
import { dropReminder, REMIND, rememberTooSoon } from './reminders';
import { findByPublicId, isLive, repliesFor, type ReviewRow } from './repo';
import * as svc from './service';
import { reviewerHome } from './badges';
import { BadgesPage } from './badge-views';
import { reviewerProfile } from './profile';
import { AnsweredPage, AppealPage, DeleteReviewPage, EditReviewPage, type FixRequest, type ListingSummary, MyReviewsPage, NoVotePage, ReportPage, ReportSentPage, RespondPage, ReviewerPage, SentPage, VotePage, type WaitingInvite, WritePage } from './views';
import { castVote, voteOf } from './votes';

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

/** `spent`: seconds already spent on a saved draft, so they count as time on the form. */
async function startToken(c: Ctx, spent = 0): Promise<string> {
  const ms = String(c.var.deps.now().getTime() - spent * 1000);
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
  return { slug: l.slug, name: l.name, companyName: l.companyName, categoryName: cat?.name ?? '', logoColor: l.logoColor, logo: l.logo, priceNote: priceNote(l), features: l.attributes.features ?? [] };
}

function readForm(body: Record<string, unknown>, needs: NeedRow[], features: string[], extras: ExtraQuestion[]): ReviewForm {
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
    features: Object.fromEntries(features.map((name, i) => [name, str(body, `feat_${i}`, 4)])),
    extras: Object.fromEntries(extras.map((q) => [q.id, str(body, `extra_${q.id}`, 4)])),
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

/** A sent review back in the form, to change it. The honesty tick is asked again. */
function formOf(review: ReviewRow, needs: NeedRow[], fullName: string | null, features: string[]): ReviewForm {
  const answer = (id: string) => (review.needAnswers[id] === undefined ? '' : review.needAnswers[id] ? 'yes' : 'no');
  const thumb = (name: string) => (review.featureThumbs[name] === undefined ? '' : review.featureThumbs[name] ? 'up' : 'down');
  return {
    relationship: review.relationship,
    role: review.reviewerRole,
    frequency: review.usageFrequency,
    duration: review.usageDuration,
    companySize: review.companySizeBand ?? '',
    industry: review.industry ?? '',
    needs: Object.fromEntries(needs.map((n) => [n.id, answer(n.id)])),
    rating: String(review.rating),
    parts: Object.fromEntries(PARTS.map(([k]) => [k, review.parts[k] === 0 ? 'na' : String(review.parts[k])])),
    features: Object.fromEntries(features.map((name) => [name, thumb(name)])),
    extras: Object.fromEntries(review.extraAnswers.map((a) => [a.id, extraFormValue(a)])),
    recommend: String(review.recommendScore),
    title: review.title,
    likes: review.likesText,
    dislikes: review.dislikesText,
    problem: review.problemText,
    outsideReward: review.outsideReward,
    display: !fullName || review.displayName === 'Anonymous reviewer' ? 'anonymous' : review.displayName === displayNameFor(fullName, 'full') ? 'full' : 'first_initial',
    honest: false,
  };
}

/** The file a form carries, or null when none was chosen. */
function fileIn(body: Record<string, unknown>): File | null {
  const f = body.proof;
  return f instanceof File && f.size > 0 ? f : null;
}

/** An invite link's id, as the invite page passes it on. Whether it is really this person's is checked later. */
function inviteIn(v: string | undefined): string | null {
  return v && /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(v) ? v : null;
}

function writable(l: ListingRow | undefined): l is ListingRow {
  return !!l && (l.state === 'claimed' || l.state === 'unclaimed');
}

export interface ReviewFeeds {
  /** Businesses a person is on the team of, or asking to join. Their products are theirs: no reviews, votes or member reports. */
  teams: (deps: Deps, userId: string) => Promise<string[]>;
  /** Of those, the ones their agency works for: the page says why in its own words. */
  clients: (deps: Deps, userId: string) => Promise<string[]>;
  /** Review invites still open for this person, from businesses they bought from. */
  invites: (deps: Deps, userId: string) => Promise<WaitingInvite[]>;
}

export function reviewRoutes(feeds: ReviewFeeds) {
  const r = new Hono<AppEnv>();
  /** Why this person can't act as a buyer on this listing: their email is at the company, or they're on its team. */
  const insider = async (c: Ctx, l: ListingRow): Promise<'domain' | 'team' | 'agency' | null> => {
    const viewer = c.var.viewer!;
    if (isOwnCompany(viewer, l)) return 'domain';
    if (l.vendorId === null || !(await feeds.teams(c.var.deps, viewer.id)).includes(l.vendorId)) return null;
    return (await feeds.clients(c.var.deps, viewer.id)).includes(l.vendorId) ? 'agency' : 'team';
  };

  // Public reviewer profiles (B07). Kept out of search engines, and never cached: turning one off takes it down at once.
  r.get('/reviewers/:handle', withViewer, async (c) => {
    const handle = c.req.param('handle');
    const profile = await reviewerProfile(c.var.deps, handle, clientNetwork(c).country);
    if (!profile) return notFound(c);
    const mine = c.var.viewer?.profileHandle === handle;
    return render(
      c,
      { title: `${profile.name}’s reviews | NaiView`, robots: 'noindex, follow', description: `Reviews ${profile.name} wrote on NaiView.` },
      <ReviewerPage profile={profile} mine={mine} />,
    );
  });
  r.get('/trust/reviewer-badges', (c) => {
    cachePublic(c, 3600);
    return render(
      c,
      {
        title: 'Reviewer badges and how they’re earned | NaiView',
        description: 'NaiView reviewer badges come from live reviews by fixed rules. Nobody can buy one, and a badge goes when its rule stops holding.',
        canonical: absUrl(c, '/trust/reviewer-badges'),
        robots: 'index, follow',
      },
      <BadgesPage />,
    );
  });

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
                <LogoTile name={l.name} color={l.logoColor} logo={l.logo} size="sm" />
                <div class="stack-xs stack grow">
                  <span class="strong">{l.name}</span>
                  <span class="small">{l.companyName}</span>
                </div>
              </div>
              <LinkButton href={`/products/${l.slug}/write`} kind="secondary" icon="star" size="sm" label={`Write a review of ${l.name}`}>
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
    const [sum, needs, extras] = await Promise.all([summary(c, l), needsOf(c.var.deps.db, l.primaryCategoryId), liveQuestions(c.var.deps.db, l.primaryCategoryId)]);
    const inside = await insider(c, l);
    if (inside) {
      return render(
        c,
        meta(l.name),
        <div class="status">
          <span class="status-ic bad">
            <Icon name="lock" size={28} />
          </span>
          <h1 class="h1">You can’t review {l.name}</h1>
          <p class="sub">
            {inside === 'domain' ? `You’re signed in with an email at ${viewer.emailDomain}, which is ${l.companyName}’s own domain.` : inside === 'agency' ? `Your agency works for ${l.companyName}, or did in the last year.` : `You’re on ${l.companyName}’s team on NaiView.`}{' '}
            {inside === 'agency' ? 'People can’t review a business they work for.' : `People can’t review their own company’s products. Your business account is where you manage ${l.name}’s page instead.`}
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
    const draft = await draftOf(c.var.deps.db, viewer.id, l.id);
    return render(
      c,
      meta(l.name),
      <WritePage
        listing={sum}
        needs={needs}
        extras={extras}
        form={draft?.form ?? EMPTY_FORM}
        errors={[]}
        csrf={csrfToken(c)}
        startToken={await startToken(c, draft?.seconds)}
        proof={await draftProof(c.var.deps.db, viewer.id, l.id)}
        notice={flash ? <Alert tone="ok" role="status">{flash}</Alert> : undefined}
        invite={inviteIn(c.req.query('invite')) ?? draft?.invite ?? null}
        draftAt={draft?.savedAt}
      />,
    );
  });

  /** Handles the form for a new review, and for one being changed after a moderator asked (`fix`). */
  async function handleForm(c: Ctx, l: ListingRow, fix?: { review: ReviewRow; request: FixRequest }) {
    const deps = c.var.deps;
    const viewer = c.var.viewer!;
    const body = await c.req.parseBody();
    const [sum, needs, extras] = await Promise.all([
      summary(c, l),
      needsOf(deps.db, l.primaryCategoryId),
      fix ? questionsToFix(deps.db, l.primaryCategoryId, fix.review.extraAnswers) : liveQuestions(deps.db, l.primaryCategoryId),
    ]);
    const down = fix?.request.down ?? [];
    const form = keepDown(readForm(body, needs, sum.features, extras), down);
    const intent = str(body, 'intent', 12);
    const token = str(body, 't', 80);
    const invite = fix ? null : inviteIn(str(body, 'invite', 40));
    const again = async (errors: StepError[], o: { preview?: { displayName: string }; at?: number } = {}) =>
      render(
        c,
        meta(l.name),
        <WritePage
          listing={sum}
          needs={needs}
          extras={extras}
          form={form}
          errors={errors}
          csrf={csrfToken(c)}
          startToken={token || (await startToken(c))}
          proof={await draftProof(deps.db, viewer.id, l.id)}
          fix={fix?.request}
          invite={invite}
          {...o}
        />,
        errors.length ? 422 : 200,
      );

    if (intent === 'drop_proof') {
      await dropDraftProof(deps, viewer.id, l.id);
      return again([], { at: 5 });
    }
    const back = `/products/${l.slug}/write`;
    if (intent === 'discard' && !fix) {
      await dropDraft(deps.db, viewer.id, l.id);
      await dropDraftProof(deps, viewer.id, l.id);
      setFlash(c, 'draft_deleted');
      return c.redirect(back, 303);
    }
    // The file is kept first: whatever else is wrong with the form, nobody has to choose it twice.
    const file = fileIn(body);
    const fileError = file ? await saveDraftProof(deps, { authorId: viewer.id, listingId: l.id }, file) : null;
    if (intent === 'save' && !fix) {
      await saveDraft(deps.db, viewer.id, l.id, { form, seconds: (await formSeconds(c, token)) ?? 0, invite }, deps.now());
      if (fileError) return again([{ step: 5, field: 'proof', message: fileError }], { at: 5 });
      setFlash(c, 'draft_saved');
      return c.redirect(back, 303);
    }
    const checked = validateReview(form, { product: l.name, company: l.companyName }, needs.map((n) => n.id), sum.features, down, extras);
    // A review sent back for changes already exists, so only a new one gets the reminder, and the promise.
    const tooSoon = !fix && form.duration === 'lt1m';
    if (tooSoon) await rememberTooSoon(deps.db, viewer.id, l.id, deps.now());
    const errors = checked.ok ? [] : checked.errors.map((e) => (tooSoon && e.field === 'duration' ? { ...e, message: `${e.message} ${REMIND.note}` } : e));
    if (fileError) errors.push({ step: 5, field: 'proof', message: fileError });
    else if (fix?.request.wantsProof && intent !== 'preview' && !(await draftProof(deps.db, viewer.id, l.id))) {
      errors.push({ step: 5, field: 'proof', message: `Add a file that shows you use ${l.name}.` });
    }
    if (!checked.ok || errors.length) return again(errors);
    if (intent === 'preview') return again([], { preview: { displayName: svc.displayFor(viewer, checked.value.display) } });

    const sending = {
      viewer,
      listing: l,
      review: checked.value,
      formSeconds: await formSeconds(c, token),
      ipPrefix: ipPrefix(clientIp(c)),
      network: clientNetwork(c),
      deviceId: deviceId(c),
      invite,
      teams: await feeds.teams(deps, viewer.id),
    };
    const result = fix ? await svc.resubmitReview(deps, fix.review, sending) : await svc.submitReview(deps, sending);
    if (result.kind === 'own_company') return c.redirect(`/products/${l.slug}/write`, 303);
    if (result.kind === 'rate_limited') return tooMany(c, result.retryAfterSec, 'reviews');
    // A double click sends the file twice; the review already has the first one.
    if (result.kind === 'already') await dropDraftProof(deps, viewer.id, l.id);
    await dropReminder(deps.db, viewer.id, l.id);
    await dropDraft(deps.db, viewer.id, l.id);
    return c.redirect(`/reviews/sent/${result.publicId}`, 303);
  }

  r.post('/products/:slug/write', requireViewer(), async (c) => {
    const l = await listingBySlug(c.var.deps.db, c.req.param('slug'));
    return writable(l) ? handleForm(c, l) : notFound(c);
  });

  // ---- Changing a review after a moderator asked (C03, C06) -----------------------------------------

  async function openRequest(c: Ctx): Promise<{ listing: ListingRow; fix: { review: ReviewRow; request: FixRequest } } | { goTo: string } | null> {
    const deps = c.var.deps;
    const id = c.req.param('publicId');
    const review = isPublicId(id) ? await svc.findMine(deps, c.var.viewer!.id, id) : undefined;
    if (!review) return null;
    if (review.status !== 'needs_info') return { goTo: `/reviews/sent/${review.publicId}` };
    const [[listing], d] = await Promise.all([listingsByIds(deps.db, [review.listingId]), decisionFor(deps, review)]);
    if (!writable(listing) || !d) return null;
    const request = {
      action: `/account/reviews/${review.publicId}/fix`,
      reasonText: d.reasonText,
      note: d.note,
      due: d.replyBy,
      wantsProof: d.reason === 'no_proof' && review.verificationLevel < 3,
      proven: review.verificationLevel >= 3,
      down: partsDown(review),
      counterPath: `/account/reviews/${review.publicId}/counter-notice`,
    };
    return { listing, fix: { review, request } };
  }

  r.get('/account/reviews/:publicId/fix', requireViewer(), async (c) => {
    const found = await openRequest(c);
    if (!found) return notFound(c);
    if ('goTo' in found) return c.redirect(found.goTo, 303);
    const { listing, fix } = found;
    const viewer = c.var.viewer!;
    const db = c.var.deps.db;
    const [sum, needs, extras, proof] = await Promise.all([
      summary(c, listing),
      needsOf(db, listing.primaryCategoryId),
      questionsToFix(db, listing.primaryCategoryId, fix.review.extraAnswers),
      draftProof(db, viewer.id, listing.id),
    ]);
    return render(
      c,
      meta(listing.name),
      <WritePage
        listing={sum}
        needs={needs}
        extras={extras}
        form={formOf(fix.review, needs, viewer.displayName, sum.features)}
        errors={[]}
        csrf={csrfToken(c)}
        startToken={await startToken(c)}
        proof={proof}
        fix={fix.request}
        at={fix.request.wantsProof ? 5 : 4}
      />,
    );
  });

  r.post('/account/reviews/:publicId/fix', requireViewer(), async (c) => {
    const found = await openRequest(c);
    if (!found) return notFound(c);
    return 'goTo' in found ? c.redirect(found.goTo, 303) : handleForm(c, found.listing, found.fix);
  });

  // ---- Editing a published review (section 53, K09) -------------------------------------------------

  const EDIT_META = (name: string) => ({ title: `Edit your ${name} review | NaiView`, robots: 'noindex, nofollow' as const });

  async function editPage(c: Ctx, review: ReviewRow, o: { form?: EditForm; errors?: FieldError[]; offered?: boolean; status?: 200 | 422 } = {}) {
    const deps = c.var.deps;
    const [[listing], replies, state] = await Promise.all([listingsByIds(deps.db, [review.listingId]), repliesFor(deps.db, [review.id]), editState(deps.db, review.id, deps.now())]);
    if (!listing) return notFound(c);
    const sent = c.req.method === 'GET' ? (c.req.query('sent') ?? null) : null;
    const form = o.form ?? { rating: String(review.rating), likes: review.likesText, dislikes: review.dislikesText, reason: '', offered: '' };
    return render(
      c,
      EDIT_META(listing.name),
      <EditReviewPage review={review} listing={listing} reply={replies.get(review.id)} state={state} form={form} errors={o.errors ?? []} csrf={csrfToken(c)} sent={sent} offered={o.offered} />,
      o.status ?? 200,
    );
  }

  /** The writer's own live review, or where to send them instead. */
  async function ownLive(c: Ctx): Promise<ReviewRow | { goTo: string } | null> {
    const id = c.req.param('publicId') ?? '';
    const review = isPublicId(id) ? await svc.findMine(c.var.deps, c.var.viewer!.id, id) : undefined;
    if (!review) return null;
    return review.status === 'published' ? review : { goTo: `/reviews/sent/${review.publicId}` };
  }

  r.get('/account/reviews/:publicId/edit', requireViewer(), async (c) => {
    const found = await ownLive(c);
    if (!found) return notFound(c);
    return 'goTo' in found ? c.redirect(found.goTo, 303) : editPage(c, found);
  });

  r.post('/account/reviews/:publicId/edit', requireViewer(), async (c) => {
    const deps = c.var.deps;
    const found = await ownLive(c);
    if (!found) return notFound(c);
    if ('goTo' in found) return c.redirect(found.goTo, 303);
    const body = await c.req.parseBody();
    const form: EditForm = { rating: str(body, 'rating', 2), likes: str(body, 'likes', 2400), dislikes: str(body, 'dislikes', 2400), reason: str(body, 'reason', 12), offered: str(body, 'offered', 4) };
    const [[listing], replies] = await Promise.all([listingsByIds(deps.db, [found.listingId]), repliesFor(deps.db, [found.id])]);
    if (!listing) return notFound(c);
    const result = await sendEdit(deps, {
      viewer: c.var.viewer!,
      review: found,
      listing,
      reply: replies.get(found.id),
      form,
      ipPrefix: ipPrefix(clientIp(c)),
      network: clientNetwork(c),
      deviceId: deviceId(c),
      teams: await feeds.teams(deps, c.var.viewer!.id),
    });
    if (result.kind === 'sent') return c.redirect(`/account/reviews/${found.publicId}/edit?sent=${result.status}`, 303);
    if (result.kind === 'rate_limited') return tooMany(c, result.retryAfterSec, 'reviews');
    if (result.kind === 'gone') return c.redirect(`/reviews/sent/${found.publicId}`, 303);
    if (result.kind === 'offered') return editPage(c, found, { form, offered: true, status: 422 });
    if (result.kind === 'limit') return editPage(c, found, { form, status: 422 });
    return editPage(c, found, { form, errors: result.errors, status: 422 });
  });

  // ---- One appeal (C06, C07) ------------------------------------------------------------------------

  async function appealTarget(c: Ctx) {
    const deps = c.var.deps;
    const review = await reviewByDecision(deps.db, c.var.viewer!.id, c.req.query('d') ?? '');
    if (!review) return null;
    const [[listing], decision] = await Promise.all([listingsByIds(deps.db, [review.listingId]), decisionFor(deps, review)]);
    return listing && decision ? { review, listing, decision } : null;
  }

  const appealPage = async (c: Ctx, t: NonNullable<Awaited<ReturnType<typeof appealTarget>>>, body = '', errors: FieldError[] = []) =>
    render(
      c,
      { title: 'Ask us to look again | NaiView', robots: 'noindex, nofollow' },
      <AppealPage
        decision={t.decision}
        listingName={t.listing.name}
        body={body}
        errors={errors}
        csrf={csrfToken(c)}
        proof={await draftProof(c.var.deps.db, t.review.authorId, t.listing.id)}
        askProof={t.review.verificationLevel < 3}
      />,
      errors.length ? 422 : 200,
    );

  r.get('/appeals/new', requireViewer(), async (c) => {
    const t = await appealTarget(c);
    if (!t) return notFound(c);
    return t.decision.canAppeal ? appealPage(c, t) : c.redirect(`/reviews/sent/${t.review.publicId}`, 303);
  });

  r.post('/appeals/new', requireViewer(), async (c) => {
    const deps = c.var.deps;
    const t = await appealTarget(c);
    if (!t) return notFound(c);
    const done = () => c.redirect(`/reviews/sent/${t.review.publicId}`, 303);
    if (!t.decision.canAppeal) return done();
    const form = await c.req.parseBody();
    const body = str(form, 'body', 2000);
    const who = { authorId: t.review.authorId, listingId: t.listing.id };
    if (str(form, 'intent', 12) === 'drop_proof') {
      await dropDraftProof(deps, who.authorId, who.listingId);
      return appealPage(c, t, body);
    }
    const file = t.review.verificationLevel < 3 ? fileIn(form) : null;
    const fileError = file ? await saveDraftProof(deps, who, file) : null;
    if (fileError) return appealPage(c, t, body, [{ field: 'proof', message: fileError }]);
    const result = await fileAppeal(deps, t.review, body);
    if (result.kind === 'invalid') return appealPage(c, t, body, result.errors);
    if (result.kind === 'too_many') return tooMany(c, result.retryAfterSec, 'appeals');
    return done();
  });

  // ---- Answering a removal request (C13) -------------------------------------------------------------

  async function requestTarget(c: Ctx) {
    const deps = c.var.deps;
    const id = c.req.param('publicId');
    const review = isPublicId(id) ? await svc.findMine(deps, c.var.viewer!.id, id) : undefined;
    if (!review) return null;
    const [[listing], request] = await Promise.all([listingsByIds(deps.db, [review.listingId]), requestToAnswer(deps, review)]);
    return listing ? { review, listing, request } : null;
  }

  const respondPage = async (c: Ctx, t: NonNullable<Awaited<ReturnType<typeof requestTarget>>>, answer = '', errors: FieldError[] = []) =>
    render(
      c,
      { title: 'Answer a removal request | NaiView', robots: 'noindex, nofollow' },
      <RespondPage
        review={t.review}
        listingName={t.listing.name}
        reason={REPORT_REASON_TEXT[t.request!.reason]}
        respondBy={t.request!.respondBy!}
        answer={answer}
        errors={errors}
        csrf={csrfToken(c)}
        proof={await draftProof(c.var.deps.db, t.review.authorId, t.listing.id)}
      />,
      errors.length ? 422 : 200,
    );

  const answered = (c: Ctx, t: NonNullable<Awaited<ReturnType<typeof requestTarget>>>, dueAt: Date | null) =>
    render(c, { title: 'Answer a removal request | NaiView', robots: 'noindex, nofollow' }, <AnsweredPage listingName={t.listing.name} dueAt={dueAt} back="/account/reviews" />);

  r.get('/account/reviews/:publicId/respond', requireViewer(), async (c) => {
    const t = await requestTarget(c);
    if (!t) return notFound(c);
    return t.request ? respondPage(c, t) : answered(c, t, null);
  });

  r.post('/account/reviews/:publicId/respond', requireViewer(), async (c) => {
    const deps = c.var.deps;
    const t = await requestTarget(c);
    if (!t) return notFound(c);
    if (!t.request) return answered(c, t, null);
    const form = await c.req.parseBody();
    const answer = str(form, 'answer', 3000);
    const who = { authorId: t.review.authorId, listingId: t.listing.id };
    if (str(form, 'intent', 12) === 'drop_proof') {
      await dropDraftProof(deps, who.authorId, who.listingId);
      return respondPage(c, t, answer);
    }
    const file = fileIn(form);
    const fileError = file ? await saveDraftProof(deps, who, file) : null;
    if (fileError) return respondPage(c, t, answer, [{ field: 'proof', message: fileError }]);
    const result = await answerRequest(deps, t.review, answer);
    if (result.kind === 'invalid') return respondPage(c, t, answer, result.errors);
    return answered(c, t, result.kind === 'ok' ? result.dueAt : null);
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
  async function cannotReport(c: Ctx, review: ReviewRow, l: ListingRow) {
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
    const inside = await insider(c, l);
    if (inside === 'agency') {
      return render(
        c,
        REPORT_META,
        <StatusPage icon="info" tone="teal" title="Your agency can’t report this review">
          <p class="sub">
            Your agency works for {l.companyName}, or did in the last year. {l.companyName} can report it from its own business account.
          </p>
        </StatusPage>,
        403,
      );
    }
    if (inside) {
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
            {inside === 'domain' ? `You’re signed in with an email at ${viewer.emailDomain}, which is ${l.companyName}’s own domain.` : `You’re on ${l.companyName}’s team on NaiView.`}{' '}
            Businesses report reviews of their own listings from their business account, where the Trust desk can see the records you checked.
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
    const blocked = await cannotReport(c, t.review, t.listing);
    if (blocked) return blocked;
    const mine = await svc.reportOf(c.var.deps, t.review.id, c.var.viewer!.id);
    if (!mine) return reportForm(c, t);
    return render(c, REPORT_META, <ReportSentPage report={mine} already={c.req.query('sent') !== '1'} back={backTo(t)} backLabel={`Back to ${t.listing.name} reviews`} />);
  });

  r.post('/reviews/:publicId/report', requireViewer(), async (c) => {
    const t = await reportTarget(c);
    if (!t) return notFound(c);
    const blocked = await cannotReport(c, t.review, t.listing);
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

  // ---- Helpful votes (section 49, boards 34 and 35). The product page links here, so it can stay cached; app.js
  // takes this page's form to save a vote in place.
  const VOTE_META = { title: 'Was this review helpful? | NaiView', robots: 'noindex, nofollow' } as const;
  const SAVED = ['yes', 'no', 'none'] as const;

  function cannotVote(c: Ctx, kind: 'own' | 'business', l: ListingRow) {
    const page =
      kind === 'own' ? (
        <NoVotePage title="This is your review" why="You can’t vote on your own review." action={<LinkButton href="/account/reviews">Go to My reviews</LinkButton>} />
      ) : (
        <NoVotePage
          title={`Votes from ${l.companyName} don’t count`}
          why={`Votes from ${l.companyName} don’t count. To report a review, use your business account.`}
          action={<LinkButton href={`/products/${l.slug}/reviews`}>{`Back to ${l.name} reviews`}</LinkButton>}
        />
      );
    return render(c, VOTE_META, page, 403);
  }

  r.get('/reviews/:publicId/helpful', requireViewer(), async (c) => {
    const t = await reportTarget(c);
    if (!t) return notFound(c);
    const viewer = c.var.viewer!;
    if (t.review.authorId === viewer.id) return cannotVote(c, 'own', t.listing);
    if (await insider(c, t.listing)) return cannotVote(c, 'business', t.listing);
    const mine = await voteOf(c.var.deps.db, t.review.id, viewer.id);
    const saved = SAVED.find((s) => s === c.req.query('saved')) ?? null;
    return render(
      c,
      VOTE_META,
      <VotePage
        review={t.review}
        listingName={t.listing.name}
        vote={mine?.vote ?? null}
        saved={saved}
        action={`/reviews/${t.review.publicId}/helpful`}
        back={backTo(t)}
        csrf={csrfToken(c)}
      />,
    );
  });

  r.post('/reviews/:publicId/helpful', requireViewer(), async (c) => {
    const t = await reportTarget(c);
    if (!t) return notFound(c);
    const body = await c.req.parseBody();
    const asked = str(body, 'vote', 8);
    if (asked !== 'yes' && asked !== 'no' && asked !== 'none') return c.redirect(`/reviews/${t.review.publicId}/helpful`, 303);
    const result = await castVote(c.var.deps, {
      review: t.review,
      listing: t.listing,
      viewer: c.var.viewer!,
      vote: asked === 'none' ? null : asked,
      ipPrefix: ipPrefix(clientIp(c)),
      deviceId: deviceId(c),
      teams: await feeds.teams(c.var.deps, c.var.viewer!.id),
    });
    if (result.kind === 'not_live') return notFound(c);
    if (result.kind === 'own' || result.kind === 'business') return cannotVote(c, result.kind, t.listing);
    if (result.kind === 'too_many') return tooMany(c, result.retryAfterSec, 'votes');
    return c.redirect(`/reviews/${t.review.publicId}/helpful?saved=${asked}`, 303);
  });

  r.get('/reviews/sent/:publicId', requireViewer(), async (c) => {
    const id = c.req.param('publicId');
    if (!isPublicId(id)) return notFound(c);
    const review = await svc.findMine(c.var.deps, c.var.viewer!.id, id);
    if (!review) return notFound(c);
    const [[l], decision, proof] = await Promise.all([listingsByIds(c.var.deps.db, [review.listingId]), decisionFor(c.var.deps, review), proofFor(c.var.deps.db, review.id)]);
    const reasons = review.status === 'rejected' ? review.reasonCodes.map((code) => REASON_TEXT[code]).filter((t): t is string => !!t) : [];
    return render(
      c,
      { title: 'Your review | NaiView', robots: 'noindex, nofollow' },
      <SentPage review={review} listing={{ name: l?.name ?? 'the product', slug: l?.slug ?? '' }} reasons={reasons} decision={decision} hasProof={!!proof} />,
    );
  });

  /** The viewer's own review in the address, if they may delete it, with its product's name. */
  async function deletable(c: Ctx) {
    const review = await findByPublicId(c.var.deps.db, c.req.param('publicId') ?? '');
    if (!review || review.authorId !== c.var.viewer!.id || !canDelete(review.status)) return null;
    const [l] = await listingsByIds(c.var.deps.db, [review.listingId]);
    return { review, product: l?.name ?? 'this product' };
  }

  const deletePage = (c: Ctx, d: { review: ReviewRow; product: string }, error?: string, status: 200 | 422 | 429 = 200) =>
    render(c, { title: 'Delete your review | NaiView', robots: 'noindex, nofollow', tab: 'account' }, <DeleteReviewPage review={d.review} product={d.product} error={error} csrf={csrfToken(c)} />, status);

  r.get('/account/reviews/:publicId/delete', requireViewer(), async (c) => {
    const d = await deletable(c);
    return d ? deletePage(c, d) : notFound(c);
  });

  r.post('/account/reviews/:publicId/delete', requireViewer(), async (c) => {
    const d = await deletable(c);
    if (!d) return notFound(c);
    if (!bool(await c.req.parseBody(), 'confirm')) return deletePage(c, d, 'Tick the box to confirm, then press Delete review.', 422);
    const done = await deleteOwnReview(c.var.deps, c.var.viewer!.id, d.review.publicId);
    if (done === 'busy') return deletePage(c, d, 'You can delete 5 reviews a day. Try again tomorrow.', 429);
    if (!done) return notFound(c);
    setFlash(c, 'review_deleted');
    return c.redirect('/account/reviews', 303);
  });

  r.get('/account/reviews', requireViewer(), async (c) => {
    const mine = await svc.myReviews(c.var.deps, c.var.viewer!.id);
    const listings = await listingsByIds(c.var.deps.db, [...new Set(mine.map((m) => m.listingId))]);
    const byId = new Map(listings.map((l) => [l.id, l]));
    const items = mine.map((review) => ({ review, listingName: byId.get(review.listingId)?.name ?? 'Product', listingSlug: byId.get(review.listingId)?.slug ?? '' }));
    const v = c.var.viewer!;
    const [home, invites] = await Promise.all([reviewerHome(c.var.deps, v.id), feeds.invites(c.var.deps, v.id)]);
    return render(
      c,
      { title: 'My reviews | NaiView', robots: 'noindex, nofollow', tab: 'account' },
      <MyReviewsPage items={items} home={home} firstName={v.displayName?.split(/\s+/)[0] || null} profileHandle={v.profileHandle} flash={takeFlash(c)} invites={invites} csrf={csrfToken(c)} now={c.var.deps.now()} />,
    );
  });

  return r;
}
