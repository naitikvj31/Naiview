/** Businesses and plans (A07). Admins and sales: people who decide reviews never see who pays (section 6). */
import { Hono } from 'hono';
import type { AppEnv } from '../../platform/http/context';
import { tidyText } from '../../platform/text';
import { renderDesk } from '../../views/desk';
import { notFound } from '../../views/errors';
import { accountOf, countryName, invoicesOf, limitsOf, planLines, selling } from '../billing';
import { productCounts } from '../catalog';
import { monthUse } from '../invites';
import { requireStaff, SALES_ROLES } from '../staff';
import { businessBrief, businessBriefs, findBusinesses, seatsUsed } from '../vendors';
import { type AccountRow, AccountPage, AccountsPage } from './accounts-views';
import { ACCOUNTS, BILLING_DESK, shell } from './shell';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export function accountRoutes() {
  const r = new Hono<AppEnv>();
  const only = requireStaff(ACCOUNTS);

  r.get('/businesses', only, async (c) => {
    const deps = c.var.deps;
    const q = tidyText(c.req.query('q') ?? '').slice(0, 100);
    let rows: AccountRow[];
    if (q) {
      const found = await findBusinesses(deps.db, q);
      const lines = new Map((await planLines(deps.db, found.map((b) => b.id))).map((l) => [l.vendorId, l]));
      rows = found.map((b) => ({ business: b, line: lines.get(b.id) ?? null, products: 0 }));
    } else {
      const lines = await planLines(deps.db);
      const briefs = await businessBriefs(deps.db, lines.map((l) => l.vendorId));
      rows = lines.flatMap((l) => {
        const business = briefs.get(l.vendorId);
        return business ? [{ business, line: l, products: 0 }] : [];
      });
    }
    const counts = await productCounts(deps.db, rows.map((x) => x.business.id));
    for (const x of rows) x.products = counts.get(x.business.id) ?? 0;
    return renderDesk(c, 'Businesses and plans', <AccountsPage q={q} rows={rows} open={!!selling(deps)} now={deps.now()} />, { shell: await shell(c, '/businesses') });
  });

  r.get('/businesses/:id', only, async (c) => {
    const deps = c.var.deps;
    const id = c.req.param('id');
    const business = UUID.test(id) ? await businessBrief(deps.db, id) : null;
    if (!business) return notFound(c);
    const role = c.var.staff!.role!;
    const now = deps.now();
    const [account, counts, seats, limits, invites, invoices] = await Promise.all([
      accountOf(deps.db, id, now),
      productCounts(deps.db, [id]),
      seatsUsed(deps.db, id, now),
      limitsOf(deps, id),
      monthUse(deps, id, now),
      BILLING_DESK.includes(role) ? invoicesOf(deps.db, id) : null,
    ]);
    return renderDesk(
      c,
      business.name,
      <AccountPage
        a={{
          business,
          country: countryName(business.country),
          line: account.line,
          details: account.details,
          paidCents: account.paidCents,
          products: counts.get(id) ?? 0,
          seats: { used: seats, limit: limits.seats },
          invites: { used: invites.used, limit: invites.limit },
          invoices,
          selling: SALES_ROLES.includes(role),
        }}
        now={now}
      />,
      { shell: await shell(c, '/businesses') },
    );
  });

  return r;
}
