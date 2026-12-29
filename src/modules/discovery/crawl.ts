/** What search engines may index (section 87): the sitemaps, and the same rules counted for the SEO console (G05). */
import type { Db } from '../../platform/db/client';
import type { Deps } from '../../platform/deps';
import { formatDate, plural } from '../../platform/text';
import { allCategories, allNeeds, type CategoryRow, listingCounts, type ListingRow, type NeedRow } from '../catalog';
import { visitLinks } from '../commerce';
import { answeredQuestions, anyAnswered, COMMUNITY_PATH, communityPath, INDEX as COMMUNITY_INDEX, topicPath } from '../community';
import { ARTICLES } from '../help';
import { publishedReports, reportPath, TRANSPARENCY_PATH } from '../news';
import { comparePath, enoughAnswers, INDEX_RULES, MIN_REVIEWS_FOR_AVERAGE, reviewsPageMeta, SITEMAP } from './domain';
import type { SitemapUrl } from './seo';
import { answersByNeed, categoryOf, type Place, places, statsFor } from './service';
import { mapSummaries } from './trust-map';
import { mapPath } from './trust-map-views';

/** Section 87: a pricing page is indexed only while its prices were checked in the last 90 days. */
export function pricingFresh(checkedAt: string | null | undefined, now: Date): boolean {
  return !!checkedAt && INDEX_RULES.pricing(true, (now.getTime() - new Date(checkedAt).getTime()) / 86_400_000);
}

export function withReviews(items: { count: number }[]): number {
  return items.filter((i) => i.count >= 3).length;
}

export function lastReview(items: Place[]): Date | undefined {
  return items.reduce<Date | undefined>((d, i) => (i.lastReviewAt && (!d || i.lastReviewAt > d) ? i.lastReviewAt : d), undefined);
}


export function byCategory(all: Place[]): Map<string, Place[]> {
  const m = new Map<string, Place[]>();
  for (const p of all) {
    const list = m.get(p.categoryId);
    if (list) list.push(p);
    else m.set(p.categoryId, [p]);
  }
  return m;
}

/** Every "best for" page, each with the products ranked on it. */
async function needLists(db: Db, byCat: Map<string, Place[]>): Promise<{ need: NeedRow; category: CategoryRow; ranked: Place[] }[]> {
  const [cats, needs, answers] = await Promise.all([allCategories(db), allNeeds(db), answersByNeed(db)]);
  const categories = new Map(cats.map((x) => [x.id, x]));
  return needs.map((need) => ({ need, category: categories.get(need.categoryId)!, ranked: (byCat.get(need.categoryId) ?? []).filter((p) => enoughAnswers(answers.get(p.id)?.[need.id])) }));
}

/** The "best for" pages search engines may list. */
export async function needPages(db: Db, byCat: Map<string, Place[]>): Promise<{ need: NeedRow; category: CategoryRow; ranked: Place[] }[]> {
  return (await needLists(db, byCat)).filter((p) => INDEX_RULES.need(p.ranked.length));
}

// ---- One product's pages: the sitemap and a business's Getting found page read the same rules ----

/** A NaiView page that shows a product, and whether search engines may index it. */
interface SearchPage {
  name: string;
  /** Null for a kind of page that doesn't exist for this product yet. */
  path: string | null;
  open: boolean;
  /** What it still needs, while it isn't open. */
  missing: string | null;
}

/** How many more a rule needs before it passes, worked out from the rule itself so the words can't drift from it. */
function short(rule: (n: number) => boolean, have: number): number {
  let n = 0;
  while (!rule(have + n) && n < 10_000) n++;
  return n;
}

const page = (name: string, path: string | null, open: boolean, missing: string): SearchPage => ({ name, path, open, missing: open ? null : missing });

/** Whether a product's reviews, alternatives and pricing pages may be indexed. `rated` counts its category's products with 3+ reviews, itself included. */
function ownOpen(l: Place, rated: number, now: Date) {
  const others = rated - withReviews([l]);
  return { reviews: INDEX_RULES.product(l.count), alternatives: INDEX_RULES.alternatives(others), pricing: pricingFresh(l.pricesCheckedAt, now), others };
}

/** The same pages, with what each still needs: worded only here, so the sitemap does no extra work. */
function ownPages(l: Place, rated: number, categoryName: string, now: Date): SearchPage[] {
  const o = ownOpen(l, rated, now);
  return [
    page('Reviews', `/products/${l.slug}/reviews`, o.reviews, plural(short(INDEX_RULES.product, l.count), 'more review')),
    page('Alternatives', `/products/${l.slug}/alternatives`, o.alternatives, `${plural(short(INDEX_RULES.alternatives, o.others), 'more product')} in ${categoryName} with 3 or more reviews`),
    page('Pricing', `/products/${l.slug}/pricing`, o.pricing, l.pricesCheckedAt ? `Prices saved again. You last saved them on ${formatDate(new Date(l.pricesCheckedAt))}.` : 'Your prices'),
  ];
}

/** The pairs the compare sitemap lists for one category: its most reviewed products with 5+ reviews each. */
function comparePairs(items: Place[]): [Place, Place][] {
  const top = items.filter((i) => i.count >= 5).sort((a, b) => b.count - a.count || a.slug.localeCompare(b.slug)).slice(0, SITEMAP.comparedPerCategory);
  return top.flatMap((a, i) => top.slice(i + 1).map((b): [Place, Place] => [a, b]));
}

export interface SearchPages {
  /** False when the product isn't public, so no page shows it. */
  listed: boolean;
  title: string;
  description: string;
  pages: SearchPage[];
  /** Whether the listing has a working Visit website link. */
  websiteLink: boolean;
}

/** Every NaiView page that shows this product, by the rules the sitemap uses (section 87), and how search shows its reviews page. */
export async function searchPagesOf(deps: Pick<Deps, 'db' | 'now'>, l: ListingRow): Promise<SearchPages> {
  const now = deps.now();
  const [category, items, stats, links] = await Promise.all([categoryOf(deps.db, l), places(deps.db, l.primaryCategoryId), statsFor(deps.db, [l.id]), visitLinks(deps.db, [l.id])]);
  const s = stats.get(l.id);
  const count = s?.reviewCount ?? 0;
  const average = count >= MIN_REVIEWS_FOR_AVERAGE ? Math.round((s!.ratingSum / count) * 10) / 10 : null;
  const meta = reviewsPageMeta(l, count, average, category?.listName ?? '', now);
  const me = items.find((p) => p.id === l.id);
  if (!me || !category) return { listed: false, ...meta, pages: [], websiteLink: !!links.get(l.id) };
  const rated = withReviews(items);
  const pairs = comparePairs(items).filter(([a, b]) => a.id === l.id || b.id === l.id);
  const fives = items.filter((i) => i.id !== l.id && i.count >= 5).length;
  const compared = pairs.length
    ? pairs.map(([a, b]) => page(`Compared with ${(a.id === l.id ? b : a).name}`, comparePath(a.slug, b.slug), true, ''))
    : [
        page(
          'Compare pages',
          null,
          false,
          me.count < 5 ? plural(5 - me.count, 'more review') : fives ? `To be one of the ${SITEMAP.comparedPerCategory} most reviewed in ${category.name}` : `Another product in ${category.name} with 5 or more reviews`,
        ),
      ];
  const lists = (await needLists(deps.db, new Map([[category.id, items]]))).filter((p) => p.category.id === category.id && p.ranked.some((r) => r.id === l.id));
  return {
    listed: true,
    ...meta,
    websiteLink: !!links.get(l.id),
    pages: [
      ...ownPages(me, rated, category.name, now),
      page(category.name, `/categories/${category.slug}`, INDEX_RULES.category(rated), `${plural(short(INDEX_RULES.category, rated), 'more product')} with 3 or more reviews`),
      ...lists.map((p) => page(`${category.name}: ${p.need.name}`, `/categories/${category.slug}/best-for/${p.need.slug}`, INDEX_RULES.need(p.ranked.length), `${plural(short(INDEX_RULES.need, p.ranked.length), 'more product')} with enough answers from reviewers`)),
      ...compared,
    ],
  };
}

/** The sitemap files: one per page type, and products split so each file stays under 50,000 addresses. */
export async function sitemapNames(db: Db): Promise<string[]> {
  const total = [...(await listingCounts(db)).values()].reduce((t, n) => t + n, 0);
  const products = Array.from({ length: Math.max(1, Math.ceil(total / SITEMAP.listingsPerFile)) }, (_, i) => `products-${i + 1}`);
  // Question pages join once one has an answer: until then they are kept out of search.
  return ['core', 'categories', 'best-for', ...products, 'compare', ...((await anyAnswered(db)) ? ['questions'] : [])];
}

/** The addresses in one sitemap file, or null if there is no such file. */
export async function sitemapUrls(deps: Pick<Deps, 'db' | 'config' | 'now'>, name: string): Promise<SitemapUrl[] | null> {
  const db = deps.db;
  const site = deps.config.siteUrl;
  if (name === 'core') {
    const help = ['/help', ...ARTICLES.map((a) => `/help/${a.slug}`)];
    const pages: SitemapUrl[] = ['/', '/categories', '/for-businesses', '/developers', '/trust/how-we-check', '/trust/guidelines', '/trust/security', '/trust/security/report', '/trust/subprocessors', '/trust/is-this-naiview', '/trust/reviewer-badges', '/awards', '/awards/badge-guidelines', '/trust/grievance', '/status', '/join', ...help, '/privacy', '/terms'].map((p) => ({ loc: site + p }));
    // The list of transparency reports is indexed once it has one.
    const reports = await publishedReports(db);
    if (!reports.length) return pages;
    const latest = new Date(Math.max(...reports.map((r) => r.publishedAt.getTime())));
    return [...pages, { loc: site + TRANSPARENCY_PATH, lastmod: latest }, ...reports.map((r) => ({ loc: site + reportPath(r.period.id), lastmod: r.publishedAt }))];
  }
  const file = /^products-([1-9][0-9]{0,3})$/.exec(name);
  if (!file && name !== 'categories' && name !== 'best-for' && name !== 'compare' && name !== 'questions') return null;

  const all = await places(db);
  if (name === 'questions') {
    // Listed products only: a suspended or discontinued product's pages stay out of search.
    const products = new Map(all.map((l) => [l.id, l]));
    const categories = new Map((await allCategories(db)).map((x) => [x.id, x.slug]));
    const lists = new Map<string, Date>();
    const topics = new Map<string, { n: number; lastmod: Date }>();
    const urls: SitemapUrl[] = [];
    // The latest answer comes first, so the first date seen is a list's own.
    const count = (path: string, lastmod: Date) => topics.set(path, { n: (topics.get(path)?.n ?? 0) + 1, lastmod: topics.get(path)?.lastmod ?? lastmod });
    for (const q of await answeredQuestions(db, SITEMAP.questionsPerFile)) {
      const l = products.get(q.listingId ?? '');
      const category = categories.get(l?.categoryId ?? q.categoryId ?? '');
      if (!category || (q.listingId && !l)) continue;
      urls.push({ loc: site + (l ? `/products/${l.slug}/questions/${q.publicId}` : communityPath(q)), lastmod: q.lastmod });
      count(COMMUNITY_PATH, q.lastmod);
      count(topicPath(category), q.lastmod);
      if (l && !lists.has(l.slug)) lists.set(l.slug, q.lastmod);
    }
    return [
      ...[...topics].filter(([, t]) => COMMUNITY_INDEX.topic(t.n)).map(([path, t]) => ({ loc: site + path, lastmod: t.lastmod })),
      ...[...lists].map(([slug, lastmod]) => ({ loc: `${site}/products/${slug}/questions`, lastmod })),
      ...urls,
    ];
  }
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
    for (const items of byCat.values()) for (const [a, b] of comparePairs(items)) urls.push({ loc: site + comparePath(a.slug, b.slug), lastmod: lastReview([a, b]) });
  } else {
    // By id, oldest first, so a product stays in the same file as others are added.
    const n = Number(file![1]);
    const slice = [...all].sort((a, b) => (a.id < b.id ? -1 : 1)).slice((n - 1) * SITEMAP.listingsPerFile, n * SITEMAP.listingsPerFile);
    if (slice.length === 0 && n > 1) return null;
    const cats = new Map([...byCat].map(([id, items]) => [id, { rated: withReviews(items), last: lastReview(items) }]));
    for (const l of slice) {
      const cat = cats.get(l.categoryId)!;
      const open = ownOpen(l, cat.rated, deps.now());
      if (open.reviews) urls.push({ loc: `${site}/products/${l.slug}/reviews`, lastmod: l.lastReviewAt ?? l.updatedAt });
      if (open.alternatives) urls.push({ loc: `${site}/products/${l.slug}/alternatives`, lastmod: cat.last });
      if (open.pricing) urls.push({ loc: `${site}/products/${l.slug}/pricing`, lastmod: new Date(l.pricesCheckedAt!) });
    }
  }
  return urls;
}

// ---- The SEO console (G05) ----

interface PageType {
  type: string;
  example: string;
  rule: string;
  indexed: number;
  waiting: number;
}

export interface SeoIssue {
  key: string;
  level: 'high' | 'medium' | 'low';
  title: string;
  what: string;
  fix: string;
  owner: string;
  items: string[];
}

export interface SeoConsole {
  types: PageType[];
  sitemapFiles: number;
  issues: SeoIssue[];
}

const SHOWN = 5;

/** Every page type with how many pages search engines may list and how many wait with noindex, and what to fix. */
export async function seoConsole(deps: Pick<Deps, 'db' | 'now'>): Promise<SeoConsole> {
  const db = deps.db;
  const now = deps.now();
  const [all, cats, needs, maps, files] = await Promise.all([places(db), allCategories(db), allNeeds(db), mapSummaries(db), sitemapNames(db)]);
  const byCat = byCategory(all);
  const rated = new Map([...byCat].map(([id, items]) => [id, withReviews(items)]));
  const ranked = await needPages(db, byCat);
  const priced = all.filter((l) => l.pricesCheckedAt);
  const fresh = priced.filter((l) => pricingFresh(l.pricesCheckedAt, now));
  const products = all.filter((l) => INDEX_RULES.product(l.count)).length;
  const alternatives = all.filter((l) => INDEX_RULES.alternatives((rated.get(l.categoryId) ?? 0) - withReviews([l]))).length;
  const bestIn = cats.filter((c) => INDEX_RULES.category(rated.get(c.id) ?? 0));
  const onMaps = [...maps.values()].filter((m) => INDEX_RULES.trustMap(m.onMap)).length;
  let pairs = 0;
  let pairsWaiting = 0;
  for (const items of byCat.values()) {
    const top = items.filter((i) => i.count >= 5).length;
    const shown = Math.min(top, SITEMAP.comparedPerCategory);
    pairs += (shown * (shown - 1)) / 2;
    pairsWaiting += (items.length * (items.length - 1)) / 2 - (shown * (shown - 1)) / 2;
  }
  const types: PageType[] = [
    { type: 'Product reviews', example: '/products/{slug}/reviews', rule: '3+ published reviews', indexed: products, waiting: all.length - products },
    { type: 'Best in a category', example: '/categories/{slug}', rule: '5+ products with 3+ reviews', indexed: bestIn.length, waiting: cats.length - bestIn.length },
    { type: 'Alternatives', example: '/products/{slug}/alternatives', rule: '4+ alternatives with 3+ reviews', indexed: alternatives, waiting: all.length - alternatives },
    { type: 'Compare two', example: '/compare/{a}-vs-{b}', rule: `Both have 5+ reviews; the ${SITEMAP.comparedPerCategory} most reviewed of a category`, indexed: pairs, waiting: pairsWaiting },
    { type: 'Pricing', example: '/products/{slug}/pricing', rule: 'Prices published and checked in the last 90 days', indexed: fresh.length, waiting: all.length - fresh.length },
    { type: 'Best for a need', example: '/categories/{slug}/best-for/{need}', rule: '4+ products with enough answers', indexed: ranked.length, waiting: needs.length - ranked.length },
    { type: 'Trust Map', example: '/categories/{slug}/trust-map', rule: '3+ products on the map', indexed: onMaps, waiting: cats.length - onMaps },
  ];

  const issues: SeoIssue[] = [];
  const close = all.filter((l) => l.count > 0 && !INDEX_RULES.product(l.count)).sort((a, b) => b.count - a.count);
  if (close.length) {
    issues.push({
      key: 'close', level: 'medium', title: `${close.length} product ${close.length === 1 ? 'page waits' : 'pages wait'} for a third review`,
      what: 'A product page is listed in search only from 3 published reviews. Until then it shows with noindex, follow.',
      fix: 'Ask the business to send review invites from its dashboard. Never write or buy reviews to get there.', owner: 'The business',
      items: close.slice(0, SHOWN).map((l) => `${l.name}: ${l.count} of 3`),
    });
  }
  const empty = all.filter((l) => l.count === 0);
  if (empty.length) {
    issues.push({
      key: 'empty', level: 'low', title: `${empty.length} ${empty.length === 1 ? 'product has' : 'products have'} no reviews yet`,
      what: 'These pages stay out of search until people review them.', fix: 'Invite the business to claim the listing and ask its customers.', owner: 'Growth',
      items: empty.slice(0, SHOWN).map((l) => l.name),
    });
  }
  const stale = priced.filter((l) => !pricingFresh(l.pricesCheckedAt, now));
  if (stale.length) {
    issues.push({
      key: 'prices', level: 'medium', title: `${stale.length} pricing ${stale.length === 1 ? 'page is' : 'pages are'} out of search`,
      what: 'Prices weren’t checked in the last 90 days, so the pricing page left the sitemap and shows noindex.', fix: 'Ask the business to check its prices on the listing.', owner: 'The business',
      items: stale.slice(0, SHOWN).map((l) => l.name),
    });
  }
  const thin = cats.filter((c) => (byCat.get(c.id)?.length ?? 0) > 0 && !INDEX_RULES.category(rated.get(c.id) ?? 0));
  if (thin.length) {
    issues.push({
      key: 'categories', level: 'high', title: `${thin.length} ${thin.length === 1 ? 'category page waits' : 'category pages wait'} for more reviewed products`,
      what: 'A “best in a category” page is listed only with 5 products that each have 3+ reviews. These are the searches we most want to win.',
      fix: 'Bring reviews to the products closest to 3, starting with the category people search for most.', owner: 'Growth',
      items: thin.slice(0, SHOWN).map((c) => `${c.name}: ${rated.get(c.id) ?? 0} of 5`),
    });
  }
  const order = { high: 0, medium: 1, low: 2 };
  issues.sort((a, b) => order[a.level] - order[b.level]);
  return { types, sitemapFiles: files.length, issues };
}
