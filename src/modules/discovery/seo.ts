/** Structured data and sitemap XML (sections 16 and 87). Pure builders: routes pass in plain values. */
import { currentLang, to } from '../../platform/lang';
import { catName, type CategoryRow, type ListingRow } from '../catalog';
import type { ReviewRow } from '../reviews';
import type { Ranked } from './service';

export function breadcrumbs(site: string, items: { name: string; path: string }[]) {
  return {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: items.map((it, i) => ({ '@type': 'ListItem', position: i + 1, name: it.name, item: site + to(it.path) })),
  };
}

export function organization(site: string) {
  return {
    '@context': 'https://schema.org',
    '@type': 'Organization',
    '@id': `${site}/#org`,
    name: 'NaiView',
    url: `${site}/`,
    logo: `${site}/assets/logo-512.png`,
    description: 'Reviews of business software and services, written by people who use them in India.',
  };
}

/** Hindi pages say which language they are in; an English page needs no block for it. */
export function webPage(site: string, path: string, name: string) {
  if (currentLang() !== 'hi') return [];
  const url = site + to(path);
  return [{ '@context': 'https://schema.org', '@type': 'WebPage', '@id': url, url, name, inLanguage: 'hi-IN', isPartOf: { '@id': `${site}/#website` } }];
}

export function website(site: string, hindi: boolean) {
  return {
    '@context': 'https://schema.org',
    '@type': 'WebSite',
    '@id': `${site}/#website`,
    name: 'NaiView',
    alternateName: 'NaiView reviews',
    url: `${site}/`,
    inLanguage: hindi ? ['en-IN', 'hi-IN'] : 'en-IN',
    publisher: { '@id': `${site}/#org` },
  };
}

/** Ranked list for category and alternatives pages, in the page's own order. `from` is how many came on earlier pages. */
export function itemList(site: string, items: Ranked[], name: string, from = 0) {
  return {
    '@context': 'https://schema.org',
    '@type': 'ItemList',
    name,
    numberOfItems: items.length,
    itemListElement: items.map((it, i) => ({
      '@type': 'ListItem',
      position: from + i + 1,
      url: site + to(`/products/${it.listing.slug}/reviews`),
      name: it.listing.name,
    })),
  };
}

/**
 * The pricing page describes the same product as its reviews page (same @id), with one Offer per
 * priced plan. No rating here: section 87 shows stars in search only for review pages.
 */
export function pricingLd(site: string, l: ListingRow, category: CategoryRow) {
  const page = site + to(`/products/${l.slug}/pricing`);
  const isSoftware = l.type === 'software';
  return {
    '@context': 'https://schema.org',
    '@type': isSoftware ? 'SoftwareApplication' : 'Service',
    '@id': `${site}/products/${l.slug}/reviews#product`,
    name: l.name,
    url: site + to(`/products/${l.slug}/reviews`),
    ...(isSoftware ? { applicationCategory: 'BusinessApplication', applicationSubCategory: catName(category), operatingSystem: 'Web' } : { serviceType: catName(category), areaServed: 'IN' }),
    offers: (l.pricing?.plans ?? [])
      .filter((p) => p.priceCents !== null)
      .map((p) => ({ '@type': 'Offer', name: p.name, price: (p.priceCents! / 100).toFixed(2), priceCurrency: 'USD', description: `${p.unit}. ${p.bestFor}.`, url: page })),
  };
}

/**
 * The product's own data. A rating is only included when the page is indexable and has 3+ reviews,
 * so search engines never see a rating that the page itself doesn't show.
 */
export function productLd(
  site: string,
  l: ListingRow,
  category: CategoryRow,
  rating: { avg: number; count: number } | null,
  reviews: ReviewRow[],
) {
  // One product, whatever language the page is in: its id is always the English address.
  const id = `${site}/products/${l.slug}/reviews#product`;
  const url = site + to(`/products/${l.slug}/reviews`);
  const plans = l.pricing?.plans ?? [];
  const prices = plans.filter((p) => p.priceCents !== null).map((p) => p.priceCents! / 100);
  const isSoftware = l.type === 'software';
  const out: Record<string, unknown> = {
    '@context': 'https://schema.org',
    '@type': isSoftware ? 'SoftwareApplication' : 'Service',
    '@id': id,
    name: l.name,
    url,
    description: l.tagline ?? l.description ?? undefined,
    ...(isSoftware ? { applicationCategory: 'BusinessApplication', applicationSubCategory: catName(category), operatingSystem: 'Web' } : { serviceType: catName(category), areaServed: 'IN' }),
    ...(isSoftware ? { author: { '@type': 'Organization', name: l.companyName } } : { provider: { '@type': 'Organization', name: l.companyName } }),
  };
  if (prices.length) {
    out.offers = {
      '@type': 'AggregateOffer',
      priceCurrency: 'USD',
      lowPrice: Math.min(...prices).toFixed(2),
      highPrice: Math.max(...prices).toFixed(2),
      offerCount: prices.length,
    };
  }
  if (rating) {
    out.aggregateRating = { '@type': 'AggregateRating', ratingValue: rating.avg.toFixed(1), reviewCount: rating.count, bestRating: 5, worstRating: 1 };
    out.review = reviews.slice(0, 5).map((r) => ({
      '@type': 'Review',
      name: r.title,
      author: { '@type': 'Person', name: r.displayName },
      datePublished: (r.publishedAt ?? r.createdAt).toISOString().slice(0, 10),
      reviewRating: { '@type': 'Rating', ratingValue: r.rating, bestRating: 5, worstRating: 1 },
      reviewBody: [r.likesText, r.dislikesText].filter(Boolean).join(' '),
      publisher: { '@id': `${site}/#org` },
    }));
  }
  return out;
}

const XML_ESC: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' };
function xmlEscape(s: string): string {
  return s.replace(/[&<>"']/g, (m) => XML_ESC[m]!);
}

export interface SitemapUrl {
  loc: string;
  lastmod?: Date;
}

export function urlset(urls: SitemapUrl[]): string {
  const body = urls
    .map((u) => `<url><loc>${xmlEscape(u.loc)}</loc>${u.lastmod ? `<lastmod>${u.lastmod.toISOString().slice(0, 10)}</lastmod>` : ''}</url>`)
    .join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${body}\n</urlset>\n`;
}

export function sitemapIndex(locs: SitemapUrl[]): string {
  const body = locs
    .map((u) => `<sitemap><loc>${xmlEscape(u.loc)}</loc>${u.lastmod ? `<lastmod>${u.lastmod.toISOString().slice(0, 10)}</lastmod>` : ''}</sitemap>`)
    .join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>\n<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${body}\n</sitemapindex>\n`;
}

/** Robots rules (section 87). Anything but production tells every crawler to stay out. */
export function robotsTxt(site: string, production: boolean, hindi = false): string {
  if (!production) return 'User-agent: *\nDisallow: /\n';
  return [
    'User-agent: *',
    'Allow: /',
    'Disallow: /go/',
    'Disallow: /search',
    ...(hindi ? ['Disallow: /hi/search'] : []),
    'Disallow: /account',
    'Disallow: /api/',
    'Disallow: /r/',
    'Disallow: /signin',
    'Disallow: /signout',
    'Disallow: /business/listings/',
    'Disallow: /reviews/',
    'Disallow: /*/write',
    '',
    `Sitemap: ${site}/sitemap.xml`,
    '',
  ].join('\n');
}
