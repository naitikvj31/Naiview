/** Public award pages: /awards (W02) and each award's check page, /badge/b_… (W05). */
import type { Hono } from 'hono';
import { type AppEnv, cachePublic, EDGE_TAG } from '../../platform/http/context';
import { absUrl, render } from '../../views/render';
import { allCategories } from '../catalog';
import { announcedSeason, badgeCheck, winnersIn } from './awards';
import { awardBadgeSvg, awardPostSvg, BADGE_SHAPES, BADGE_STYLES, NO_BADGE } from './awards-badge';
import { AWARD_KINDS, BADGE_CODE, nextSeason, seasonAfter } from './awards-domain';
import { AwardsPage, BadgeCheckPage, BadgeGuidelinesPage } from './awards-views';

export function awardRoutes(r: Hono<AppEnv>): void {
  r.get('/awards', async (c) => {
    const deps = c.var.deps;
    const now = deps.now();
    const [announced, categories] = await Promise.all([announcedSeason(deps.db, now), allCategories(deps.db)]);
    const withWinners = announced ? categories.filter((x) => announced.categoryIds.has(x.id)) : [];
    const asked = c.req.query('category');
    const category = withWinners.find((x) => x.slug === asked) ?? withWinners[0] ?? null;
    if (asked !== undefined && category?.slug !== asked) return c.redirect('/awards#winners', 301);
    const winners = announced && category ? await winnersIn(deps.db, announced.season.id, category.id) : [];
    const first = nextSeason(now);
    const coming = [first, seasonAfter(first), seasonAfter(seasonAfter(first))];
    cachePublic(c, 300, [EDGE_TAG.awards]);
    return render(
      c,
      {
        title: 'NaiView awards: earned from verified reviews, never sold | NaiView',
        description: 'How NaiView awards are won: fixed rules over verified reviews, one season a quarter, approved by two people. No plan or payment changes who wins.',
        canonical: absUrl(c, '/awards'),
        robots: asked === undefined ? 'index, follow' : 'noindex, follow',
      },
      <AwardsPage announced={announced} coming={coming} categories={withWinners} category={category} winners={winners} />,
    );
  });

  // The address the M02 email links to: the rules are on the awards page.
  r.get('/awards/rules', (c) => c.redirect('/awards#rules', 301));

  r.get('/awards/badge-guidelines', (c) => {
    cachePublic(c, 3600);
    return render(
      c,
      {
        title: 'Award badge guidelines | NaiView',
        description: 'How NaiView award badges look, the styles and shapes, each award’s colours, and how winners may use them.',
        canonical: absUrl(c, '/awards/badge-guidelines'),
        robots: 'index, follow',
      },
      <BadgeGuidelinesPage season={nextSeason(c.var.deps.now()).label} />,
    );
  });

  // Pictures for the guidelines page only, for no real product: same-origin, so other sites can't show them as awards.
  r.get('/awards/example/:file{[a-z_]+\\.svg}', (c) => {
    const kind = AWARD_KINDS.find((k) => `${k}.svg` === c.req.param('file'));
    if (!kind) return c.notFound();
    const style = BADGE_STYLES.find(([k]) => k === c.req.query('style'))?.[0] ?? 'colour';
    const shape = BADGE_SHAPES.find(([k]) => k === c.req.query('shape'))?.[0] ?? 'arch';
    cachePublic(c, 86_400);
    c.header('Content-Type', 'image/svg+xml; charset=utf-8');
    return c.body(awardBadgeSvg({ kind, category: 'CRM software', product: 'Example product', season: nextSeason(c.var.deps.now()).label, style, shape }));
  });

  // The picture on business websites (W04). It reads no cookie and names no visitor. An award that ended, was taken
  // away or isn't announced yet draws nothing, so a copied badge can't outlive its award.
  r.get('/badge/:file{b_[0-9A-Za-z]+\\.svg}', async (c) => {
    const deps = c.var.deps;
    const code = `b_${c.req.param('file').slice(2, -4).toUpperCase()}`;
    const found = BADGE_CODE.test(code) ? await badgeCheck(deps.db, code) : null;
    const now = deps.now();
    const w = found?.win;
    const shows = w && !w.removedAt && w.announceAt <= now && now < w.shownUntil;
    const style = BADGE_STYLES.find(([k]) => k === c.req.query('style'))?.[0] ?? 'colour';
    const shape = BADGE_SHAPES.find(([k]) => k === c.req.query('shape'))?.[0] ?? 'arch';
    cachePublic(c, 3600, [EDGE_TAG.awards]);
    // Short in browsers: a taken-away award must leave visitors' screens within minutes, not hours.
    c.header('Cache-Control', 'public, max-age=300');
    c.header('Content-Type', 'image/svg+xml; charset=utf-8');
    return c.body(shows ? awardBadgeSvg({ kind: w.kind, category: found.category, product: found.product.name, season: found.season.label, style, shape }) : NO_BADGE);
  });

  // The pictures a winner posts (W06): only a live award has one.
  r.get('/badge/:file{b_[0-9A-Za-z]+-[a-z]+\\.svg}', async (c) => {
    const deps = c.var.deps;
    const [raw, size] = c.req.param('file').slice(0, -4).split('-') as [string, string];
    const code = `b_${raw.slice(2).toUpperCase()}`;
    if (size !== 'wide' && size !== 'square') return c.notFound();
    const found = BADGE_CODE.test(code) ? await badgeCheck(deps.db, code) : null;
    const now = deps.now();
    const w = found?.win;
    if (!w || w.removedAt || w.announceAt > now || now >= w.shownUntil) return c.notFound();
    cachePublic(c, 3600, [EDGE_TAG.awards]);
    c.header('Cache-Control', 'public, max-age=300');
    c.header('Content-Type', 'image/svg+xml; charset=utf-8');
    const check = `${deps.config.siteUrl.replace(/^https?:\/\//, '')}/badge/${code}`;
    return c.body(awardPostSvg({ kind: w.kind, category: found.category, product: found.product.name, season: found.season.label, count: w.count, check, size }));
  });

  // Not cached: when an award is taken away, its check page must say so at once.
  r.get('/badge/:code{b_[0-9A-Za-z]+}', async (c) => {
    const deps = c.var.deps;
    const code = `b_${c.req.param('code').slice(2).toUpperCase()}`;
    const found = BADGE_CODE.test(code) ? await badgeCheck(deps.db, code) : null;
    const now = deps.now();
    // Before the announcement a code is under embargo: it answers like one that doesn't exist.
    const shown = found && found.win.announceAt <= now ? found : null;
    return render(
      c,
      { title: 'Badge check | NaiView', description: 'Check whether a NaiView award badge is real and current.', robots: 'noindex, nofollow' },
      <BadgeCheckPage code={code} found={shown} now={now} />,
      shown ? 200 : 404,
    );
  });
}
