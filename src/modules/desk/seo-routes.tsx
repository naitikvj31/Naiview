/** The SEO console (G05), for admins and trust leads. It reads, except for redirects added by hand. */
import { Hono } from 'hono';
import { type FieldError, str } from '../../platform/forms';
import type { AppEnv, Ctx } from '../../platform/http/context';
import { csrfToken } from '../../platform/http/middleware';
import { renderDesk } from '../../views/desk';
import { slugMoves } from '../catalog';
import { addRedirect, keptUntil, listRedirects, NO_REDIRECT, type RedirectForm, removable, removeRedirect, robotsTxt, seoConsole } from '../discovery';
import { namesOf, requireStaff } from '../staff';
import { SeoConsolePage } from './seo-views';
import { SEO, shell } from './shell';

const MOVES_SHOWN = 50;

const DONE: Record<string, string> = {
  added: 'Redirect added. Open the old address once to check where it lands.',
  moved: 'Redirect added. Older redirects to that address now go straight to the new one.',
  removed: 'Redirect removed.',
  kept: 'That redirect stays a year from the day it was added, so it can’t be removed yet.',
  gone: 'That redirect was already removed.',
};

export function seoRoutes() {
  const r = new Hono<AppEnv>();
  const only = requireStaff(SEO);

  async function page(c: Ctx, o: { form?: RedirectForm; errors?: FieldError[] } = {}) {
    const deps = c.var.deps;
    const site = deps.config.siteUrl;
    const now = deps.now();
    // The production rules, whatever this server runs as: a test server blocks everything.
    const blocked = robotsTxt(site, true, deps.config.hindi)
      .split('\n')
      .filter((l) => l.startsWith('Disallow: '))
      .map((l) => l.slice('Disallow: '.length));
    const [d, moves, rows] = await Promise.all([seoConsole(deps), slugMoves(deps.db, MOVES_SHOWN), listRedirects(deps.db)]);
    const names = await namesOf(deps, [...new Set(rows.map((x) => x.addedBy))]);
    const redirects = rows.map((x) => ({ id: x.id, from: x.fromPath, to: x.toPath, by: names.get(x.addedBy) ?? 'a former team member', at: x.addedAt, removable: removable(x, now), keptUntil: keptUntil(x) }));
    const errors = o.errors ?? [];
    return renderDesk(
      c,
      'SEO console',
      <SeoConsolePage d={d} moves={moves} redirects={redirects} blocked={blocked} checkedAt={now} site={site} hindi={deps.config.hindi} csrf={csrfToken(c)} form={o.form ?? NO_REDIRECT} errors={errors} done={DONE[c.req.query('done') ?? '']} />,
      { shell: await shell(c, '/seo'), status: errors.length ? 422 : 200 },
    );
  }

  r.get('/seo', only, (c) => page(c));

  r.post('/seo/redirects', only, async (c) => {
    const body = await c.req.parseBody();
    const form = { from: str(body, 'from', 1000), to: str(body, 'to', 1000) };
    const res = await addRedirect(c.var.deps, c.var.staff!.memberId, form);
    if (res.kind === 'invalid') return page(c, { form, errors: res.errors });
    return c.redirect(`/seo?done=${res.moved ? 'moved' : 'added'}#redirects`, 303);
  });

  r.post('/seo/redirects/:id/remove', only, async (c) => {
    const res = await removeRedirect(c.var.deps, c.var.staff!.memberId, c.req.param('id'));
    return c.redirect(`/seo?done=${res}#redirects`, 303);
  });

  return r;
}
