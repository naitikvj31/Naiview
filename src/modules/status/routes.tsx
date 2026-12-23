/** Status HTTP interface (Q03): the page and its feed, for anyone. */
import { Hono } from 'hono';
import { type AppEnv, cachePublic, EDGE_TAG, readerZone } from '../../platform/http/context';
import { inZone, isZone } from '../../platform/zone';
import { absUrl, render } from '../../views/render';
import { loadStatus, recentUpdates } from './service';
import { FEED, PATH, StatusPage, updateLabel } from './views';

const ESC: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' };
const esc = (s: string) => s.replace(/[&<>"']/g, (m) => ESC[m]!);

export function statusRoutes() {
  const r = new Hono<AppEnv>();

  // Fresh on every visit and in the reader's own time zone, so it isn't cached.
  r.get(PATH, async (c) => {
    const asked = c.req.query('tz');
    const picked = isZone(asked);
    const zone = picked ? asked : readerZone(c).zone;
    const data = await loadStatus(c.var.deps);
    const now = c.var.deps.now();
    return inZone(zone, () =>
      render(
        c,
        {
          title: 'NaiView status: is NaiView working? | NaiView',
          description: 'Whether NaiView is working right now, each part’s last 90 days, planned maintenance and past incidents.',
          canonical: absUrl(c, PATH),
          robots: Object.keys(c.req.query()).length ? 'noindex, follow' : 'index, follow',
        },
        <StatusPage data={data} now={now} zone={zone} picked={picked} />,
      ),
    );
  });

  // The same for everyone and in UTC, so the edge keeps it; each post clears it.
  r.get(FEED, async (c) => {
    const site = c.var.deps.config.siteUrl;
    const items = await recentUpdates(c.var.deps);
    const updated = (items[0]?.at ?? new Date(Date.UTC(2026, 11, 1))).toISOString();
    const entries = items
      .map(
        (u) =>
          `<entry><title>${esc(`${u.title}: ${updateLabel(u.state)}`)}</title><link href="${site}${PATH}"/><id>urn:uuid:${u.id}</id><updated>${u.at.toISOString()}</updated><content type="text">${esc(u.body)}</content></entry>`,
      )
      .join('');
    c.header('Content-Type', 'application/atom+xml; charset=utf-8');
    cachePublic(c, 300, [EDGE_TAG.status]);
    return c.body(
      `<?xml version="1.0" encoding="utf-8"?><feed xmlns="http://www.w3.org/2005/Atom"><title>NaiView status</title><link href="${site}${PATH}"/><link rel="self" href="${site}${FEED}"/><id>${site}${PATH}</id><updated>${updated}</updated><author><name>NaiView</name></author>${entries}</feed>`,
    );
  });

  return r;
}
