/** Shortlists HTTP interface: screen B15. Public pages link here with ?add=, so saving needs the member's own form. */
import { Hono } from 'hono';
import { str } from '../../platform/forms';
import type { AppEnv, Ctx } from '../../platform/http/context';
import { csrfToken } from '../../platform/http/middleware';
import { render } from '../../views/render';
import { isListed, listingBySlug } from '../catalog';
import { priceFrom, statsFor, toRanked } from '../discovery';
import { requireViewer } from '../identity';
import { checkNote, MSG } from './domain';
import * as svc from './service';
import { SuggestionsPage } from './suggestion-views';
import { type Row, ShortlistPage } from './views';

const META = { title: 'Your shortlist | NaiView', robots: 'noindex, nofollow' as const, tab: 'account' as const };
const BASE = '/account/shortlist';
const SLUG = /^[a-z0-9-]{1,80}$/;

const DONE: Record<string, string> = {
  added: 'Saved to your shortlist.',
  note: 'Note saved.',
  cleared: 'Your shortlist is deleted.',
};

type Status = 200 | 404 | 422 | 429;

async function page(c: Ctx, o: { flash?: string; error?: string; noteError?: { slug: string; text: string; message: string } } = {}, status: Status = 200) {
  const deps = c.var.deps;
  const saved = await svc.savedBy(deps.db, c.var.viewer!.id);
  const stats = await statsFor(deps.db, saved.map((s) => s.listing.id));
  const rows: Row[] = saved.map((s) => {
    const r = toRanked(s.listing, stats.get(s.listing.id));
    return { listing: s.listing, note: s.note, avg: r.avg, count: r.count, price: priceFrom(s.listing.pricing?.plans), listed: isListed(s.listing) };
  });
  const want = c.req.query('add');
  const addListing = want && SLUG.test(want) ? await listingBySlug(deps.db, want) : undefined;
  const add = addListing && isListed(addListing) ? { listing: addListing, already: saved.some((s) => s.listing.id === addListing.id) } : undefined;
  const gone = c.req.query('removed');
  const removed = gone && SLUG.test(gone) ? await listingBySlug(deps.db, gone) : undefined;
  return render(
    c,
    META,
    <ShortlistPage rows={rows} csrf={csrfToken(c)} add={add} removed={removed} flash={o.flash ?? DONE[c.req.query('done') ?? '']} error={o.error} noteError={o.noteError} />,
    status,
  );
}

const SUGGEST = '/account/suggestions';

async function suggestions(c: Ctx, o: { error?: string } = {}, status: Status = 200) {
  const deps = c.var.deps;
  const items = await svc.suggestionsFor(deps.db, c.var.viewer!);
  const want = c.req.query('hidden');
  const gone = want && SLUG.test(want) ? await listingBySlug(deps.db, want) : undefined;
  const flash = c.req.query('done') === 'back' ? 'It’s back in your suggestions.' : undefined;
  return render(
    c,
    { ...META, title: 'Suggestions for you | NaiView' },
    <SuggestionsPage items={items} hidden={gone ? { slug: gone.slug, name: gone.name } : undefined} flash={flash} error={o.error} csrf={csrfToken(c)} />,
    status,
  );
}

/** The listing named in the form, if a member may save it. */
async function formListing(c: Ctx) {
  const slug = str(await c.req.parseBody(), 'slug', 80);
  const l = SLUG.test(slug) ? await listingBySlug(c.var.deps.db, slug) : undefined;
  return l ?? null;
}

export function shortlistRoutes() {
  const r = new Hono<AppEnv>();

  r.get(BASE, requireViewer(), (c) => page(c));

  r.post(`${BASE}/add`, requireViewer(), async (c) => {
    const l = await formListing(c);
    if (!l || !isListed(l)) return page(c, { error: 'That product isn’t listed on NaiView.' }, 404);
    const result = await svc.save(c.var.deps, c.var.viewer!.id, l.id);
    if (result === 'full') return page(c, { error: MSG.full }, 422);
    if (result === 'busy') return page(c, { error: MSG.busy }, 429);
    return c.redirect(`${BASE}?done=added#s-${l.slug}`, 303);
  });

  r.post(`${BASE}/remove`, requireViewer(), async (c) => {
    const l = await formListing(c);
    if (!l) return c.redirect(BASE, 303);
    const result = await svc.drop(c.var.deps, c.var.viewer!.id, l.id);
    if (result === 'busy') return page(c, { error: MSG.busy }, 429);
    return c.redirect(result ? `${BASE}?removed=${l.slug}` : BASE, 303);
  });

  r.post(`${BASE}/note`, requireViewer(), async (c) => {
    const body = await c.req.parseBody();
    const slug = str(body, 'slug', 80);
    const text = str(body, 'note', 2000);
    const l = SLUG.test(slug) ? await listingBySlug(c.var.deps.db, slug) : undefined;
    if (!l) return c.redirect(BASE, 303);
    const checked = checkNote(text);
    if (!checked.ok) return page(c, { noteError: { slug: l.slug, text, message: checked.message } }, 422);
    const result = await svc.writeNote(c.var.deps, c.var.viewer!.id, l.id, checked.note);
    if (result === 'busy') return page(c, { error: MSG.busy }, 429);
    return c.redirect(result ? `${BASE}?done=note#s-${l.slug}` : BASE, 303);
  });

  r.post(`${BASE}/clear`, requireViewer(), async (c) => {
    await svc.dropAll(c.var.deps, c.var.viewer!.id);
    return c.redirect(`${BASE}?done=cleared`, 303);
  });

  // ---- Suggestions for you (K06) ------------------------------------------------------------------------

  r.get(SUGGEST, requireViewer(), (c) => suggestions(c));

  r.post(`${SUGGEST}/:slug/:act{hide|show}`, requireViewer(), async (c) => {
    const slug = c.req.param('slug');
    const l = SLUG.test(slug) ? await listingBySlug(c.var.deps.db, slug) : undefined;
    if (!l) return c.redirect(SUGGEST, 303);
    const hide = c.req.param('act') === 'hide';
    const result = await (hide ? svc.hideSuggestion : svc.showSuggestion)(c.var.deps, c.var.viewer!.id, l.id);
    if (result === 'busy') return suggestions(c, { error: MSG.busy }, 429);
    return c.redirect(hide ? `${SUGGEST}?hidden=${l.slug}` : `${SUGGEST}?done=back`, 303);
  });

  return r;
}
