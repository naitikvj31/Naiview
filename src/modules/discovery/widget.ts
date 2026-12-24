/**
 * The reviews widget's data (S07): what a business shows on its own website. Public data only, the same as the product
 * page, for any site to read. It reads no cookie, and dates go out as ISO days so each visitor sees them in their own way.
 */
import type { Hono } from 'hono';
import { type AppEnv, cachePublic, clientNetwork, EDGE_TAG } from '../../platform/http/context';
import { notFound } from '../../views/errors';
import { isListed, listingBySlug } from '../catalog';
import { listPublished } from '../reviews';
import { WIDGET, widgetFilter } from './domain';
import { statsFor, toRanked } from './service';

const TEXT_MAX = 220;
const short = (s: string) => (s.length > TEXT_MAX ? `${s.slice(0, TEXT_MAX - 1).trimEnd()}…` : s);

export function widgetRoutes(r: Hono<AppEnv>) {
  // A browser may ask first. The answer allows reading only, with no cookies; a request from a private network is let in
  // because the data is public anyway.
  r.options('/widget/:file{[a-z0-9-]+\\.json}', (c) => {
    c.header('Access-Control-Allow-Origin', '*');
    c.header('Access-Control-Allow-Methods', 'GET');
    c.header('Access-Control-Max-Age', '86400');
    if (c.req.header('access-control-request-private-network') === 'true') c.header('Access-Control-Allow-Private-Network', 'true');
    return c.body(null, 204);
  });

  r.get('/widget/:file{[a-z0-9-]+\\.json}', async (c) => {
    const { db, config } = c.var.deps;
    const l = await listingBySlug(db, c.req.param('file').replace(/\.json$/, ''));
    if (!l || !isListed(l)) return notFound(c);
    const min = WIDGET.mins.find((m) => String(m) === c.req.query('min')) ?? 0;
    const [ranked, list] = await Promise.all([
      statsFor(db, [l.id]).then((s) => toRanked(l, s.get(l.id))),
      listPublished(db, l.id, { page: 1, perPage: WIDGET.reviews, sort: 'recent', minRating: min || undefined, country: clientNetwork(c).country }),
    ]);
    const page = `${config.siteUrl}/products/${l.slug}/reviews`;
    // A review hidden in one country makes the answer differ by country, so only the visitor's browser keeps it.
    if (list.withheld) c.header('Cache-Control', 'private, max-age=300');
    else {
      cachePublic(c, 3600, [EDGE_TAG.listing(l.id)]);
      c.header('Cache-Control', 'public, max-age=300');
    }
    c.header('Access-Control-Allow-Origin', '*');
    return c.json({
      product: l.name,
      url: page,
      overall: { average: ranked.avg, count: ranked.count },
      filter: widgetFilter(min),
      reviews: list.items.map((rv) => ({
        title: rv.title,
        text: short(rv.likesText),
        rating: rv.rating,
        name: rv.displayName,
        date: rv.publishedAt ? rv.publishedAt.toISOString().slice(0, 10) : null,
        label: rv.verificationLevel >= 2 ? 'Proof of use' : rv.verificationLevel === 1 ? 'Email confirmed' : null,
        source: rv.source === 'invited' ? 'Invited by the business' : rv.source === 'incentivized' ? 'Incentivized' : null,
        url: `${page}#r-${rv.publicId}`,
      })),
    });
  });
}
