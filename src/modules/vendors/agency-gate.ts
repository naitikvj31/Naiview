/**
 * The one place that decides what an agency person may open (C05). `roleFor` knows only a business's own team, so every
 * business page refuses an agency by itself. A page opens to one only when it is named in AGENCY_ROUTES for a task they
 * hold and it asks `roleIn` instead.
 */
import type { MiddlewareHandler } from 'hono';
import { matchedRoutes } from 'hono/route';
import { actAs, type Acting } from '../../platform/acting';
import type { AppEnv, Ctx } from '../../platform/http/context';
import { audit } from '../../platform/store';
import { type ListingRow, listingBySlug } from '../catalog';
import { accessTo, holdAccess, seatOf } from './agency';
import { AGENCY_ROUTES, opensFor } from './agency-domain';
import type { VendorRole } from './domain';
import { roleFor } from './service';
import { stepAlways } from './step-up';

const DASHBOARD = 'GET /business/listings/:slug';

/** Where the agency's access was found good for this request; only the gate below fills it. */
const lent = new WeakMap<Ctx, string>();

/** Runs before every business page. Someone on the business's own team, and everyone at no agency, passes straight through. */
export const agencyGate: MiddlewareHandler<AppEnv> = async (c, next) => {
  const v = c.var.viewer;
  if (v?.state !== 'active') return next();
  const route = matchedRoutes(c).find((r) => r.method !== 'ALL');
  const name = route ? `${route.method} ${route.path}` : '';
  const task = AGENCY_ROUTES[name];
  if (!task && name !== DASHBOARD) return next();
  const { deps } = c.var;
  const seat = await seatOf(deps.db, v);
  if (seat?.status !== 'active') return next();
  const listing = await listingBySlug(deps.db, c.req.path.split('/')[3] ?? '');
  if (!listing?.vendorId || listing.state === 'draft' || (await roleFor(deps, v.id, listing))) return next();
  const access = await accessTo(deps.db, seat, listing.vendorId, deps.now());
  if (!access) return next();
  const client = `/business/agency/clients/${access.id}`;
  // The dashboard shows buyers' requests and the team's own work, so an agency gets its page for this client instead.
  if (!task) return c.redirect(client, 303);
  if (!access.tasks.includes(task)) return next();
  const url = new URL(c.req.url);
  const step = await stepAlways(c, c.req.method === 'GET' ? url.pathname + url.search : client);
  if (step) return step;

  lent.set(c, listing.vendorId);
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
