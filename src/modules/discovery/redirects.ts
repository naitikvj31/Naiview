/** Redirects added by hand on the SEO console (G05): a page that moved inside naiview.com answers 301 to where it went. */
import { desc, eq } from 'drizzle-orm';
import { createMiddleware } from 'hono/factory';
import { uuidv7 } from '../../platform/crypto';
import type { Db } from '../../platform/db/client';
import type { Deps } from '../../platform/deps';
import type { FieldError } from '../../platform/forms';
import type { AppEnv } from '../../platform/http/context';
import { audit } from '../../platform/store';
import { redirects } from './tables';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

/** A mistake can be taken back the same day. After that a redirect stays a year, so old links and search results keep working. */
const REDIRECT = { fixHours: 24, keepDays: 365, maxPath: 300, shown: 200 } as const;

export type RedirectRow = typeof redirects.$inferSelect;
export interface RedirectForm {
  from: string;
  to: string;
}
export const NO_REDIRECT: RedirectForm = { from: '', to: '' };

type Checked = { ok: true; value: { from: string; to: string } } | { ok: false; errors: FieldError[] };

// Spaces, quotes, angle brackets and backslashes never belong in an address we write into a Location header.
const UNSAFE = /[\s\p{Cc}\\<>"'`]/u;

/** A path on this site as a request shows it, from "/a/b" or a full address on the site. Null for anything else. */
function sitePath(input: string, site: string): { path: string; query: string; hash: string } | null {
  const s = input.trim();
  if (!s || s.length > REDIRECT.maxPath || UNSAFE.test(s)) return null;
  const origin = new URL(site).origin;
  let u: URL;
  try {
    if (/^[a-z][a-z0-9+.-]*:/i.test(s)) u = new URL(s);
    else if (s.startsWith('/') && !s.startsWith('//')) u = new URL(s, origin);
    else return null;
  } catch {
    return null;
  }
  if (u.origin !== origin || u.username || u.password) return null;
  // The same tidying canonicalPaths does, so a stored path is the one a request arrives with.
  let path = u.pathname.replace(/\/{2,}/g, '/');
  if (path.length > 1) path = path.replace(/\/+$/, '') || '/';
  if (/^\/(hi\/)?(products|categories|compare)\//.test(path.toLowerCase())) path = path.toLowerCase();
  return { path, query: u.search, hash: u.hash };
}

export function checkRedirect(f: RedirectForm, site: string): Checked {
  const errors: FieldError[] = [];
  const from = sitePath(f.from, site);
  const to = sitePath(f.to, site);
  if (!from) errors.push({ field: 'from', message: 'Enter the old address on NaiView. It starts with /, like /guides/old-page.' });
  else if (from.query || from.hash) errors.push({ field: 'from', message: 'Leave out the part from ? or #. A redirect matches the address without it.' });
  else if (from.path === '/') errors.push({ field: 'from', message: 'The home page can’t redirect.' });
  if (!to) errors.push({ field: 'to', message: 'Enter where the page went: an address on NaiView that starts with /.' });
  else if (to.hash) errors.push({ field: 'to', message: 'Leave out the part from #.' });
  if (errors.length || !from || !to) return { ok: false, errors };
  const target = to.path + to.query;
  if (target === from.path) return { ok: false, errors: [{ field: 'to', message: 'That’s the same address. Enter where the page went.' }] };
  return { ok: true, value: { from: from.path, to: target } };
}

const invalid = (field: string, message: string) => ({ kind: 'invalid' as const, errors: [{ field, message }] });

export type AddRedirectResult = { kind: 'added'; from: string; moved: number } | { kind: 'invalid'; errors: FieldError[] };

export async function addRedirect(deps: Deps, staffId: string, form: RedirectForm): Promise<AddRedirectResult> {
  const checked = checkRedirect(form, deps.config.siteUrl);
  if (!checked.ok) return { kind: 'invalid', errors: checked.errors };
  const { from, to } = checked.value;
  const now = deps.now();
  return deps.db.transaction(async (tx): Promise<AddRedirectResult> => {
    const [[same], [onward]] = await Promise.all([
      tx.select().from(redirects).where(eq(redirects.fromPath, from)).limit(1),
      tx.select().from(redirects).where(eq(redirects.fromPath, to.split('?')[0]!)).limit(1),
    ]);
    if (same) return invalid('from', `This address already redirects to ${same.toPath}.`);
    if (onward) return invalid('to', `That address redirects to ${onward.toPath}. Enter that instead, so nobody goes through two redirects.`);
    // Older redirects to the page that just moved now go straight to its new address.
    const moved = await tx.update(redirects).set({ toPath: to }).where(eq(redirects.toPath, from)).returning({ id: redirects.id });
    const added = await tx
      .insert(redirects)
      .values({ id: uuidv7(now.getTime()), fromPath: from, toPath: to, addedBy: staffId, addedAt: now })
      .onConflictDoNothing()
      .returning({ id: redirects.id });
    if (!added.length) return invalid('from', 'This address already has a redirect.');
    await audit(tx, { actorId: staffId, actorKind: 'staff', action: 'seo.redirect_added', target: from, detail: { to, moved: moved.length } }, now);
    return { kind: 'added', from, moved: moved.length };
  });
}

/** Removing is for a mistake on the day it was made, or for a redirect kept its full year. */
export function removable(r: Pick<RedirectRow, 'addedAt'>, now: Date): boolean {
  const age = now.getTime() - r.addedAt.getTime();
  return age < REDIRECT.fixHours * HOUR || age >= REDIRECT.keepDays * DAY;
}

export const keptUntil = (r: Pick<RedirectRow, 'addedAt'>): Date => new Date(r.addedAt.getTime() + REDIRECT.keepDays * DAY);

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export async function removeRedirect(deps: Deps, staffId: string, id: string): Promise<'removed' | 'kept' | 'gone'> {
  if (!UUID.test(id)) return 'gone';
  const now = deps.now();
  return deps.db.transaction(async (tx) => {
    const [r] = await tx.select().from(redirects).where(eq(redirects.id, id)).limit(1).for('update');
    if (!r) return 'gone';
    if (!removable(r, now)) return 'kept';
    await tx.delete(redirects).where(eq(redirects.id, id));
    await audit(tx, { actorId: staffId, actorKind: 'staff', action: 'seo.redirect_removed', target: r.fromPath, detail: { to: r.toPath } }, now);
    return 'removed';
  });
}

export async function listRedirects(db: Db): Promise<RedirectRow[]> {
  return db.select().from(redirects).orderBy(desc(redirects.addedAt), desc(redirects.id)).limit(REDIRECT.shown);
}

async function redirectFor(db: Db, path: string): Promise<string | undefined> {
  return (await db.select({ to: redirects.toPath }).from(redirects).where(eq(redirects.fromPath, path)).limit(1))[0]?.to;
}

/** Runs only after a page answers 404, so pages that work never wait on it. The visitor's ?… goes along unless the new address has its own. */
export const manualRedirects = createMiddleware<AppEnv>(async (c, next) => {
  await next();
  if (c.res.status !== 404 || (c.req.method !== 'GET' && c.req.method !== 'HEAD')) return;
  const url = new URL(c.req.url);
  if (url.pathname.length > REDIRECT.maxPath) return;
  const to = await redirectFor(c.var.deps.db, url.pathname);
  if (to) c.res = c.redirect(to.includes('?') ? to : to + url.search, 301);
});
