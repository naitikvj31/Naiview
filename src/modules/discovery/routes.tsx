/** Buyer pages and crawler files. Every public page sets its title, description, canonical and robots here. */
import { type Context, Hono } from 'hono';
import { str } from '../../platform/forms';
import { type AppEnv, type Ctx, cachePublic, clientIp, clientNetwork, EDGE_TAG, tagEdge } from '../../platform/http/context';
import { csrfToken } from '../../platform/http/middleware';
import { currentLang, hindiPath, to } from '../../platform/lang';
import { formatMonth, formatUsd } from '../../platform/text';
import { t, tn } from '../../platform/words';
import { notFound } from '../../views/errors';
import { absUrl, render } from '../../views/render';
import { Icon } from '../../views/ui';
import {
  checkedNotes,
  allCategories, type CategoryRow, categoryById, categoryBySlug, catList, catName, firstNeeds, type ListingRow, isListed, isPublicListing, listingById, listingBySlug, listingCounts,
  needName, needPhrase, needsOf, searchCategories, searchListings, searchNeeds, slugRedirect,
} from '../catalog';
import { requestsOpen, visitLinks } from '../commerce';
import { liveQuestionCount } from '../community';
import { listPublished, profileLinksFor, publishedFacts, removedNotes, repliesFor, replyRateFor, type SortKey } from '../reviews';
import { COMPARE_MAX, comparePath, INDEX_RULES, NEEDS, parseCompare, pickDescription, pickTitle, rankByNeeds, tally, titleYear } from './domain';
import { breadcrumbs, itemList, organization, pricingLd, productLd, robotsTxt, sitemapIndex, urlset, webPage, website } from './seo';
import { categoryOf, loadRanked, needCounts, places, statsFor, topRated, toRanked, totals } from './service';
import { askAboutMap, checkQuestion, latestMap, latestPeriod, type MapSize, periodLabel, type QuestionForm, SIZES } from './trust-map';
import { mapPath, MapQuestionPage, type OffMap, type OnMap, TrustMapPage } from './trust-map-views';
import { byCategory, lastReview, needPages, pricingFresh, sitemapNames, sitemapUrls, withReviews } from './crawl';
import { awardRoutes } from './awards-routes';
import { widgetRoutes } from './widget';
import { AlternativesPage, CategoriesPage, type CategoryFilters, CategoryPage, ComparePage, ComparePicker, HomePage, NeedPage, paidFrom, PricingPage, ProductPage, type ReviewFilters, REVIEW_SIZES, SearchPage } from './views';

const PER_PAGE = 10;
const LISTINGS_PER_PAGE = 20;

/** A query value from a fixed list; anything else (including a missing value) is the fallback. */
function pick<T extends string>(v: string | undefined, allowed: readonly T[], fallback: T): T {
  return v !== undefined && (allowed as readonly string[]).includes(v) ? (v as T) : fallback;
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
    return moved ? c.redirect(to(`/products/${moved}${suffix}`), 301) : notFound(c);
  }
  if (l.state === 'merged' && l.mergedInto) {
    const target = await listingById(db, l.mergedInto);
    return target && isPublicListing(target) ? c.redirect(to(`/products/${target.slug}${suffix}`), 301) : notFound(c);
  }
  if (!isPublicListing(l)) return notFound(c);
  return l;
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
  /** A page in both languages: the same handler answers at /hi/…, where createSite has set the language (or answered 404). */
  const both = <P extends string>(path: P, page: (c: Context<AppEnv, P>) => Promise<Response>) => {
    r.get(path, page);
    r.get(hindiPath(path), page as (c: Context<AppEnv>) => Promise<Response>);
  };

  both('/', async (c) => {
    const db = c.var.deps.db;
    const site = c.var.deps.config.siteUrl;
    const [cats, needs, top, sums] = await Promise.all([allCategories(db), firstNeeds(db, 3), topRated(db, 4), totals(db)]);
    const links = await visitLinks(db, top.map((x) => x.listing.id));
    cachePublic(c, 300, [EDGE_TAG.lists]);
    return render(
      c,
      {
        title: `${t('Business software reviews from India')} | NaiView`,
        description: pickDescription([
          t('Find the right software for the job. Reviewers in India say what each product does for them, need by need.'),
          t('Every review is checked.'),
        ]),
        canonical: absUrl(c, '/'),
        robots: 'index, follow',
        tab: 'home',
        jsonLd: [organization(site), website(site, c.var.deps.config.hindi), ...webPage(site, '/', t('Business software reviews from India'))],
      },
      <HomePage categories={cats} needs={needs} top={top} links={links} totals={sums} catNames={new Map(cats.map((x) => [x.id, catName(x)]))} />,
    );
  });

  both('/categories', async (c) => {
    const db = c.var.deps.db;
    const [cats, n] = await Promise.all([allCategories(db), listingCounts(db)]);
    cachePublic(c, 300, [EDGE_TAG.lists]);
    return render(
      c,
      {
        title: `${t('All business software categories')} | NaiView`,
        description: pickDescription([
          tn(cats.length, 'Browse {n} category of business software and services reviewed in India.', 'Browse {n} categories of business software and services reviewed in India.'),
          t('Each category ranks products by reviews, never by payment.'),
        ]),
        canonical: absUrl(c, '/categories'),
        robots: 'index, follow',
        tab: 'categories',
        jsonLd: [
          breadcrumbs(c.var.deps.config.siteUrl, [{ name: t('Home'), path: '/' }, { name: t('Categories'), path: '/categories' }]),
          ...webPage(c.var.deps.config.siteUrl, '/categories', t('All business software categories')),
        ],
      },
      <CategoriesPage categories={cats.map((x) => ({ c: x, n: n.get(x.id) ?? 0 }))} />,
    );
  });

  both('/categories/:slug', async (c) => {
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
    if (q.page !== undefined && page === 1) return c.redirect(to(path), 301);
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
    const pageNote = page > 1 ? ` ${t('(page {n})', { n: page })}` : '';
    const year = titleYear(deps.now());
    const site = deps.config.siteUrl;
    const list = catList(cat);
    cachePublic(c, 300, [EDGE_TAG.category(cat.id)]);
    return render(
      c,
      {
        title: pickTitle(
          [
            ...(year ? [t('Best {list} in India for {year}: reviews', { list, year }), t('Best {list} in India ({year})', { list, year })] : [t('Best {list} in India: reviews and prices', { list })]),
            t('Best {list} in India', { list }),
            t('{name} reviews', { name: catName(cat) }),
          ].map((x) => x + pageNote),
        ),
        description: pickDescription([
          t('{category}: compare {products} by {reviews} from Indian businesses.', {
            category: catName(cat),
            products: all[0]?.type === 'service' ? tn(all.length, '{n} provider', '{n} providers') : tn(all.length, '{n} product', '{n} products'),
            reviews: tn(reviews, '{n} review', '{n} reviews'),
          }),
          t('Newer reviews count more; payments never change the order.'),
          t('See prices in USD and features.'),
        ]),
        // As on product pages: filtered views point to the plain page, page 2+ is its own page (section 87).
        canonical: absUrl(c, !filtered && page > 1 ? `${path}?page=${page}` : path),
        robots: indexable ? 'index, follow' : 'noindex, follow',
        tab: 'categories',
        jsonLd: [
          breadcrumbs(site, [{ name: t('Home'), path: '/' }, { name: t('Categories'), path: '/categories' }, { name: catName(cat), path }]),
          ...webPage(site, path, t('Best {list} in India', { list })),
          ...(indexable ? [itemList(site, items, t('Best {list} in India', { list }), from)] : []),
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
  both('/categories/:slug/best-for/:need', async (c) => {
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
    const answers = ranked.reduce((n, r) => n + r.counts[0]!.total, 0);
    const given = tn(answers, '{n} answer', '{n} answers');
    const products = tn(ranked.length, '{n} product', '{n} products');
    const best = ranked[0];
    const indexable = Object.keys(c.req.query()).length === 0 && INDEX_RULES.need(ranked.length);
    const path = `/categories/${cat.slug}/best-for/${need.slug}`;
    const site = deps.config.siteUrl;
    const year = titleYear(deps.now());
    const words = { list: catList(cat), need: needPhrase(need) };
    const name = t('Best {list} for {need}', words);
    const inIndia = t('Best {list} for {need} in India', words);
    cachePublic(c, 300, [EDGE_TAG.category(cat.id)]);
    return render(
      c,
      {
        title: pickTitle([...(year ? [`${inIndia} (${year})`, `${name} (${year})`] : [inIndia]), name, `${catName(cat)}: ${needName(need)}`]),
        description: pickDescription([
          best
            ? [
                t('{need}: works for {yes} of {total} {name} reviewers. See {products} ranked by {answers} from India.', {
                  need: needName(need), yes: best.counts[0]!.yes, total: best.counts[0]!.total, name: best.place.name, products, answers: given,
                }),
                t('{products} ranked by {answers} from reviewers in India: does it work for you?', { products, answers: given }),
              ]
            : t('Which {list} work best for {need}? Reviewers in India are still answering.', words),
          t('Companies can’t pay to move up.'),
        ]),
        canonical: absUrl(c, path),
        robots: indexable ? 'index, follow' : 'noindex, follow',
        tab: 'categories',
        jsonLd: [
          breadcrumbs(site, [{ name: t('Home'), path: '/' }, { name: catName(cat), path: `/categories/${cat.slug}` }, { name: needName(need), path }]),
          ...webPage(site, path, inIndia),
          ...(indexable ? [itemList(site, items, inIndia)] : []),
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

  both('/products/:slug', async (c) => {
    const found = await findListing(c, c.req.param('slug'), '/reviews');
    if (found instanceof Response) return found;
    return c.redirect(to(`/products/${found.slug}/reviews`), 301);
  });

  both('/products/:slug/reviews', async (c) => {
    const found = await findListing(c, c.req.param('slug'), '/reviews');
    if (found instanceof Response) return found;
    const l = found;
    const deps = c.var.deps;
    const q = c.req.query();
    const page = pageOf(q.page);
    if (q.page !== undefined && page === 1) return c.redirect(to(`/products/${l.slug}/reviews`), 301);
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
    const [[own, ...alternatives], links, replies, replyRate, removed, profiles, demo, checked, questions] = await Promise.all([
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
      liveQuestionCount(deps.db, l.id),
    ]);
    const s = own?.stats;
    const count = s?.reviewCount ?? 0;
    const average = count >= 3 ? Math.round((s!.ratingSum / count) * 10) / 10 : null;
    const indexable = !filtered && isListed(l) && INDEX_RULES.product(count);
    const base = `/products/${l.slug}/reviews`;
    const site = deps.config.siteUrl;
    const year = titleYear(deps.now());
    const pageNote = page > 1 ? ` ${t('(page {n})', { n: page })}` : '';
    // A review hidden in one country makes the page differ by country, so no shared copy is kept.
    if (!list.withheld) cachePublic(c, 300, [EDGE_TAG.listing(l.id), EDGE_TAG.category(category.id)]);
    return render(
      c,
      {
        title: pickTitle(
          [
            ...(year
              ? [
                  t('{name} reviews {year}: pricing, pros and cons', { name: l.name, year }),
                  t('{name} reviews {year}: pricing and alternatives', { name: l.name, year }),
                  t('{name} reviews and pricing {year}', { name: l.name, year }),
                  t('{name} reviews {year}', { name: l.name, year }),
                ]
              : [t('{name} reviews: pricing, pros and cons', { name: l.name }), t('{name} reviews: pricing and alternatives', { name: l.name }), t('{name} reviews and pricing', { name: l.name })]),
            t('{name} reviews', { name: l.name }),
          ].map((x) => x + pageNote),
        ),
        description: pickDescription([
          count > 0
            ? tn(count, 'Read {n} review of {name} by {company} from businesses in India.', 'Read {n} reviews of {name} by {company} from businesses in India.', { name: l.name, company: l.companyName })
            : t('{name} by {company}: no published reviews yet. Used it? Write the first review.', { name: l.name, company: l.companyName }),
          ...(average !== null ? [t('Rated {avg} out of 5.', { avg: average.toFixed(1) })] : []),
          [t('See pricing in USD, pros and cons, and the best {list} alternatives.', { list: catList(category) }), t('See pricing in USD, pros and cons, and alternatives.'), t('See pricing and alternatives.')],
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
                {t('Visit website')}
                <Icon name="external" size={17} />
              </a>
            ) : null}
            {isListed(l) ? (
              <a class="btn btn-secondary grow" href={`/products/${l.slug}/write`}>
                <Icon name="star" size={17} />
                {t('Write a review')}
              </a>
            ) : null}
          </>
        ),
        jsonLd: [
          breadcrumbs(site, [
            { name: t('Home'), path: '/' },
            { name: catName(category), path: `/categories/${category.slug}` },
            { name: t('{name} reviews', { name: l.name }), path: base },
          ]),
          ...webPage(site, base, t('{name} reviews', { name: l.name })),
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
        alert={l.alert && new Date(l.alert.until) > deps.now() ? l.alert.text : undefined}
        questions={questions}
      />,
    );
  });

  both('/products/:slug/alternatives', async (c) => {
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
            ? [
                t('Best {name} alternatives {year}: {n} compared', { name: l.name, year, n: items.length }),
                t('Best {name} alternatives in {year}', { name: l.name, year }),
                t('{name} alternatives {year}', { name: l.name, year }),
                t('{name} alternatives', { name: l.name }),
              ]
            : [t('Best {name} alternatives: {n} compared', { name: l.name, n: items.length }), t('Best {name} alternatives', { name: l.name }), t('{name} alternatives', { name: l.name })],
        ),
        description: pickDescription([
          tn(items.length, 'Compare {n} alternative to {name}, ranked by reviews from Indian businesses.', 'Compare {n} alternatives to {name}, ranked by reviews from Indian businesses.', { name: l.name }),
          t('See ratings, prices in USD and what reviewers switched for.'),
        ]),
        canonical: absUrl(c, path),
        robots: indexable ? 'index, follow' : 'noindex, follow',
        jsonLd: [
          breadcrumbs(site, [
            { name: t('Home'), path: '/' },
            { name: catName(category), path: `/categories/${category.slug}` },
            { name: t('{name} reviews', { name: l.name }), path: `/products/${l.slug}/reviews` },
            { name: t('Alternatives'), path },
          ]),
          ...webPage(site, path, t('Best {name} alternatives', { name: l.name })),
          ...(indexable ? [itemList(site, items, t('Best {name} alternatives', { name: l.name }))] : []),
        ],
      },
      <AlternativesPage listing={l} category={category} items={items} links={links} />,
    );
  });

  both('/products/:slug/pricing', async (c) => {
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
    const from = paidFrom(plans);
    const price = from && { name: l.name, price: formatUsd(from.priceCents!), unit: from.unit };
    const checked = formatMonth(new Date(l.pricing!.checkedAt));
    cachePublic(c, 300, [EDGE_TAG.listing(l.id), EDGE_TAG.category(category.id)]);
    return render(
      c,
      {
        title: pickTitle([t('{name} pricing: plans and costs in USD', { name: l.name }), t('{name} pricing and plans in USD', { name: l.name }), t('{name} pricing and plans', { name: l.name }), t('{name} pricing', { name: l.name })]),
        description: pickDescription([
          price
            ? [t('{name} pricing starts from {price} {unit}.', price), t('{name} starts from {price} {unit}.', price)]
            : plans.some((p) => p.priceCents === 0)
              ? t('{name} has a free plan.', { name: l.name })
              : t('{name} is priced on a custom quote.', { name: l.name }),
          tn(plans.length, 'Compare {n} plan, free trials and prices of other {list}.', 'Compare {n} plans, free trials and prices of other {list}.', { list: catList(category) }),
          t('Checked {date}.', { date: checked }),
        ]),
        canonical: absUrl(c, path),
        robots: indexable ? 'index, follow' : 'noindex, follow',
        jsonLd: [
          breadcrumbs(site, [
            { name: t('Home'), path: '/' },
            { name: catName(category), path: `/categories/${category.slug}` },
            { name: t('{name} reviews', { name: l.name }), path: `/products/${l.slug}/reviews` },
            { name: t('Pricing'), path },
          ]),
          ...webPage(site, path, t('{name} pricing', { name: l.name })),
          pricingLd(site, l, category),
        ],
        phoneBar: (
          <>
            {link ? (
              <a class="btn grow" href={`/go/${link}?from=pricing`} rel="nofollow noopener">
                {t('See prices')}
                <Icon name="external" size={17} />
              </a>
            ) : null}
            <a class="btn btn-secondary grow" href={to(`/products/${l.slug}/reviews`)}>
              <Icon name="star" size={17} />
              {t('Read reviews')}
            </a>
          </>
        ),
      },
      <PricingPage listing={l} category={category} item={item!} peers={peers} link={link} stale={!fresh} />,
    );
  });

  both('/compare', async (c) => {
    const db = c.var.deps.db;
    // Without the Compare button (go) the form only changed its category, so products picked before don't count.
    const pressed = c.req.query('go') === '1';
    const asked = c.req.queries('p') ?? [];
    const picked = [...asked, ...(pressed ? [c.req.query('pa') ?? '', c.req.query('pb') ?? ''] : [])].map((s) => s.trim().toLowerCase()).filter((s) => /^[a-z0-9-]{1,80}$/.test(s));
    const unique = [...new Set(picked)];
    if (unique.length >= 2 && unique.length <= COMPARE_MAX) return c.redirect(to(comparePath(...unique)), 301);
    const tried = pressed || asked.length > 0;
    const error = unique.length > COMPARE_MAX ? t('Choose up to {n} products to compare.', { n: COMPARE_MAX }) : t('Choose two different products to compare.');
    // Products are offered one category at a time: a list of every product would grow without end.
    const [cats, first] = await Promise.all([allCategories(db), unique[0] ? listingBySlug(db, unique[0]) : undefined]);
    const wanted = c.req.query('category');
    const category = cats.find((x) => (wanted === undefined ? x.id === first?.primaryCategoryId : x.slug === wanted));
    const options = category ? (await places(db, category.id)).sort((a, b) => a.name.localeCompare(b.name)) : [];
    cachePublic(c, 300, [EDGE_TAG.lists]);
    return render(
      c,
      {
        title: `${t('Compare business software side by side')} | NaiView`,
        description: t('Pick two products to compare ratings, review sources, features and prices in USD side by side, based on reviews from India.'),
        canonical: absUrl(c, '/compare'),
        robots: 'noindex, follow',
      },
      <ComparePicker categories={cats} category={category?.slug} listings={options} a={unique[0]} b={unique[1]} error={tried ? error : undefined} />,
      tried ? 422 : 200,
    );
  });

  both('/compare/:pair', async (c) => {
    const deps = c.var.deps;
    const slugs = parseCompare(c.req.param('pair'));
    if (!slugs) return notFound(c);
    const found = await Promise.all(slugs.map((s) => listingBySlug(deps.db, s)));
    if (found.some((l) => !l || !isListed(l))) {
      // An old slug moves to the current set; anything else is 404 straight away.
      const current = await Promise.all(slugs.map((s, i) => found[i]?.slug ?? slugRedirect(deps.db, s)));
      const all = current.filter((x): x is string => !!x);
      const moved = all.length === slugs.length && new Set(all).size === all.length && all.some((x, i) => x !== slugs[i]);
      return moved ? c.redirect(to(comparePath(...all)), 301) : notFound(c);
    }
    const ls = found as ListingRow[];
    const canonicalPath = comparePath(...slugs);
    if (canonicalPath !== `/compare/${c.req.param('pair')}`) return c.redirect(to(canonicalPath), 301);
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
    const listed = t('{names} and {last}', { names: names.slice(0, -1).join(', '), last: names.at(-1)! });
    const total = items.reduce((n, i) => n + i.count, 0);
    const year = titleYear(deps.now());
    cachePublic(c, 300, ls.map((l) => EDGE_TAG.listing(l.id)));
    return render(
      c,
      {
        title: pickTitle(
          pair
            ? year
              ? [t('{names} {year}: reviews, pricing, features', { names: vs, year }), t('{names}: reviews and pricing', { names: vs }), `${vs} (${year})`, vs]
              : [t('{names}: reviews, pricing, features', { names: vs }), t('{names}: reviews and pricing', { names: vs }), vs]
            : [
                t('{names}: reviews and pricing', { names: vs }),
                vs,
                t('Compare {a}, {b} and {n} more', { a: names[0]!, b: names[1]!, n: names.length - 2 }),
                t('Compare {n} products side by side', { n: names.length }),
              ],
        ),
        description: pickDescription(
          pair
            ? [
                t('{a} or {b}? Compare ratings, prices in USD and features from {reviews} by Indian businesses.', { a: names[0]!, b: names[1]!, reviews: tn(total, '{n} review', '{n} reviews') }),
                t('See which one reviewers recommend.'),
              ]
            : [
                [
                  t('Compare {names} side by side: ratings, prices in USD and features from {reviews}.', { names: listed, reviews: tn(total, '{n} review', '{n} reviews') }),
                  t('Compare {names} side by side: ratings, prices in USD and features.', { names: listed }),
                ],
                t('Reviews come from Indian businesses.'),
              ],
        ),
        canonical: absUrl(c, canonicalPath),
        robots: indexable ? 'index, follow' : 'noindex, follow',
        jsonLd: [
          breadcrumbs(deps.config.siteUrl, [
            { name: t('Home'), path: '/' },
            ...(cat ? [{ name: catName(cat), path: `/categories/${cat.slug}` }] : []),
            { name: vs, path: canonicalPath },
          ]),
          ...webPage(deps.config.siteUrl, canonicalPath, vs),
        ],
      },
      <ComparePage items={items} category={cat} needs={needs} links={links} />,
    );
  });

  both('/search', async (c) => {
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
        title: `${q ? t('Search results for “{q}”', { q: q.length > 28 ? `${q.slice(0, 27)}…` : q }) : t('Search software and services on NaiView')} | NaiView`,
        description: t('Search products, services and categories on NaiView, and compare reviews from Indian businesses.'),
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
    return c.text(robotsTxt(c.var.deps.config.siteUrl, c.var.deps.config.env === 'production', c.var.deps.config.hindi));
  });

  const xml = (c: Ctx, body: string) => {
    c.header('Content-Type', 'application/xml; charset=utf-8');
    c.header('Cache-Control', 'public, max-age=3600');
    tagEdge(c, [EDGE_TAG.lists]);
    return c.body(body);
  };

  r.get('/sitemap.xml', async (c) => {
    const site = c.var.deps.config.siteUrl;
    return xml(c, sitemapIndex((await sitemapNames(c.var.deps.db, c.var.deps.config.hindi)).map((n) => ({ loc: `${site}/sitemaps/${n}.xml` }))));
  });

  r.get('/sitemaps/:name{[a-z0-9-]+\\.xml}', async (c) => {
    const urls = await sitemapUrls(c.var.deps, c.req.param('name').replace(/\.xml$/, ''));
    return urls ? xml(c, urlset(urls)) : notFound(c);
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
        ...(c.var.deps.config.hindi ? ['- In Hindi: put `/hi` before the path of a product, category, comparison or pricing page. Reviews stay in the language they were written in.'] : []),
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
        `Contact: ${site}/trust/security/report`,
        'Contact: mailto:security@naiview.com',
        `Expires: ${expires.toISOString()}`,
        'Preferred-Languages: en, hi',
        `Canonical: ${site}/.well-known/security.txt`,
        `Policy: ${site}/trust/security`,
        '',
      ].join('\n'),
    );
  });

  awardRoutes(r);
  widgetRoutes(r);

  return r;
}
