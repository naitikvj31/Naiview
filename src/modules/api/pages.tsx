/** API keys for a business (D01), and the public developer page with every endpoint and error (Q04). */
import { Hono } from 'hono';
import type { FieldError } from '../../platform/forms';
import { str } from '../../platform/forms';
import { type AppEnv, cachePublic, type Ctx } from '../../platform/http/context';
import { csrfToken } from '../../platform/http/middleware';
import { notFound } from '../../views/errors';
import { absUrl, render } from '../../views/render';
import { listingsOfVendor } from '../catalog';
import { requireViewer } from '../identity';
import { businessesOf, canManageTeam, stepAlways, teamFor, teamMembers } from '../vendors';
import { API, checkKeyForm, type KeyForm } from './domain';
import * as keys from './keys';
import { openApi } from './openapi';
import { SCOPES } from './tables';
import { DevelopersPage, KeysPage, PickBusinessPage } from './views';

const META = { robots: 'noindex, nofollow' as const, area: 'business' as const };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const BLANK: KeyForm = { name: '', scopes: [] };

export function apiPages() {
  const r = new Hono<AppEnv>();
  const biz = requireViewer('business');

  /** The business, for its owners and admins. Anyone else gets a 404. */
  async function load(c: Ctx) {
    const id = c.req.param('vendorId') ?? '';
    const t = UUID.test(id) ? await teamFor(c.var.deps, id, c.var.viewer!.id) : null;
    return t && canManageTeam(t.me.role) ? { vendor: t.vendor, base: `/business/api/${id}`, by: { vendorId: id, userId: t.me.id } } : null;
  }
  type Team = NonNullable<Awaited<ReturnType<typeof load>>>;

  async function page(c: Ctx, t: Team, o: { form?: KeyForm; errors?: FieldError[]; made?: { name: string; key: string }; flash?: string; refused?: string } = {}, status: 200 | 422 = 200) {
    const { deps } = c.var;
    const [rows, listings, team] = await Promise.all([keys.keysOf(deps.db, t.vendor.id), listingsOfVendor(deps.db, t.vendor.id), teamMembers(deps, t.vendor.id)]);
    return render(
      c,
      { ...META, title: `API keys for ${t.vendor.name} | NaiView` },
      <KeysPage business={t.vendor.name} base={t.base} rows={rows} listings={listings.filter((l) => l.state === 'claimed')} team={new Map(team.map((m) => [m.id, m.name]))} now={deps.now()} siteUrl={deps.config.siteUrl} form={o.form ?? BLANK} errors={o.errors ?? []} made={o.made} flash={o.flash} refused={o.refused} csrf={csrfToken(c)} />,
      status,
    );
  }

  r.get('/business/api', biz, async (c) => {
    const mine = await businessesOf(c.var.deps, c.var.viewer!.id);
    if (!mine.length) return c.redirect('/business', 303);
    if (mine.length === 1) return c.redirect(`/business/api/${mine[0]!.vendorId}`, 303);
    return render(c, { ...META, title: 'Choose a business for API keys | NaiView' }, <PickBusinessPage businesses={mine} />);
  });

  r.get('/business/api/:vendorId', biz, async (c) => {
    const t = await load(c);
    return t ? page(c, t, { flash: c.req.query('done') === 'stopped' ? 'Key stopped. Calls with it are refused now.' : undefined }) : notFound(c);
  });

  // A key is in the answer that makes it and nowhere else, so there is no address to come back to for it.
  r.post('/business/api/:vendorId', biz, async (c) => {
    const t = await load(c);
    if (!t) return notFound(c);
    const stop = await stepAlways(c, t.base);
    if (stop) return stop;
    const body = await c.req.parseBody({ all: true });
    const form: KeyForm = { name: str(body, 'name', 200), scopes: [body.scopes ?? []].flat().filter((v): v is string => typeof v === 'string').slice(0, SCOPES.length) };
    const checked = checkKeyForm(form);
    if (!checked.ok) return page(c, t, { form, errors: checked.errors }, 422);
    const made = await keys.makeKey(c.var.deps, t.by, checked.name, checked.scopes);
    if (made.kind === 'taken') return page(c, t, { form, errors: [{ field: 'name', message: `You have a key named ${checked.name}. Give this one another name.` }] }, 422);
    if (made.kind === 'full') return page(c, t, { form, refused: `You have ${API.keysPerBusiness} keys, the most a business can have. Stop one to make another.` }, 422);
    return page(c, t, { made: { name: checked.name, key: made.key }, flash: 'Key made.' });
  });

  r.post('/business/api/:vendorId/keys/:id/replace', biz, async (c) => {
    const t = await load(c);
    const id = c.req.param('id');
    if (!t || !UUID.test(id)) return notFound(c);
    const stop = await stepAlways(c, t.base);
    if (stop) return stop;
    const res = await keys.replaceKey(c.var.deps, t.by, id);
    return res ? page(c, t, { made: res, flash: `Key replaced. The old one works for ${API.overlapHours} more hours.` }) : notFound(c);
  });

  // Stopping only takes access away, so it never waits for a second step.
  r.post('/business/api/:vendorId/keys/:id/stop', biz, async (c) => {
    const t = await load(c);
    const id = c.req.param('id');
    if (!t || !UUID.test(id) || !(await keys.stopKey(c.var.deps, t.by, id))) return notFound(c);
    return c.redirect(`${t.base}?done=stopped`, 303);
  });

  r.get('/developers', (c) => {
    cachePublic(c, 3600);
    return render(
      c,
      {
        title: 'NaiView API for businesses: keys and endpoints | NaiView',
        description: 'Read your NaiView reviews and leads, send review invites and report conversions from your own system. Endpoints, errors, limits and webhooks.',
        canonical: absUrl(c, '/developers'),
        robots: 'index, follow',
        area: 'business',
      },
      <DevelopersPage siteUrl={c.var.deps.config.siteUrl} />,
    );
  });

  r.get('/developers/openapi.json', (c) => {
    cachePublic(c, 3600);
    c.header('X-Robots-Tag', 'noindex');
    return c.json(openApi(c.var.deps.config.siteUrl));
  });

  return r;
}
