/** Insights HTTP interface: screen K10 and its CSV. */
import { Hono } from 'hono';
import type { AppEnv, Ctx } from '../../platform/http/context';
import { notFound, StatusPage } from '../../views/errors';
import { render } from '../../views/render';
import { LinkButton } from '../../views/ui';
import { type ListingRow, listingBySlug } from '../catalog';
import { requireViewer } from '../identity';
import { searchPagesOf } from '../discovery';
import { canEditListing, roleIn } from '../vendors';
import { CSV_LINK_HOURS, insightsCsv, isPeriod, missingDetails, type PeriodKey } from './domain';
import { GettingFoundPage } from './found-views';
import { insightsOf } from './service';
import { InsightsPage } from './views';

const META = { robots: 'noindex, nofollow' as const, area: 'business' as const };
const LINK_MS = CSV_LINK_HOURS * 3_600_000;

/** The listing, when the viewer is on its team. Anyone else gets a 404, so nobody learns what exists. */
async function ownListing(c: Ctx): Promise<ListingRow | null> {
  const l = await listingBySlug(c.var.deps.db, c.req.param('slug') ?? '');
  if (!l) return null;
  return (await roleIn(c, l)) ? l : null;
}

/** Tied to the listing, the person and the period, so a forwarded or saved link stops working after a day. */
const csvValue = (l: ListingRow, userId: string, period: PeriodKey, exp: number) => `${l.id}:${userId}:${period}:${exp}`;

export function insightsRoutes() {
  const r = new Hono<AppEnv>();

  r.get('/business/listings/:slug/insights', requireViewer('business'), async (c) => {
    const q = c.req.query('period') ?? '30d';
    if (!isPeriod(q)) return notFound(c);
    const l = await ownListing(c);
    if (!l) return notFound(c);
    const deps = c.var.deps;
    const i = await insightsOf(deps, l, q);
    const exp = deps.now().getTime() + LINK_MS;
    const sig = await deps.keys.sign('insights-csv', csvValue(l, c.var.viewer!.id, q, exp));
    const csv = `/business/listings/${l.slug}/insights.csv?period=${q}&exp=${exp}&sig=${sig}`;
    return render(c, { ...META, title: `Review insights for ${l.name} | NaiView` }, <InsightsPage listing={l} i={i} csv={csv} />);
  });

  r.get('/business/listings/:slug/getting-found', requireViewer('business'), async (c) => {
    const l = await listingBySlug(c.var.deps.db, c.req.param('slug'));
    const role = l ? await roleIn(c, l) : null;
    if (!l || !role) return notFound(c);
    const found = await searchPagesOf(c.var.deps, l);
    return render(
      c,
      { ...META, title: `Getting found in search: ${l.name} | NaiView` },
      <GettingFoundPage listing={l} found={found} missing={missingDetails(l)} site={c.var.deps.config.siteUrl} canEdit={canEditListing(role)} />,
    );
  });

  r.get('/business/listings/:slug/insights.csv', requireViewer('business'), async (c) => {
    const l = await ownListing(c);
    if (!l) return notFound(c);
    const deps = c.var.deps;
    const period = c.req.query('period');
    const exp = Number(c.req.query('exp'));
    const sig = c.req.query('sig') ?? '';
    const now = deps.now().getTime();
    const good =
      isPeriod(period) && Number.isSafeInteger(exp) && exp > now && exp <= now + LINK_MS && (await deps.keys.verify('insights-csv', csvValue(l, c.var.viewer!.id, period, exp), sig));
    if (!good || !isPeriod(period)) {
      return render(
        c,
        { ...META, title: 'This download link has ended | NaiView' },
        <StatusPage
          icon="clock"
          tone="warn"
          title="This download link has ended"
          actions={<LinkButton href={`/business/listings/${l.slug}/insights`}>Back to review insights</LinkButton>}
        >
          <p class="p">CSV links work for {CSV_LINK_HOURS} hours, for the person who opened them. Download it again from the insights page.</p>
        </StatusPage>,
        410,
      );
    }
    const i = await insightsOf(deps, l, period);
    c.header('Content-Type', 'text/csv; charset=utf-8');
    c.header('Content-Disposition', `attachment; filename="naiview-insights-${l.slug}-${period}.csv"`);
    c.header('Cache-Control', 'private, no-store');
    return c.body(insightsCsv({ name: l.name, period, from: i.from, to: i.to, summary: i.now, months: i.months, sourceMonths: i.sourceMonths, invited: i.invited, funnel: i.funnel }));
  });

  return r;
}
