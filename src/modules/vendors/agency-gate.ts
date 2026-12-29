/**
 * The one place that decides what an agency person may open (C05). Every page for one business, found by its :slug or
 * :vendorId, passes here first. Someone at an agency that works for the business, and not on its own team, gets a 404
 * unless the page is named in AGENCY_ROUTES for a task they hold. A page added later is shut to them until it is named.
 */
import type { MiddlewareHandler } from 'hono';
import { matchedRoutes } from 'hono/route';
import { actAs, type Acting } from '../../platform/acting';
import type { AppEnv, Ctx } from '../../platform/http/context';
import { audit } from '../../platform/store';
import { notFound } from '../../views/errors';
import { type ListingRow, listingBySlug } from '../catalog';
import { accessTo, holdAccess, seatOf } from './agency';
import { AGENCY_ROUTES, opensFor } from './agency-domain';
import type { VendorRole } from './domain';
import { membership } from './repo';
import { roleFor } from './service';
import { stepAlways } from './step-up';

const DASHBOARD = 'GET /business/listings/:slug';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** Where the agency's access was found good for this request; only the gate below fills it. */
const lent = new WeakMap<Ctx, string>();

/** The business a page is for, or null when it isn't one business's page. */
async function businessOf(c: Ctx, pattern: string): Promise<{ vendorId: string; listing: ListingRow | null } | null> {
  const at = c.req.path.split('/');
  if (pattern.startsWith('/business/listings/:slug')) {
    const listing = await listingBySlug(c.var.deps.db, at[3] ?? '');
    return listing?.vendorId && listing.state !== 'draft' ? { vendorId: listing.vendorId, listing } : null;
  }
  const i = pattern.split('/').indexOf(':vendorId');
  const vendorId = i > 0 ? at[i] : undefined;
  return vendorId && UUID.test(vendorId) ? { vendorId, listing: null } : null;
}

/** Runs before every business page. Everyone at no agency, and the business's own team, pass straight through. */
export const agencyGate: MiddlewareHandler<AppEnv> = async (c, next) => {
  const v = c.var.viewer;
  if (v?.state !== 'active') return next();
  const route = matchedRoutes(c).find((r) => r.method !== 'ALL');
  if (!route) return next();
  const name = `${route.method} ${route.path}`;
  const { deps } = c.var;
  const seat = await seatOf(deps.db, v);
  if (seat?.status !== 'active') return next();
  const biz = await businessOf(c, route.path);
  if (!biz) return next();
  if ((await membership(deps.db, biz.vendorId, v.id))?.status === 'active') return next();
  const access = await accessTo(deps.db, seat, biz.vendorId, deps.now());
  if (!access) return next();
  const client = `/business/agency/clients/${access.id}`;
  // The dashboard shows buyers' requests and the team's own work, so an agency gets its page for this client instead.
  if (name === DASHBOARD) return c.redirect(client, 303);
  const task = AGENCY_ROUTES[name];
  const listing = biz.listing;
  if (!task || !access.tasks.includes(task) || !listing) return notFound(c);
  const url = new URL(c.req.url);
  const step = await stepAlways(c, c.req.method === 'GET' ? url.pathname + url.search : client);
  if (step) return step;

  lent.set(c, biz.vendorId);
  const acting: Acting = {
    userId: v.id,
    detail: { agencyAccess: access.id, agencyListing: listing.id },
    stillAllowed: (tx) => holdAccess(tx, access, v.id, task, deps.now()),
    mayOpen: (path) => opensFor(access.tasks, path),
    logged: false,
  };
  await actAs(acting, async () => {
    await next();
    // Whatever a service didn't log itself is logged here, so the client's log misses nothing the agency did.
    const did = c.req.method === 'POST' ? c.res.status < 400 : name.endsWith('.csv') && c.res.status === 200;
    if (did && !acting.logged) {
      await deps.db.transaction((tx) => audit(tx, { actorId: v.id, actorKind: 'user', action: 'agency.used', target: `listing:${listing.id}`, detail: { route: name } }, deps.now()));
    }
  });
};

/** The viewer's role on this listing, counting an agency's access on the pages it holds a task for. */
export async function roleIn(c: Ctx, l: ListingRow): Promise<VendorRole | null> {
  const own = await roleFor(c.var.deps, c.var.viewer!.id, l);
  // An editor's pages, never more: who owns the business or runs its team is always read from its own team.
  return own ?? (l.vendorId && lent.get(c) === l.vendorId ? 'editor' : null);
}
