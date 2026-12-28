/** Promises HTTP interface: the business's badges page and the pages behind it, and the public badges. */
import { Hono } from 'hono';
import { str } from '../../platform/forms';
import { type AppEnv, type Ctx, cachePublic, EDGE_TAG } from '../../platform/http/context';
import { csrfToken } from '../../platform/http/middleware';
import { formatMonth } from '../../platform/text';
import { notFound } from '../../views/errors';
import { render } from '../../views/render';
import { categoryById, isListed, listingBySlug, MAX_PROMISES, needsOf, slugRedirect } from '../catalog';
import { awardProgress, BADGE_SHAPES, BADGE_STYLES, comingAwardsOf, liveAwardsOf, promiseState, statsFor, toRanked } from '../discovery';
import { requireViewer } from '../identity';
import { canEditListing, roleFor } from '../vendors';
import { badgePath, WIDGET_LAYOUTS, WIDGET_MINS, type WidgetLayout, type WidgetMin } from './domain';
import { AwardKitPage } from './awards-kit';
import { BadgesPage } from './badges-page';
import * as svc from './service';
import { Badge, PromisesPage, RatingBadge, RatingBadgePage, WidgetPage } from './views';

const FLASH = {
  made: { tone: 'ok', text: 'Promise made. It shows on your page within a few minutes.' },
  withdrawn: { tone: 'ok', text: 'Promise withdrawn. Reviewers’ answers stay on your page.' },
  full: { tone: 'warn', text: `You already have ${MAX_PROMISES} promises. Withdraw one to make another.` },
} as const;

export function promiseRoutes() {
  const r = new Hono<AppEnv>();

  /** The listing and whether this person may change it. Another company's listing is null, which answers 404. */
  async function mine(c: Ctx) {
    const l = await listingBySlug(c.var.deps.db, c.req.param('slug') ?? '');
    const role = l ? await roleFor(c.var.deps, c.var.viewer!.id, l) : null;
    return l && role ? { listing: l, canEdit: canEditListing(role) } : null;
  }

  r.get('/business/listings/:slug/badges', requireViewer('business'), async (c) => {
    const found = await mine(c);
    if (!found) return notFound(c);
    const l = found.listing;
    const deps = c.var.deps;
    const now = deps.now();
    const [standings, awards, coming, progress] = await Promise.all([svc.standings(deps, l), liveAwardsOf(deps.db, l.id, now), comingAwardsOf(deps.db, l.id, now), awardProgress(deps.db, l.id, now)]);
    return render(
      c,
      { title: `${l.name} badges | NaiView`, robots: 'noindex, nofollow', area: 'business' },
      <BadgesPage listing={l} site={deps.config.siteUrl} standings={standings} awards={awards} coming={coming} progress={progress} show={c.req.query('show') ?? ''} />,
    );
  });

  r.get('/business/listings/:slug/promises', requireViewer('business'), async (c) => {
    const found = await mine(c);
    if (!found) return notFound(c);
    const deps = c.var.deps;
    const l = found.listing;
    const [rows, category] = await Promise.all([svc.standings(deps, l), categoryById(deps.db, l.primaryCategoryId)]);
    const done = c.req.query('done') ?? '';
    return render(
      c,
      { title: `${l.name} promises | NaiView`, robots: 'noindex, nofollow', area: 'business' },
      <PromisesPage
        listing={l}
        categoryName={category?.listName ?? 'products like yours'}
        rows={rows}
        canEdit={found.canEdit}
        csrf={csrfToken(c)}
        site={deps.config.siteUrl}
        now={deps.now()}
        flash={Object.hasOwn(FLASH, done) ? FLASH[done as keyof typeof FLASH] : undefined}
      />,
    );
  });

  r.post('/business/listings/:slug/promises', requireViewer('business'), async (c) => {
    const found = await mine(c);
    if (!found?.canEdit) return notFound(c);
    const body = await c.req.parseBody();
    const action = str(body, 'action', 10);
    if (action !== 'make' && action !== 'withdraw') return notFound(c);
    const result = await svc.changePromise(c.var.deps, found.listing, c.var.viewer!.id, str(body, 'need', 80), action === 'make');
    if (result === 'unknown') return notFound(c);
    return c.redirect(`/business/listings/${found.listing.slug}/promises?done=${result}`, 303);
  });

  r.get('/business/listings/:slug/badge', requireViewer('business'), async (c) => {
    const found = await mine(c);
    if (!found) return notFound(c);
    const l = found.listing;
    return render(c, { title: `${l.name} rating badge | NaiView`, robots: 'noindex, nofollow', area: 'business' }, <RatingBadgePage listing={l} site={c.var.deps.config.siteUrl} />);
  });

  r.get('/business/listings/:slug/awards', requireViewer('business'), async (c) => {
    const found = await mine(c);
    if (!found) return notFound(c);
    const l = found.listing;
    const deps = c.var.deps;
    const now = deps.now();
    const [awards, coming, progress] = await Promise.all([liveAwardsOf(deps.db, l.id, now), comingAwardsOf(deps.db, l.id, now), awardProgress(deps.db, l.id, now)]);
    const picked = awards.find((a) => a.code === c.req.query('award')) ?? awards[0] ?? null;
    const style = BADGE_STYLES.find(([k]) => k === c.req.query('style'))?.[0] ?? 'colour';
    const shape = BADGE_SHAPES.find(([k]) => k === c.req.query('shape'))?.[0] ?? 'arch';
    return render(
      c,
      { title: `${l.name} award badges | NaiView`, robots: 'noindex, nofollow', area: 'business' },
      <AwardKitPage listing={l} site={deps.config.siteUrl} awards={awards} coming={coming} picked={picked} style={style} shape={shape} progress={progress} />,
    );
  });

  r.get('/business/listings/:slug/widget', requireViewer('business'), async (c) => {
    const found = await mine(c);
    if (!found) return notFound(c);
    const l = found.listing;
    const layout: WidgetLayout = WIDGET_LAYOUTS.find(([k]) => k === c.req.query('layout'))?.[0] ?? 'grid';
    const min: WidgetMin = WIDGET_MINS.find(([k]) => k === c.req.query('min'))?.[0] ?? '0';
    return render(
      c,
      { title: `${l.name} reviews widget | NaiView`, robots: 'noindex, nofollow', area: 'business' },
      <WidgetPage listing={l} site={c.var.deps.config.siteUrl} layout={layout} min={min} listed={isListed(l)} />,
    );
  });

  // The rating badge (S07). Like the promise badges it loads on other people's websites: no cookie, no visitor.
  r.get('/badge/:file{[a-z0-9-]+\\.svg}', async (c) => {
    const { db } = c.var.deps;
    const slug = c.req.param('file').replace(/\.svg$/, '');
    const l = await listingBySlug(db, slug);
    if (!l) {
      const moved = await slugRedirect(db, slug);
      return moved ? c.redirect(badgePath(moved), 301) : notFound(c);
    }
    if (!isListed(l)) return notFound(c);
    const ranked = toRanked(l, (await statsFor(db, [l.id])).get(l.id));
    cachePublic(c, 3600, [EDGE_TAG.listing(l.id)]);
    c.header('Cache-Control', 'public, max-age=3600');
    c.header('Content-Type', 'image/svg+xml; charset=utf-8');
    return c.body((<RatingBadge product={l.name} average={ranked.avg} reviews={ranked.count} />).toString());
  });

  // Loads on other people's websites, so it reads no cookie and names no visitor.
  r.get('/badge/:slug/:file{[a-z0-9-]+\\.svg}', async (c) => {
    const { db } = c.var.deps;
    const slug = c.req.param('slug');
    const needSlug = c.req.param('file').replace(/\.svg$/, '');
    const l = await listingBySlug(db, slug);
    if (!l) {
      const moved = await slugRedirect(db, slug);
      return moved ? c.redirect(badgePath(moved, needSlug), 301) : notFound(c);
    }
    if (!isListed(l)) return notFound(c);
    const [needs, stats] = await Promise.all([needsOf(db, l.primaryCategoryId), statsFor(db, [l.id])]);
    const need = needs.find((n) => n.slug === needSlug);
    const s = stats.get(l.id);
    const a = need ? s?.needs[need.id] : undefined;
    const kept = need && a && l.promises.includes(need.id) && promiseState(a) === 'kept';
    cachePublic(c, 3600, [EDGE_TAG.listing(l.id)]);
    c.header('Cache-Control', 'public, max-age=3600');
    c.header('Content-Type', 'image/svg+xml; charset=utf-8');
    const month = formatMonth(c.var.deps.now());
    return c.body((<Badge product={l.name} reviews={s?.reviewCount ?? 0} kept={kept ? { need: need.name, ...a, month } : null} />).toString());
  });

  return r;
}
