/** The transparency reports (M03), for anyone. A half-year's page is a 404 until its report is approved. */
import { Hono } from 'hono';
import { type AppEnv, cachePublic, EDGE_TAG } from '../../platform/http/context';
import { notFound } from '../../views/errors';
import { absUrl, render } from '../../views/render';
import { reportPath, TRANSPARENCY_PATH } from './domain';
import { publishedReport, publishedReports } from './service';
import { ReportPage, ReportsPage } from './views';

export function newsRoutes() {
  const r = new Hono<AppEnv>();

  r.get(TRANSPARENCY_PATH, async (c) => {
    const reports = await publishedReports(c.var.deps.db);
    cachePublic(c, 300, [EDGE_TAG.transparency]);
    return render(
      c,
      {
        title: 'Transparency reports: reviews checked and removed | NaiView',
        description: 'Every six months: how many reviews NaiView checked and removed and why, the fake reviews found, and the legal orders received.',
        canonical: absUrl(c, TRANSPARENCY_PATH),
        // An empty list isn't worth a search result.
        robots: reports.length ? 'index, follow' : 'noindex, follow',
      },
      <ReportsPage reports={reports} />,
    );
  });

  r.get(`${TRANSPARENCY_PATH}/:period{20[2-9][0-9]-h[12]}`, async (c) => {
    const report = await publishedReport(c.var.deps.db, c.req.param('period'));
    if (!report) return notFound(c);
    cachePublic(c, 300, [EDGE_TAG.transparency]);
    const label = report.period.label;
    return render(
      c,
      {
        title: `Transparency report: ${label} | NaiView`,
        description: `From ${label}: how many reviews NaiView checked and removed and why, the fake reviews found, and the legal orders received.`,
        canonical: absUrl(c, reportPath(report.period.id)),
        robots: 'index, follow',
      },
      <ReportPage report={report} />,
    );
  });

  return r;
}
