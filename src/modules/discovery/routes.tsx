/** Buyer pages and crawler files. Every public page sets its title, description, canonical and robots here. */
import { Hono } from 'hono';
import type { Db } from '../../platform/db/client';
import { str } from '../../platform/forms';
import { type AppEnv, type Ctx, cachePublic, clientIp, clientNetwork, EDGE_TAG, tagEdge } from '../../platform/http/context';
import { csrfToken } from '../../platform/http/middleware';
import { formatMonth, plural } from '../../platform/text';
import { notFound } from '../../views/errors';
import { absUrl, render } from '../../views/render';
import { Icon } from '../../views/ui';
import {
  checkedNotes,
  allCategories, allNeeds, type CategoryRow, categoryById, categoryBySlug, firstNeeds, type ListingRow, isListed, isPublicListing, listingById, listingBySlug, listingCounts,
  type NeedRow, needsOf, searchCategories, searchListings, searchNeeds, slugRedirect,
} from '../catalog';
import { requestsOpen, visitLinks } from '../commerce';
import { ARTICLES } from '../help';
import { listPublished, profileLinksFor, publishedFacts, removedNotes, repliesFor, replyRateFor, type SortKey } from '../reviews';
import { COMPARE_MAX, comparePath, enoughAnswers, INDEX_RULES, NEEDS, parseCompare, pickDescription, pickTitle, rankByNeeds, SITEMAP, tally, titleYear } from './domain';
import { breadcrumbs, itemList, organization, pricingLd, productLd, robotsTxt, sitemapIndex, type SitemapUrl, urlset, website } from './seo';
import { answersByNeed, categoryOf, loadRanked, needCounts, type Place, places, statsFor, topRated, toRanked, totals } from './service';
import { askAboutMap, checkQuestion, latestMap, latestPeriod, mapSummaries, type MapSize, periodLabel, type QuestionForm, SIZES } from './trust-map';
import { mapPath, MapQuestionPage, type OffMap, type OnMap, TrustMapPage } from './trust-map-views';
import { widgetRoutes } from './widget';
import { AlternativesPage, CategoriesPage, type CategoryFilters, CategoryPage, ComparePage, ComparePicker, HomePage, NeedPage, priceFrom, PricingPage, ProductPage, type ReviewFilters, REVIEW_SIZES, SearchPage } from './views';

const PER_PAGE = 10;
const LISTINGS_PER_PAGE = 20;

/** Section 87: a pricing page is indexed only while its prices were checked in the last 90 days. */
function pricingFresh(checkedAt: string | null | undefined, now: Date): boolean {
  return !!checkedAt && INDEX_RULES.pricing(true, (now.getTime() - new Date(checkedAt).getTime()) / 86_400_000);
}

function withReviews(items: { count: number }[]): number {
  return items.filter((i) => i.count >= 3).length;
}

function lastReview(items: Place[]): Date | undefined {
  return items.reduce<Date | undefined>((d, i) => (i.lastReviewAt && (!d || i.lastReviewAt > d) ? i.lastReviewAt : d), undefined);
}

/** "?page=2" as a number. "?page=1" and anything odd read as 1. */
function pageOf(v: string | undefined): number {
  return /^[1-9][0-9]{0,3}$/.test(v ?? '') ? Number(v) : 1;
}

/**
 * Finds a listing for a public page. Old slugs and merged listings answer 301 to the current page; drafts are 404.
 * Suspended and discontinued pages open with a notice, and are left out of lists, search and sitemaps.
 */
async function findListing(c: Ctx, slug: string, suffix: string): Promise<ListingRow | Response> {
  const db = c.var.deps.db;
  const l = await listingBySlug(db, slug);
  if (!l) {
    const moved = await slugRedirect(db, slug);
    return moved ? c.redirect(`/products/${moved}${suffix}`, 301) : notFound(c);
  }
  if (l.state === 'merged' && l.mergedInto) {
    const target = await listingById(db, l.mergedInto);
    return target && isPublicListing(target) ? c.redirect(`/products/${target.slug}${suffix}`, 301) : notFound(c);
  }
  if (!isPublicListing(l)) return notFound(c);
  return l;
}

/** A query value from a fixed list; anything else (including a missing value) is the fallback. */
function pick<T extends string>(v: string | undefined, allowed: readonly T[], fallback: T): T {
  return v !== undefined && (allowed as readonly string[]).includes(v) ? (v as T) : fallback;
}

function byCategory(all: Place[]): Map<string, Place[]> {
  const m = new Map<string, Place[]>();
  for (const p of all) {
    const list = m.get(p.categoryId);
    if (list) list.push(p);
    else m.set(p.categoryId, [p]);
  }
  return m;
}

/** The "best for" pages search engines may list, each with the products ranked on it. */
async function needPages(db: Db, byCat: Map<string, Place[]>): Promise<{ need: NeedRow; category: CategoryRow; ranked: Place[] }[]> {
  const [cats, needs, answers] = await Promise.all([allCategories(db), allNeeds(db), answersByNeed(db)]);
  const categories = new Map(cats.map((x) => [x.id, x]));
  return needs
    .map((need) => ({ need, category: categories.get(need.categoryId)!, ranked: (byCat.get(need.categoryId) ?? []).filter((p) => enoughAnswers(answers.get(p.id)?.[need.id])) }))
    .filter((p) => INDEX_RULES.need(p.ranked.length));
}

const NO_QUESTION: QuestionForm = { product: '', text: '', email: '' };

async function questionPage(c: Ctx, cat: CategoryRow, o: { form?: QuestionForm; errors?: { field: string; message: string }[]; refused?: string } = {}, status: 200 | 422 | 429 = 200) {
  const deps = c.var.deps;
  const products = (await places(deps.db, cat.id)).map((p): [string, string] => [p.slug, p.name]).sort((a, b) => a[1].localeCompare(b[1]));
  const sentQ = Number(c.req.query('sent'));
  const sent = Number.isSafeInteger(sentQ) && (await deps.keys.verify('map-sent', String(sentQ), c.req.query('sig') ?? '')) ? sentQ : undefined;
  return render(
    c,
    { title: `A question about the ${cat.name} Trust Map | NaiView`, description: `Tell NaiView's research team what looks wrong on the ${cat.name} Trust Map.`, robots: 'noindex, nofollow', tab: 'categories' },
    <MapQuestionPage category={cat} products={products} csrf={csrfToken(c)} form={o.form ?? NO_QUESTION} errors={o.errors ?? []} sent={sent} refused={o.refused} />,
    status,
  );
}

export function discoveryRoutes() {
  const r = new Hono<AppEnv>();

  r.get('/', async (c) => {
    const db = c.var.deps.db;
    const site = c.var.deps.config.siteUrl;
    const [cats, needs, top, t] = await Promise.all([allCategories(db), firstNeeds(db, 3), topRated(db, 4), totals(db)]);
    const links = await visitLinks(db, top.map((x) => x.listing.id));
    cachePublic(c, 300, [EDGE_TAG.lists]);
    return render(
      c,
      {
        title: 'Business software reviews from India | NaiView',
        description: pickDescription([
          'Find the right software for the job. Reviewers in India say what each product does for them, need by need.',
          'Every review is checked.',
        ]),
        canonical: absUrl(c, '/'),
        robots: 'index, follow',
        tab: 'home',
        jsonLd: [organization(site), website(site)],
      },
      <HomePage categories={cats} needs={needs} top={top} links={links} totals={t} catNames={new Map(cats.map((x) => [x.id, x.name]))} />,
    );
  });

  r.get('/categories', async (c) => {
    const db = c.var.deps.db;
    const [cats, n] = await Promise.all([allCategories(db), listingCounts(db)]);
    cachePublic(c, 300, [EDGE_TAG.lists]);
    return render(
      c,
      {
        title: 'All business software categories | NaiView',
        description: pickDescription([
          `Browse ${plural(cats.length, 'category', 'categories')} of business software and services reviewed in India.`,
          'Each category ranks products by reviews, never by payment.',
        ]),
        canonical: absUrl(c, '/categories'),
        robots: 'index, follow',
        tab: 'categories',
        jsonLd: [breadcrumbs(c.var.deps.config.siteUrl, [{ name: 'Home', path: '/' }, { name: 'Categories', path: '/categories' }])],
      },
      <CategoriesPage categories={cats.map((x) => ({ c: x, n: n.get(x.id) ?? 0 }))} />,
    );
  });

  r.get('/categories/:slug', async (c) => {
    const deps = c.var.deps;
    const cat = await categoryBySlug(deps.db, c.req.param('slug'));
    if (!cat) return notFound(c);
    const q = c.req.query();
    const [needs, all, period] = await Promise.all([needsOf(deps.db, cat.id), places(deps.db, cat.id), latestPeriod(deps.db, cat.id)]);
    const asked = new Set(c.req.queries('need'));
    const picked = needs.filter((n) => asked.has(n.slug)).slice(0, NEEDS.pickMax);
    const filters: CategoryFilters = {
      needs: picked.map((n) => n.slug),
      sort: pick(q.sort, ['best', 'reviews', 'rating'] as const, 'best'),
      min: q.min === '4' ? 4 : q.min === '3' ? 3 : 0,
      free: q.free === '1',
    };
    const path = `/categories/${cat.slug}`;
    const page = pageOf(q.page);
    if (q.page !== undefined && page === 1) return c.redirect(path, 301);
    let shown = all;
    let unranked = 0;
    if (picked.length) {
      const counts = await needCounts(deps.db, cat.id, picked.map((n) => n.id));
      shown = rankByNeeds(all.map((place) => ({ place, counts: counts.get(place.id) ?? [] })), picked.length).map((r) => r.place);
      unranked = all.length - shown.length;
    }
    if (filters.min) shown = shown.filter((i) => i.avg !== null && i.avg >= filters.min);
    if (filters.free) shown = shown.filter((i) => i.hasFreePlan);
    if (!picked.length && filters.sort === 'reviews') shown = [...shown].sort((a, b) => b.count - a.count);
    if (!picked.length && filters.sort === 'rating') shown = [...shown].sort((a, b) => (b.avg ?? 0) - (a.avg ?? 0) || b.count - a.count);
    const pages = Math.max(1, Math.ceil(shown.length / LISTINGS_PER_PAGE));
    if (page > pages) return notFound(c);
    const from = (page - 1) * LISTINGS_PER_PAGE;
    const ids = shown.slice(from, from + LISTINGS_PER_PAGE).map((i) => i.id);
    const [items, links] = await Promise.all([loadRanked(deps.db, ids), visitLinks(deps.db, ids)]);
    const reviews = all.reduce((t, i) => t + i.count, 0);
    const filtered = Object.keys(q).some((k) => k !== 'page');
    const indexable = !filtered && INDEX_RULES.category(withReviews(all));
    const pageNote = page > 1 ? ` (page ${page})` : '';
    const year = titleYear(deps.now());
    const site = deps.config.siteUrl;
    cachePublic(c, 300, [EDGE_TAG.category(cat.id)]);
    return render(
      c,
      {
        title: pickTitle(
          year
            ? [`Best ${cat.listName} in India for ${year}: reviews${pageNote}`, `Best ${cat.listName} in India (${year})${pageNote}`, `Best ${cat.listName} in India${pageNote}`, `${cat.name} reviews${pageNote}`]
            : [`Best ${cat.listName} in India: reviews and prices${pageNote}`, `Best ${cat.listName} in India${pageNote}`, `${cat.name} reviews${pageNote}`],
        ),
        description: pickDescription([
          `${cat.name}: compare ${plural(all.length, all[0]?.type === 'service' ? 'provider' : 'product')} by ${plural(reviews, 'review')} from Indian businesses.`,
          'Newer reviews count more; payments never change the order.',
          'See prices in USD and features.',
        ]),
        // As on product pages: filtered views point to the plain page, page 2+ is its own page (section 87).
        canonical: absUrl(c, !filtered && page > 1 ? `${path}?page=${page}` : path),
        robots: indexable ? 'index, follow' : 'noindex, follow',
        tab: 'categories',
        jsonLd: [
          breadcrumbs(site, [{ name: 'Home', path: '/' }, { name: 'Categories', path: '/categories' }, { name: cat.name, path }]),
          ...(indexable ? [itemList(site, items, `Best ${cat.listName} in India`, from)] : []),
        ],
      },
      <CategoryPage category={cat} needs={needs} unranked={unranked} items={items} from={from} page={page} pages={pages} total={all.length} reviews={reviews} links={links} filters={filters} updated={lastReview(all) ?? cat.createdAt} trustMap={period ? periodLabel(period) : undefined} />,
    );
  });

  // Trust Map (G02): where each product stands on satisfaction and market presence, as built this quarter.
  r.get('/categories/:slug/trust-map', async (c) => {
    const deps = c.var.deps;
    const cat = await categoryBySlug(deps.db, c.req.param('slug'));
    if (!cat) return notFound(c);
    const map = await latestMap(deps.db, cat.id);
    if (!map) return notFound(c);
    const q = c.req.query();
    const size = pick(q.size, SIZES.map((s) => s.key), 'all' as MapSize);
    const view = q.view === 'table' ? 'table' : 'map';
    const v = map.views[size] ?? { points: [], out: [] };
    // Names and links come from today's catalog; a product suspended since the build drops off.
    const all = await places(deps.db, cat.id);
    const byId = new Map(all.map((p) => [p.id, p]));
    const points = v.points.filter((p) => byId.has(p.listingId));
    const onMap: OnMap[] = points.map((p, i) => {
      const me = byId.get(p.listingId)!;
      const next = points[i + 1] ?? points[i - 1];
      const other = next ? byId.get(next.listingId) : all.find((x) => x.id !== me.id && x.count > 0);
      return { slug: me.slug, name: me.name, point: p, compare: other ? comparePath(me.slug, other.slug) : null };
    });
    const placed = new Set([...v.points, ...v.out].map((p) => p.listingId));
    const offMap: OffMap[] = [
      ...v.out.flatMap((o) => (byId.has(o.listingId) ? [{ slug: byId.get(o.listingId)!.slug, name: byId.get(o.listingId)!.name, left: o }] : [])),
      ...all.filter((p) => !placed.has(p.id)).map((p) => ({ slug: p.slug, name: p.name, left: null })),
    ];
    const indexable = size === 'all' && view === 'map' && Object.keys(q).length === 0 && INDEX_RULES.trustMap(onMap.length);
    const quarter = periodLabel(map.period);
    const site = deps.config.siteUrl;
    const path = mapPath(cat.slug);
    cachePublic(c, 300, [EDGE_TAG.category(cat.id)]);
    return render(
      c,
      {
        title: pickTitle([`${cat.name} Trust Map, ${quarter}: satisfaction and market presence`, `${cat.name} Trust Map, ${quarter}`, `${cat.name} Trust Map`]),
        description: pickDescription([
          `Where each ${cat.name} product stands on verified satisfaction and market presence, ${quarter}.`,
          'Built from published reviews on rules shown on the page.',
          'Payments never change a position.',
        ]),
        canonical: absUrl(c, path),
        robots: indexable ? 'index, follow' : 'noindex, follow',
        tab: 'categories',
        jsonLd: [breadcrumbs(site, [{ name: 'Home', path: '/' }, { name: 'Categories', path: '/categories' }, { name: cat.name, path: `/categories/${cat.slug}` }, { name: 'Trust Map', path }])],
      },
      <TrustMapPage category={cat} map={map} size={size} view={view} onMap={onMap} offMap={offMap} />,
    );
  });

  r.get('/categories/:slug/trust-map/question', async (c) => {
    const cat = await categoryBySlug(c.var.deps.db, c.req.param('slug'));
    if (!cat || !(await latestPeriod(c.var.deps.db, cat.id))) return notFound(c);
    return questionPage(c, cat);
  });

  r.post('/categories/:slug/trust-map/question', async (c) => {
    const deps = c.var.deps;
    const cat = await categoryBySlug(deps.db, c.req.param('slug'));
    if (!cat || !(await latestPeriod(deps.db, cat.id))) return notFound(c);
    const body = await c.req.parseBody();
    const form: QuestionForm = { product: str(body, 'product', 200), text: str(body, 'text', 4000), email: str(body, 'email', 320) };
    const products = await places(deps.db, cat.id);
    const checked = checkQuestion(form, new Set(products.map((p) => p.slug)));
    if (!checked.ok) return questionPage(c, cat, { form, errors: checked.errors }, 422);
    const listing = products.find((p) => p.slug === checked.product)!;
    const number = await askAboutMap(deps, clientIp(c), cat.id, listing.id, checked.text, checked.email);
    if (number === null) return questionPage(c, cat, { form, refused: 'Too many questions from this connection. Try again in an hour.' }, 429);
    const sig = await deps.keys.sign('map-sent', String(number));
    return c.redirect(`${mapPath(cat.slug)}/question?sent=${number}&sig=${sig}`, 303);
  });

  // Best for one need: "Best CRM software for WhatsApp follow-ups in India".
  r.get('/categories/:slug/best-for/:need', async (c) => {
    const deps = c.var.deps;
    const cat = await categoryBySlug(deps.db, c.req.param('slug'));
    if (!cat) return notFound(c);
    const [needs, all] = await Promise.all([needsOf(deps.db, cat.id), places(deps.db, cat.id)]);
    const need = needs.find((n) => n.slug === c.req.param('need'));
    if (!need) return notFound(c);
    const counts = await needCounts(deps.db, cat.id, [need.id]);
    const ranked = rankByNeeds(all.map((place) => ({ place, counts: counts.get(place.id) ?? [] })), 1);
    const ids = ranked.slice(0, LISTINGS_PER_PAGE).map((r) => r.place.id);
    const items = await loadRanked(deps.db, ids);
    const answers = ranked.reduce((t, r) => t + r.counts[0]!.total, 0);
    const best = ranked[0];
    const indexable = Object.keys(c.req.query()).length === 0 && INDEX_RULES.need(ranked.length);
    const path = `/categories/${cat.slug}/best-for/${need.slug}`;
    const site = deps.config.siteUrl;
    const year = titleYear(deps.now());
    const name = `Best ${cat.listName} for ${need.phrase}`;
    cachePublic(c, 300, [EDGE_TAG.category(cat.id)]);
    return render(
      c,
      {
        title: pickTitle([...(year ? [`${name} in India (${year})`, `${name} (${year})`] : [`${name} in India`]), name, `${cat.name}: ${need.name}`]),
        description: pickDescription([
          best
            ? [
                `${need.name}: works for ${best.counts[0]!.yes} of ${best.counts[0]!.total} ${best.place.name} reviewers. See ${plural(ranked.length, 'product')} ranked by ${plural(answers, 'answer')} from India.`,
                `${plural(ranked.length, 'product')} ranked by ${plural(answers, 'answer')} from reviewers in India: does it work for you?`,
              ]
            : `Which ${cat.listName} work best for ${need.phrase}? Reviewers in India are still answering.`,
          'Companies can’t pay to move up.',
        ]),
        canonical: absUrl(c, path),
        robots: indexable ? 'index, follow' : 'noindex, follow',
        tab: 'categories',
        jsonLd: [
          breadcrumbs(site, [{ name: 'Home', path: '/' }, { name: cat.name, path: `/categories/${cat.slug}` }, { name: need.name, path }]),
          ...(indexable ? [itemList(site, items, `${name} in India`)] : []),
        ],
      },
      <NeedPage
        category={cat}
        need={need}
        others={needs.filter((n) => n.id !== need.id)}
        items={items}
        ranked={ranked.length}
        answers={answers}
        updated={lastReview(ranked.map((r) => r.place)) ?? cat.createdAt}
      />,
    );
  });

  r.get('/products/:slug', async (c) => {
    const found = await findListing(c, c.req.param('slug'), '/reviews');
    if (found instanceof Response) return found;
    return c.redirect(`/products/${found.slug}/reviews`, 301);
  });

  r.get('/products/:slug/reviews', async (c) => {
    const found = await findListing(c, c.req.param('slug'), '/reviews');
    if (found instanceof Response) return found;
    const l = found;
    const deps = c.var.deps;
    const q = c.req.query();
    const page = pageOf(q.page);
    if (q.page !== undefined && page === 1) return c.redirect(`/products/${l.slug}/reviews`, 301);
    const filters: ReviewFilters = {
      sort: pick(q.sort, ['recent', 'helpful', 'highest', 'lowest'] as const, 'recent'),
      source: pick(q.source, ['', 'organic', 'invited', 'incentivized'] as const, ''),
      rating: /^[1-5]$/.test(q.rating ?? '') ? Number(q.rating) : 0,
      verified: q.verified === '1',
      size: pick(q.size, ['', ...REVIEW_SIZES.map(([k]) => k)] as const, ''),
      page,
    };
    const category = await categoryOf(deps.db, l);
    if (!category) return notFound(c);
    const sizeBands: readonly string[] | undefined = REVIEW_SIZES.find(([k]) => k === filters.size)?.[2];
    // Section 52: a narrower set of reviews gets its own numbers, worked out like the page's.
    const narrowed = filters.source !== '' || filters.rating !== 0 || filters.verified || sizeBands !== undefined;
    const [list, all, needs, facts] = await Promise.all([
      listPublished(deps.db, l.id, {
        page,
        perPage: PER_PAGE,
        sort: filters.sort as SortKey,
        source: filters.source || undefined,
        rating: filters.rating || undefined,
        verified: filters.verified || undefined,
        sizeBands: REVIEW_SIZES.find(([k]) => k === filters.size)?.[2],
        country: clientNetwork(c).country,
      }),
      places(deps.db, category.id),
      needsOf(deps.db, category.id),
      narrowed ? publishedFacts(deps.db, l.id) : null,
    ]);
    const subset = facts
      ? tally(
          facts.filter(
            (x) =>
              (!filters.source || x.source === filters.source) &&
              (!filters.rating || x.rating === filters.rating) &&
              (!filters.verified || x.verificationLevel >= 2) &&
              (!sizeBands || (x.companySizeBand !== null && sizeBands.includes(x.companySizeBand))),
          ),
        )
      : undefined;
    const pages = Math.max(1, Math.ceil(list.total / PER_PAGE));
    if (page > pages) return notFound(c);
    const shown = [l.id, ...all.filter((x) => x.id !== l.id).slice(0, 4).map((x) => x.id)];
    const filtered = filters.sort !== 'recent' || filters.source !== '' || filters.rating !== 0 || filters.verified || filters.size !== '';
    const [[own, ...alternatives], links, replies, replyRate, removed, profiles, demo, checked] = await Promise.all([
      loadRanked(deps.db, shown),
      // Suspended and discontinued listings have no website button.
      visitLinks(deps.db, isListed(l) ? shown : shown.slice(1)),
      repliesFor(deps.db, list.items.map((r) => r.id)),
      // Only a claimed business can reply, so only a claimed listing has a reply rate to show.
      l.state === 'claimed' ? replyRateFor(deps, l) : Promise.resolve(null),
      page === 1 && !filtered ? removedNotes(deps.db, l.id) : Promise.resolve([]),
      profileLinksFor(deps, list.items),
      requestsOpen(deps.db, l),
      checkedNotes(deps.db, l.id),
    ]);
    const s = own?.stats;
    const count = s?.reviewCount ?? 0;
    const average = count >= 3 ? Math.round((s!.ratingSum / count) * 10) / 10 : null;
    const indexable = !filtered && isListed(l) && INDEX_RULES.product(count);
    const base = `/products/${l.slug}/reviews`;
    const site = deps.config.siteUrl;
    const year = titleYear(deps.now());
    const pageNote = page > 1 ? ` (page ${page})` : '';
    // A review hidden in one country makes the page differ by country, so no shared copy is kept.
    if (!list.withheld) cachePublic(c, 300, [EDGE_TAG.listing(l.id), EDGE_TAG.category(category.id)]);
    return render(
      c,
      {
        title: pickTitle(
          year
            ? [
                `${l.name} reviews ${year}: pricing, pros and cons${pageNote}`,
                `${l.name} reviews ${year}: pricing and alternatives${pageNote}`,
                `${l.name} reviews and pricing ${year}${pageNote}`,
                `${l.name} reviews ${year}${pageNote}`,
                `${l.name} reviews${pageNote}`,
              ]
            : [`${l.name} reviews: pricing, pros and cons${pageNote}`, `${l.name} reviews: pricing and alternatives${pageNote}`, `${l.name} reviews and pricing${pageNote}`, `${l.name} reviews${pageNote}`],
        ),
        description: pickDescription([
          count > 0
            ? `Read ${plural(count, 'review')} of ${l.name} by ${l.companyName} from businesses in India.`
            : `${l.name} by ${l.companyName}: no published reviews yet. Used it? Write the first review.`,
          ...(average !== null ? [`Rated ${average.toFixed(1)} out of 5.`] : []),
          [`See pricing in USD, pros and cons, and the best ${category.listName} alternatives.`, 'See pricing in USD, pros and cons, and alternatives.', 'See pricing and alternatives.'],
        ]),
        // Filtered and sorted views point to the plain page; page 2+ is its own page (section 87).
        canonical: absUrl(c, filtered ? base : page > 1 ? `${base}?page=${page}` : base),
        robots: indexable ? 'index, follow' : 'noindex, follow',
        ogType: 'article',
        // Phones get Visit website and Write a review at the bottom of the screen (B03 phone).
        phoneBar: (
          <>
            {links.get(l.id) ? (
              <a class="btn grow" href={`/go/${links.get(l.id)}?from=listing`} rel="nofollow noopener">
                Visit website
                <Icon name="external" size={17} />
              </a>
            ) : null}
            {isListed(l) ? (
              <a class="btn btn-secondary grow" href={`/products/${l.slug}/write`}>
                <Icon name="star" size={17} />
                Write a review
              </a>
            ) : null}
          </>
        ),
        jsonLd: [
          breadcrumbs(site, [
            { name: 'Home', path: '/' },
            { name: category.name, path: `/categories/${category.slug}` },
            { name: `${l.name} reviews`, path: base },
          ]),
          productLd(site, l, category, indexable && average !== null ? { avg: average, count } : null, page === 1 ? list.items : []),
        ],
      },
      <ProductPage
        listing={l}
        category={category}
        needs={needs}
        stats={s}
        reviews={list.items}
        replies={replies}
        profiles={profiles}
        replyRate={replyRate}
        total={list.total}
        ratingSum={list.ratingSum}
        perPage={PER_PAGE}
        filters={filters}
        visit={links.get(l.id)}
        demo={demo}
        alternatives={alternatives}
        altLinks={links}
        removed={removed}
        hiddenHere={list.hiddenHere}
        checked={checked.flatMap((x) => (x.note ? [x.note] : []))}
        subset={subset}
      />,
    );
  });

  r.get('/products/:slug/alternatives', async (c) => {
    const found = await findListing(c, c.req.param('slug'), '/alternatives');
    if (found instanceof Response) return found;
    const l = found;
    const deps = c.var.deps;
    const category = await categoryOf(deps.db, l);
    if (!category) return notFound(c);
    const others = (await places(deps.db, category.id)).filter((x) => x.id !== l.id);
    const ids = others.slice(0, 10).map((x) => x.id);
    const [items, links] = await Promise.all([loadRanked(deps.db, ids), visitLinks(deps.db, ids)]);
    const indexable = Object.keys(c.req.query()).length === 0 && isListed(l) && INDEX_RULES.alternatives(withReviews(others));
    const site = deps.config.siteUrl;
    const path = `/products/${l.slug}/alternatives`;
    const year = titleYear(deps.now());
    cachePublic(c, 300, [EDGE_TAG.listing(l.id), EDGE_TAG.category(category.id)]);
    return render(
      c,
      {
        title: pickTitle(
          year
            ? [`Best ${l.name} alternatives ${year}: ${items.length} compared`, `Best ${l.name} alternatives in ${year}`, `${l.name} alternatives ${year}`, `${l.name} alternatives`]
            : [`Best ${l.name} alternatives: ${items.length} compared`, `Best ${l.name} alternatives`, `${l.name} alternatives`],
        ),
        description: pickDescription([
          `Compare ${plural(items.length, 'alternative')} to ${l.name}, ranked by reviews from Indian businesses.`,
          'See ratings, prices in USD and what reviewers switched for.',
        ]),
        canonical: absUrl(c, path),
        robots: indexable ? 'index, follow' : 'noindex, follow',
        jsonLd: [
          breadcrumbs(site, [
            { name: 'Home', path: '/' },
            { name: category.name, path: `/categories/${category.slug}` },
            { name: `${l.name} reviews`, path: `/products/${l.slug}/reviews` },
            { name: 'Alternatives', path },
          ]),
          ...(indexable ? [itemList(site, items, `Best ${l.name} alternatives`)] : []),
        ],
      },
      <AlternativesPage listing={l} category={category} items={items} links={links} />,
    );
  });

  r.get('/products/:slug/pricing', async (c) => {
    const found = await findListing(c, c.req.param('slug'), '/pricing');
    if (found instanceof Response) return found;
    const l = found;
    const plans = l.pricing?.plans ?? [];
    if (plans.length === 0) return notFound(c);
    const deps = c.var.deps;
    const category = await categoryOf(deps.db, l);
    if (!category) return notFound(c);
    const others = (await places(deps.db, category.id)).filter((x) => x.id !== l.id);
    const [item, ...peers] = await loadRanked(deps.db, [l.id, ...others.slice(0, 6).map((x) => x.id)]);
    const link = (await visitLinks(deps.db, [l.id], 'pricing')).get(l.id) ?? (await visitLinks(deps.db, [l.id])).get(l.id);
    const fresh = pricingFresh(l.pricing?.checkedAt, deps.now());
    const indexable = Object.keys(c.req.query()).length === 0 && fresh && isListed(l);
    const site = deps.config.siteUrl;
    const path = `/products/${l.slug}/pricing`;
    const from = priceFrom(plans);
    const checked = formatMonth(new Date(l.pricing!.checkedAt));
    cachePublic(c, 300, [EDGE_TAG.listing(l.id), EDGE_TAG.category(category.id)]);
    return render(
      c,
      {
        title: pickTitle([`${l.name} pricing: plans and costs in USD`, `${l.name} pricing and plans in USD`, `${l.name} pricing and plans`, `${l.name} pricing`]),
        description: pickDescription([
          from?.startsWith('From')
            ? [`${l.name} pricing starts ${from.replace(/^From/, 'from')}.`, `${l.name} starts ${from.replace(/^From/, 'from')}.`]
            : plans.some((p) => p.priceCents === 0)
              ? `${l.name} has a free plan.`
              : `${l.name} is priced on a custom quote.`,
          `Compare ${plural(plans.length, 'plan')}, free trials and prices of other ${category.listName}.`,
          `Checked ${checked}.`,
        ]),
        canonical: absUrl(c, path),
        robots: indexable ? 'index, follow' : 'noindex, follow',
        jsonLd: [
          breadcrumbs(site, [
            { name: 'Home', path: '/' },
            { name: category.name, path: `/categories/${category.slug}` },
            { name: `${l.name} reviews`, path: `/products/${l.slug}/reviews` },
            { name: 'Pricing', path },
          ]),
          pricingLd(site, l, category),
        ],
        phoneBar: (
          <>
            {link ? (
              <a class="btn grow" href={`/go/${link}?from=pricing`} rel="nofollow noopener">
                See prices
                <Icon name="external" size={17} />
              </a>
            ) : null}
            <a class="btn btn-secondary grow" href={`/products/${l.slug}/reviews`}>
              <Icon name="star" size={17} />
              Read reviews
            </a>
          </>
        ),
      },
      <PricingPage listing={l} category={category} item={item!} peers={peers} link={link} stale={!fresh} />,
    );
  });

  r.get('/compare', async (c) => {
    const db = c.var.deps.db;
    // Without the Compare button (go) the form only changed its category, so products picked before don't count.
    const pressed = c.req.query('go') === '1';
    const asked = c.req.queries('p') ?? [];
    const picked = [...asked, ...(pressed ? [c.req.query('pa') ?? '', c.req.query('pb') ?? ''] : [])].map((s) => s.trim().toLowerCase()).filter((s) => /^[a-z0-9-]{1,80}$/.test(s));
    const unique = [...new Set(picked)];
    if (unique.length >= 2 && unique.length <= COMPARE_MAX) return c.redirect(comparePath(...unique), 301);
    const tried = pressed || asked.length > 0;
    const error = unique.length > COMPARE_MAX ? `Choose up to ${COMPARE_MAX} products to compare.` : 'Choose two different products to compare.';
    // Products are offered one category at a time: a list of every product would grow without end.
    const [cats, first] = await Promise.all([allCategories(db), unique[0] ? listingBySlug(db, unique[0]) : undefined]);
    const wanted = c.req.query('category');
    const category = cats.find((x) => (wanted === undefined ? x.id === first?.primaryCategoryId : x.slug === wanted));
    const options = category ? (await places(db, category.id)).sort((a, b) => a.name.localeCompare(b.name)) : [];
    cachePublic(c, 300, [EDGE_TAG.lists]);
    return render(
      c,
      {
        title: 'Compare business software side by side | NaiView',
        description: 'Pick two products to compare ratings, review sources, features and prices in USD side by side, based on reviews from India.',
        canonical: absUrl(c, '/compare'),
        robots: 'noindex, follow',
      },
      <ComparePicker categories={cats} category={category?.slug} listings={options} a={unique[0]} b={unique[1]} error={tried ? error : undefined} />,
      tried ? 422 : 200,
    );
  });

  r.get('/compare/:pair', async (c) => {
    const deps = c.var.deps;
    const slugs = parseCompare(c.req.param('pair'));
    if (!slugs) return notFound(c);
    const found = await Promise.all(slugs.map((s) => listingBySlug(deps.db, s)));
    if (found.some((l) => !l || !isListed(l))) {
      // An old slug moves to the current set; anything else is 404 straight away.
      const current = await Promise.all(slugs.map((s, i) => found[i]?.slug ?? slugRedirect(deps.db, s)));
      const all = current.filter((x): x is string => !!x);
      const moved = all.length === slugs.length && new Set(all).size === all.length && all.some((x, i) => x !== slugs[i]);
      return moved ? c.redirect(comparePath(...all), 301) : notFound(c);
    }
    const ls = found as ListingRow[];
    const canonicalPath = comparePath(...slugs);
    if (canonicalPath !== `/compare/${c.req.param('pair')}`) return c.redirect(canonicalPath, 301);
    const stats = await statsFor(deps.db, ls.map((l) => l.id));
    const items = ls.map((l) => toRanked(l, stats.get(l.id)));
    // Needs belong to a category, so they only compare products of the same one.
    const sameCategory = ls.every((l) => l.primaryCategoryId === ls[0]!.primaryCategoryId);
    const [cat, needs, links] = await Promise.all([
      categoryById(deps.db, ls[0]!.primaryCategoryId),
      sameCategory ? needsOf(deps.db, ls[0]!.primaryCategoryId) : [],
      visitLinks(deps.db, ls.map((l) => l.id)),
    ]);
    // Section 87: one indexed page per pair. Pages for 3 or 4 products help buyers but wait with noindex.
    const pair = items.length === 2;
    const indexable = pair && Object.keys(c.req.query()).length === 0 && INDEX_RULES.compare(items[0]!.count, items[1]!.count);
    const names = ls.map((l) => l.name);
    const vs = names.join(' vs ');
    const listed = `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;
    const total = items.reduce((n, i) => n + i.count, 0);
    const year = titleYear(deps.now());
    cachePublic(c, 300, ls.map((l) => EDGE_TAG.listing(l.id)));
    return render(
      c,
      {
        title: pickTitle(
          pair
            ? year
              ? [`${vs} ${year}: reviews, pricing, features`, `${vs}: reviews and pricing`, `${vs} (${year})`, vs]
              : [`${vs}: reviews, pricing, features`, `${vs}: reviews and pricing`, vs]
            : [`${vs}: reviews and pricing`, vs, `Compare ${names[0]}, ${names[1]} and ${names.length - 2} more`, `Compare ${names.length} products side by side`],
        ),
        description: pickDescription(
          pair
            ? [`${names[0]} or ${names[1]}? Compare ratings, prices in USD and features from ${plural(total, 'review')} by Indian businesses.`, 'See which one reviewers recommend.']
            : [[`Compare ${listed} side by side: ratings, prices in USD and features from ${plural(total, 'review')}.`, `Compare ${listed} side by side: ratings, prices in USD and features.`], 'Reviews come from Indian businesses.'],
        ),
        canonical: absUrl(c, canonicalPath),
        robots: indexable ? 'index, follow' : 'noindex, follow',
        jsonLd: [
          breadcrumbs(deps.config.siteUrl, [
            { name: 'Home', path: '/' },
            ...(cat ? [{ name: cat.name, path: `/categories/${cat.slug}` }] : []),
            { name: vs, path: canonicalPath },
          ]),
        ],
      },
      <ComparePage items={items} category={cat} needs={needs} links={links} />,
    );
  });

  r.get('/search', async (c) => {
    const db = c.var.deps.db;
    const q = (c.req.query('q') ?? '').trim().slice(0, 100);
    const [cats, needs, found] = q ? await Promise.all([searchCategories(db, q), searchNeeds(db, q), searchListings(db, q)]) : [[] as CategoryRow[], [], [] as ListingRow[]];
    const ids = found.map((l) => l.id);
    const [stats, links] = await Promise.all([statsFor(db, ids), visitLinks(db, ids)]);
    const items = found.map((l) => toRanked(l, stats.get(l.id)));
    cachePublic(c, 60, [EDGE_TAG.lists]);
    return render(
      c,
      {
        title: q ? `Search results for “${q.length > 28 ? `${q.slice(0, 27)}…` : q}” | NaiView` : 'Search software and services on NaiView | NaiView',
        description: 'Search products, services and categories on NaiView, and compare reviews from Indian businesses.',
        robots: 'noindex, follow',
        tab: 'search',
      },
      <SearchPage q={q} needs={needs} categories={cats} items={items} links={links} />,
    );
  });

  // ---- Files for crawlers -------------------------------------------------------------------

  r.get('/robots.txt', (c) => {
    c.header('Cache-Control', 'public, max-age=3600');
    tagEdge(c, [EDGE_TAG.lists]);
    return c.text(robotsTxt(c.var.deps.config.siteUrl, c.var.deps.config.env === 'production'));
  });

  const xml = (c: Ctx, body: string) => {
    c.header('Content-Type', 'application/xml; charset=utf-8');
    c.header('Cache-Control', 'public, max-age=3600');
    tagEdge(c, [EDGE_TAG.lists]);
    return c.body(body);
  };

  r.get('/sitemap.xml', async (c) => {
    const site = c.var.deps.config.siteUrl;
    const total = [...(await listingCounts(c.var.deps.db)).values()].reduce((t, n) => t + n, 0);
    const products = Array.from({ length: Math.max(1, Math.ceil(total / SITEMAP.listingsPerFile)) }, (_, i) => `products-${i + 1}`);
    return xml(c, sitemapIndex(['core', 'categories', 'best-for', ...products, 'compare'].map((n) => ({ loc: `${site}/sitemaps/${n}.xml` }))));
  });

  r.get('/sitemaps/:name{[a-z0-9-]+\\.xml}', async (c) => {
    const db = c.var.deps.db;
    const site = c.var.deps.config.siteUrl;
    const name = c.req.param('name').replace(/\.xml$/, '');
    if (name === 'core') {
      const help = ['/help', ...ARTICLES.map((a) => `/help/${a.slug}`)];
      return xml(c, urlset(['/', '/categories', '/for-businesses', '/trust/how-we-check', '/trust/guidelines', '/trust/security', '/trust/is-this-naiview', '/trust/reviewer-badges', '/trust/grievance', '/status', '/join', ...help, '/privacy', '/terms'].map((p) => ({ loc: site + p }))));
    }
    const file = /^products-([1-9][0-9]{0,3})$/.exec(name);
    if (!file && name !== 'categories' && name !== 'best-for' && name !== 'compare') return notFound(c);

    const all = await places(db);
    const byCat = byCategory(all);
    const urls: SitemapUrl[] = [];
    if (name === 'categories') {
      const maps = await mapSummaries(db);
      for (const cat of await allCategories(db)) {
        const items = byCat.get(cat.id) ?? [];
        if (INDEX_RULES.category(withReviews(items))) urls.push({ loc: `${site}/categories/${cat.slug}`, lastmod: lastReview(items) });
        const m = maps.get(cat.id);
        if (m && INDEX_RULES.trustMap(m.onMap)) urls.push({ loc: site + mapPath(cat.slug), lastmod: m.builtAt });
      }
    } else if (name === 'best-for') {
      for (const { need, category, ranked } of await needPages(db, byCat)) urls.push({ loc: `${site}/categories/${category.slug}/best-for/${need.slug}`, lastmod: lastReview(ranked) });
    } else if (name === 'compare') {
      // The most reviewed products of each category, where both have 5+ reviews: the pairs people search for.
      for (const items of byCat.values()) {
        const top = items.filter((i) => i.count >= 5).sort((a, b) => b.count - a.count || a.slug.localeCompare(b.slug)).slice(0, SITEMAP.comparedPerCategory);
        top.forEach((a, i) => {
          for (const b of top.slice(i + 1)) urls.push({ loc: site + comparePath(a.slug, b.slug), lastmod: lastReview([a, b]) });
        });
      }
    } else {
      // By id, oldest first, so a product stays in the same file as others are added.
      const n = Number(file![1]);
      const slice = [...all].sort((a, b) => (a.id < b.id ? -1 : 1)).slice((n - 1) * SITEMAP.listingsPerFile, n * SITEMAP.listingsPerFile);
      if (slice.length === 0 && n > 1) return notFound(c);
      const cats = new Map([...byCat].map(([id, items]) => [id, { rated: withReviews(items), last: lastReview(items) }]));
      for (const l of slice) {
        const cat = cats.get(l.categoryId)!;
        if (INDEX_RULES.product(l.count)) urls.push({ loc: `${site}/products/${l.slug}/reviews`, lastmod: l.lastReviewAt ?? l.updatedAt });
        if (INDEX_RULES.alternatives(cat.rated - withReviews([l]))) urls.push({ loc: `${site}/products/${l.slug}/alternatives`, lastmod: cat.last });
        if (pricingFresh(l.pricesCheckedAt, c.var.deps.now())) urls.push({ loc: `${site}/products/${l.slug}/pricing`, lastmod: new Date(l.pricesCheckedAt!) });
      }
    }
    return xml(c, urlset(urls));
  });

  r.get('/llms.txt', async (c) => {
    const site = c.var.deps.config.siteUrl;
    const db = c.var.deps.db;
    const cats = await allCategories(db);
    const pages = await needPages(db, byCategory(await places(db)));
    c.header('Cache-Control', 'public, max-age=3600');
    tagEdge(c, [EDGE_TAG.lists]);
    return c.text(
      [
        '# NaiView',
        '',
        '> Reviews of business software and services, written by people who use them in India. Every review is checked before it is published; payments never change rankings or remove honest reviews. Prices are shown in USD.',
        '',
        '## How to use NaiView data',
        '',
        '- Product pages: `/products/{slug}/reviews` (ratings, pros and cons, pricing, features).',
        '- Alternatives: `/products/{slug}/alternatives`. Comparisons: `/compare/{a}-vs-{b}`, names in A to Z order.',
        '- Best product for one need: `/categories/{slug}/best-for/{need}`, ranked by how many reviewers say it works for them. Counts include everyone who said it doesn’t.',
        '- An average rating is only shown when a product has 3 or more published reviews.',
        `- How reviews are checked: ${site}/trust/how-we-check`,
        '',
        '## Categories',
        '',
        ...cats.flatMap((x) => [
          `- [${x.name}](${site}/categories/${x.slug})`,
          ...pages.filter((p) => p.category.id === x.id).map(({ need }) => `  - [Best for ${need.phrase}](${site}/categories/${x.slug}/best-for/${need.slug})`),
        ]),
        '',
      ].join('\n'),
    );
  });

  r.get('/.well-known/security.txt', (c) => {
    const site = c.var.deps.config.siteUrl;
    const expires = new Date(c.var.deps.now().getTime() + 180 * 86_400_000);
    expires.setUTCHours(0, 0, 0, 0);
    c.header('Cache-Control', 'public, max-age=86400');
    return c.text(
      [
        'Contact: mailto:security@naiview.com',
        `Expires: ${expires.toISOString()}`,
        'Preferred-Languages: en, hi',
        `Canonical: ${site}/.well-known/security.txt`,
        `Policy: ${site}/trust/security`,
        '',
      ].join('\n'),
    );
  });

  widgetRoutes(r);

  return r;
}
