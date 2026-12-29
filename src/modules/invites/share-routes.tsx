/** Review links (section 37): the business's pages and the customer's side of `/r/{code}`. */
import type { Hono } from 'hono';
import { str } from '../../platform/forms';
import { type AppEnv, type Ctx, clientIp, ipPrefix } from '../../platform/http/context';
import { csrfToken } from '../../platform/http/middleware';
import { qrSvg } from '../../platform/qr';
import { hitLimit, limitReached } from '../../platform/store';
import { formatDate, hostBelongsTo, num } from '../../platform/text';
import { notFound } from '../../views/errors';
import { render } from '../../views/render';
import { LinkButton } from '../../views/ui';
import { isPublicListing, type ListingRow } from '../catalog';
import { requireViewer } from '../identity';
import { ratingOf } from '../reviews';
import { collectionClosedUntil, insiderOf } from '../vendors';
import { checkShareForm, INVITE, LINK_ID, readShareCode, SHARE, SHARE_CODE, type ShareForm } from './domain';
import * as share from './share-service';
import { NewShareLinkPage, ShareLanding, ShareLinkPage, ShareLinksPage } from './share-views';
import { LinkState, type LinkStateProps } from './views';

const NOINDEX = { robots: 'noindex, nofollow' as const };
const BLANK: ShareForm = { name: '', kind: 'open', days: '90', max: '' };
const MISS_WINDOW_SEC = 15 * 60;

const FLASH: Record<string, string> = {
  paused: 'Link paused. Anyone who opens it now sees that it is paused.',
  resumed: 'Link resumed.',
  kept: 'Kept paused. Resume it whenever you like.',
  ended: 'Link ended. Anyone who opens it now sees that it has ended.',
  same: 'Nothing changed: the link was already like that.',
};

/** Whether a code from a URL has the shape of a review link's, rather than a one-time invite's. */
export const isShareCode = (raw: string) => SHARE_CODE.test(readShareCode(raw));

const urlOf = (c: Ctx, code: string) => {
  const site = c.var.deps.config.siteUrl;
  return { url: `${site}/r/${code}`, short: `${site.replace(/^https?:\/\//, '')}/r/${code}` };
};

interface Team {
  listing: ListingRow;
  canEdit: boolean;
  owner: { listing: ListingRow; vendorId: string; by: string };
}

export function shareRoutes(r: Hono<AppEnv>, loadTeam: (c: Ctx) => Promise<Team | null>) {
  const base = (l: ListingRow) => `/business/listings/${l.slug}/review-links`;

  async function list(c: Ctx, t: Team) {
    const deps = c.var.deps;
    const links = await share.shareLinksOf(deps, t.listing.id);
    const totals = await share.shareTotals(deps, t.listing.id, links);
    return render(
      c,
      { ...NOINDEX, title: `Review links for ${t.listing.name} | NaiView`, area: 'business' },
      <ShareLinksPage listing={t.listing} canEdit={t.canEdit} links={links} totals={totals} flash={FLASH[c.req.query('done') ?? '']} csrf={csrfToken(c)} />,
    );
  }

  r.get('/business/listings/:slug/review-links', requireViewer('business'), async (c) => {
    const t = await loadTeam(c);
    return t ? list(c, t) : notFound(c);
  });

  r.get('/business/listings/:slug/review-links/new', requireViewer('business'), async (c) => {
    const t = await loadTeam(c);
    if (!t?.canEdit) return notFound(c);
    return render(c, { ...NOINDEX, title: `New review link for ${t.listing.name} | NaiView`, area: 'business' }, <NewShareLinkPage listing={t.listing} form={BLANK} errors={[]} csrf={csrfToken(c)} />);
  });

  r.post('/business/listings/:slug/review-links', requireViewer('business'), async (c) => {
    const t = await loadTeam(c);
    if (!t?.canEdit) return notFound(c);
    const body = await c.req.parseBody();
    const form: ShareForm = { name: str(body, 'name', 120), kind: str(body, 'kind', 10), days: str(body, 'days', 10), max: str(body, 'max', 12) };
    const meta = { ...NOINDEX, title: `New review link for ${t.listing.name} | NaiView`, area: 'business' as const };
    const checked = checkShareForm(form);
    if (!checked.ok) return render(c, meta, <NewShareLinkPage listing={t.listing} form={form} errors={checked.errors} csrf={csrfToken(c)} />, 422);
    const res = await share.createShareLink(c.var.deps, t.owner, checked.value);
    if (res.kind === 'refused') return render(c, meta, <NewShareLinkPage listing={t.listing} form={form} errors={[]} refused={res.message} csrf={csrfToken(c)} />, 422);
    return c.redirect(`${base(t.listing)}/${res.link.id}?made=1`, 303);
  });

  async function one(c: Ctx): Promise<{ t: Team; link: share.ShareView } | null> {
    const t = await loadTeam(c);
    const id = c.req.param('id') ?? '';
    const link = t && LINK_ID.test(id) ? await share.shareLinkOf(c.var.deps, t.listing.id, id) : null;
    return t && link ? { t, link } : null;
  }

  const qrOf = (c: Ctx, l: ListingRow, code: string) => qrSvg(urlOf(c, code).url, `QR code for ${urlOf(c, code).short}: review ${l.name} on NaiView`) ?? '';

  r.get('/business/listings/:slug/review-links/:id', requireViewer('business'), async (c) => {
    const o = await one(c);
    if (!o) return notFound(c);
    const { t, link } = o;
    const u = urlOf(c, link.code);
    return render(
      c,
      { ...NOINDEX, title: `${link.name}: review link for ${t.listing.name} | NaiView`, area: 'business' },
      <ShareLinkPage
        listing={t.listing}
        link={link}
        url={u.url}
        short={u.short}
        qr={qrOf(c, t.listing, link.code)}
        made={c.req.query('made') === '1'}
        canEdit={t.canEdit}
        flash={FLASH[c.req.query('done') ?? '']}
        csrf={csrfToken(c)}
      />,
    );
  });

  r.get('/business/listings/:slug/review-links/:id/qr.svg', requireViewer('business'), async (c) => {
    const o = await one(c);
    if (!o) return notFound(c);
    c.header('Content-Type', 'image/svg+xml; charset=utf-8');
    c.header('Content-Disposition', `attachment; filename="naiview-review-link-${o.link.code}.svg"`);
    return c.body(qrOf(c, o.t.listing, o.link.code));
  });

  r.post('/business/listings/:slug/review-links/:id/:action{pause|resume|end|keep}', requireViewer('business'), async (c) => {
    const o = await one(c);
    if (!o?.t.canEdit) return notFound(c);
    const action = c.req.param('action') as share.ShareAction;
    const changed = await share.setShareStatus(c.var.deps, o.link, c.var.viewer!.id, action);
    const done = !changed ? 'same' : { pause: 'paused', resume: 'resumed', keep: 'kept', end: 'ended' }[action];
    const toList = str(await c.req.parseBody(), 'back', 4) === 'list';
    return c.redirect(`${toList ? base(o.t.listing) : `${base(o.t.listing)}/${o.link.id}`}?done=${done}`, 303);
  });
}

// ---- The customer's side --------------------------------------------------------------------------------

type Found = Awaited<ReturnType<typeof share.shareByCode>>;

const meta = (title: string) => ({ ...NOINDEX, title: `${title} | NaiView` });
const home = <LinkButton href="/">Go to NaiView</LinkButton>;

function state(c: Ctx, title: string, view: Omit<LinkStateProps, 'title'>, status: 200 | 403 | 404 | 410 | 429) {
  return render(c, meta(title), <LinkState title={title} {...view} />, status);
}

/** The link for a code, with wrong codes counted per network as one-time links count them. */
async function find(c: Ctx, raw: string): Promise<Found | 'paused'> {
  const deps = c.var.deps;
  const now = deps.now();
  const key = `invite-miss:${await deps.keys.hash('ip', ipPrefix(clientIp(c)))}`;
  if (await limitReached(deps.db, key, INVITE.missesPer15Min, MISS_WINDOW_SEC, now)) return 'paused';
  const code = readShareCode(raw);
  const found = (await share.isOurCode(deps, code)) ? await share.shareByCode(deps, code) : null;
  if (!found) await hitLimit(deps.db, key, INVITE.missesPer15Min, MISS_WINDOW_SEC, now);
  return found;
}

/** Everything but the open link: a message, and the product page to go on to. */
async function blocked(c: Ctx, o: Found | 'paused'): Promise<Response | null> {
  if (o === 'paused') return state(c, 'Link checks are paused', { icon: 'clock', tone: 'warn', text: 'Too many wrong links came from your network. Try again in 15 minutes.', actions: home }, 429);
  if (!o || !isPublicListing(o.listing)) {
    return state(c, 'We can’t find this link', { icon: 'search', tone: 'warn', text: 'Check that you copied the whole link, or scan the QR code again.', actions: home }, 404);
  }
  const { link, listing: l } = o;
  const page = (
    <LinkButton href={`/products/${l.slug}/reviews`} kind="secondary">
      Go to the product page
    </LinkButton>
  );
  const v = c.var.viewer;
  if (v && ((l.vendorId !== null && (await insiderOf(c.var.deps, v.id)).includes(l.vendorId)) || hostBelongsTo(v.emailDomain, l.websiteDomain))) {
    const text = `You work at ${l.companyName} or for it, so a review from you would be a conflict of interest. You can share the link with customers instead.`;
    return state(c, 'You can’t review this product', { icon: 'user', tone: 'warn', text, actions: page }, 403);
  }
  const writable = l.state === 'claimed' || l.state === 'unclaimed';
  if (writable && l.vendorId && (await collectionClosedUntil(c.var.deps.db, l.vendorId, c.var.deps.now()))) {
    return state(c, 'This link doesn’t work now', { icon: 'clock', tone: 'warn', text: `You can still review ${l.name} from its page.`, actions: page }, 410);
  }
  if (o.state === 'ended' || !writable) {
    return state(c, 'This link has ended', { icon: 'clock', tone: 'warn', text: writable ? `It worked until ${formatDate(link.endedAt ?? link.expiresAt)}. You can still review ${l.name} from its page.` : `${l.name} isn’t taking reviews now.`, actions: page }, 410);
  }
  if (o.state === 'paused') {
    const text = `Too many people opened it from one network in a short time, so we paused it. Try again later, or review ${l.name} from its page.`;
    return state(c, 'This link is paused for a check', { icon: 'clock', tone: 'warn', text, actions: page }, 200);
  }
  if (o.state === 'full') {
    const text = link.kind === 'event' && !link.maxReviews ? `It has taken ${SHARE.eventPerDay} reviews today. Try again tomorrow, or review ${l.name} from its page.` : `It has reached its limit of ${num(link.maxReviews ?? SHARE.eventPerDay)} reviews. You can still review ${l.name} from its page.`;
    return state(c, 'This link is full', { icon: 'check', tone: 'teal', text, actions: page }, 200);
  }
  return null;
}

const network = async (c: Ctx) => c.var.deps.keys.hash('ip', ipPrefix(clientIp(c)));

/** GET /r/{code} for a review link: counts the open, and slows or pauses the link when one network opens it too often. */
export async function shareOpen(c: Ctx, raw: string) {
  const o = await find(c, raw);
  const stop = await blocked(c, o);
  if (stop || !o || o === 'paused') return stop!;
  const seen = await share.noteOpen(c.var.deps, o.link, await network(c));
  if (seen === 'paused') return (await blocked(c, { ...o, state: 'paused' }))!;
  if (seen === 'slow') return state(c, 'Too many opens from your network', { icon: 'clock', tone: 'warn', text: 'Many people on your network opened this link in the last minute. Try again in a minute.', actions: home }, 429);
  const rating = await ratingOf(c.var.deps.db, o.listing.id);
  return render(c, meta(`Review ${o.listing.name}`), <ShareLanding listing={o.listing} rating={rating} code={o.link.code} short={urlOf(c, o.link.code).short} csrf={csrfToken(c)} />);
}

/** POST /r/{code}/start: the review form, as whoever is signed in, or after signing in. */
export async function shareStart(c: Ctx, raw: string) {
  const o = await find(c, raw);
  const stop = await blocked(c, o);
  if (stop || !o || o === 'paused') return stop!;
  await share.noteStart(c.var.deps, o.link, await network(c));
  return c.redirect(`/products/${o.listing.slug}/write?invite=${o.link.id}`, 303);
}
