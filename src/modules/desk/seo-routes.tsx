/** The SEO console (G05), for admins and trust leads. It only reads: nothing here changes a page. */
import { Hono } from 'hono';
import type { AppEnv } from '../../platform/http/context';
import { renderDesk } from '../../views/desk';
import { slugMoves } from '../catalog';
import { robotsTxt, seoConsole } from '../discovery';
import { requireStaff } from '../staff';
import { SeoConsolePage } from './seo-views';
import { SEO, shell } from './shell';

const MOVES_SHOWN = 50;

export function seoRoutes() {
  const r = new Hono<AppEnv>();
  r.get('/seo', requireStaff(SEO), async (c) => {
    const deps = c.var.deps;
    const site = deps.config.siteUrl;
    // The production rules, whatever this server runs as: a test server blocks everything.
    const blocked = robotsTxt(site, true)
      .split('\n')
      .filter((l) => l.startsWith('Disallow: '))
      .map((l) => l.slice('Disallow: '.length));
    const [d, moves] = await Promise.all([seoConsole(deps), slugMoves(deps.db, MOVES_SHOWN)]);
    return renderDesk(c, 'SEO console', <SeoConsolePage d={d} moves={moves} blocked={blocked} checkedAt={deps.now()} site={site} />, { shell: await shell(c, '/seo') });
  });
  return r;
}
