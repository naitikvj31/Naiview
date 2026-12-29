/** Company security pages (Y04), and the gate that keeps people without a second step out when their team asks for one. */
import type { Hono, MiddlewareHandler } from 'hono';
import type { AppEnv, Ctx } from '../../platform/http/context';
import { type FieldError, str } from '../../platform/forms';
import { csrfToken } from '../../platform/http/middleware';
import { notFound, tooMany } from '../../views/errors';
import { render } from '../../views/render';
import { businessSecondStep, requireViewer, teammates, twoStepSince } from '../identity';
import * as repo from './repo';
import * as security from './security';
import { checkSecurityForm, type SecurityForm, type SecurityValues } from './security-rules';
import { CompanySecurityPage } from './security-views';
import * as team from './team';
import { TeamChooser } from './team-views';

const META = { robots: 'noindex, nofollow' as const, area: 'business' as const };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

const DONE: Record<string, string> = {
  saved: 'Saved. We emailed the owners.',
  same: 'Nothing changed.',
  added: 'Domain added. Add its DNS record below; we check every hour for 72 hours.',
  removed: 'Domain removed. People already on the team stay on it.',
  proved: 'Found the record. The domain is proved.',
  waiting: 'The record isn’t there yet. DNS changes can take up to 48 hours; we keep checking every hour.',
  failed: 'We couldn’t look the record up just now. Try again in a few minutes.',
};

const formOf = (v: SecurityValues): SecurityForm => ({ everyoneStep: v.everyoneStep, days: v.days ? String(v.days) : '', idle: v.idle ? String(v.idle) : '' });

/**
 * Business pages, for someone whose team asks everyone for a second step: their 7 days start on this visit, and after
 * them the business pages wait until two-step sign-in is on.
 */
export const companyStepGate: MiddlewareHandler<AppEnv> = async (c, next) => {
  const v = c.var.viewer;
  if (!v) return next();
  const deps = c.var.deps;
  const due = await security.companyStepDue(deps.db, v.id, deps.now());
  if (due.length && due.some((d) => d.due <= deps.now()) && !(await twoStepSince(deps.db, v.id))) return c.redirect('/account/two-step?need=company', 303);
  return next();
};

export function securityRoutes(r: Hono<AppEnv>) {
  async function load(c: Ctx): Promise<team.Team | null> {
    const id = c.req.param('vendorId') ?? '';
    return UUID.test(id) ? team.teamFor(c.var.deps, id, c.var.viewer!.id) : null;
  }

  const base = (t: team.Team) => `/business/security/${t.vendor.id}`;

  async function page(c: Ctx, t: team.Team, o: { form?: SecurityForm; errors?: FieldError[]; domain?: string; domainError?: string; flash?: string; refused?: string } = {}, status: 200 | 422 | 429 = 200) {
    const deps = c.var.deps;
    const [view, ownerIds] = await Promise.all([security.securityView(deps, t), repo.activeOwners(deps.db, t.vendor.id)]);
    const names = await teammates(deps, ownerIds);
    return render(
      c,
      { ...META, title: `Company security at ${t.vendor.name} | NaiView` },
      <CompanySecurityPage
        vendor={t.vendor}
        view={view}
        isOwner={t.me.role === 'owner'}
        owners={ownerIds.map((id) => names.get(id)?.name ?? 'the owner')}
        form={o.form ?? formOf(view.values)}
        errors={o.errors ?? []}
        domain={o.domain ?? ''}
        domainError={o.domainError}
        flash={o.flash}
        refused={o.refused}
        csrf={csrfToken(c)}
      />,
      status,
    );
  }

  /** The owner only, with a second step from the last 12 hours: security changes get no 7 days' grace. */
  async function owner(c: Ctx): Promise<team.Team | Response> {
    const t = await load(c);
    if (!t || t.me.role !== 'owner') return notFound(c);
    return (await businessSecondStep(c, new Date(0), base(t))) ?? t;
  }

  r.get('/business/security', requireViewer('business'), async (c) => {
    const teams = await team.teamsActive(c.var.deps, c.var.viewer!.id);
    if (teams.length === 0) return c.redirect('/business', 303);
    if (teams.length === 1) return c.redirect(`/business/security/${teams[0]!.id}`, 303);
    return render(c, { ...META, title: 'Company security | NaiView' }, <TeamChooser teams={teams} page="security" />);
  });

  r.get('/business/security/:vendorId', requireViewer('business'), async (c) => {
    const t = await load(c);
    if (!t) return notFound(c);
    return page(c, t, { flash: DONE[c.req.query('done') ?? ''] });
  });

  r.post('/business/security/:vendorId', requireViewer('business'), async (c) => {
    const t = await owner(c);
    if (t instanceof Response) return t;
    const body = await c.req.parseBody();
    const form: SecurityForm = { everyoneStep: str(body, 'everyone_step', 5) === 'yes', days: str(body, 'days', 10), idle: str(body, 'idle', 10) };
    const checked = checkSecurityForm(form);
    if (!checked.ok) return page(c, t, { form, errors: checked.errors }, 422);
    const changes = await security.saveSecurity(c.var.deps, t, checked.value);
    return c.redirect(`${base(t)}?done=${changes.length ? 'saved' : 'same'}`, 303);
  });

  r.post('/business/security/:vendorId/domains', requireViewer('business'), async (c) => {
    const t = await owner(c);
    if (t instanceof Response) return t;
    const domain = str(await c.req.parseBody(), 'domain', 300);
    const res = await security.addDomain(c.var.deps, t, domain);
    if (res.kind === 'invalid') return page(c, t, { domain, domainError: res.error }, 422);
    return c.redirect(`${base(t)}?done=added`, 303);
  });

  r.post('/business/security/:vendorId/domains/:id/remove', requireViewer('business'), async (c) => {
    const t = await owner(c);
    if (t instanceof Response) return t;
    const id = c.req.param('id');
    if (!UUID.test(id) || !(await security.removeDomain(c.var.deps, t, id))) return notFound(c);
    return c.redirect(`${base(t)}?done=removed`, 303);
  });

  r.post('/business/security/:vendorId/domains/:id/check', requireViewer('business'), async (c) => {
    const t = await owner(c);
    if (t instanceof Response) return t;
    const id = c.req.param('id');
    const res = UUID.test(id) ? await security.checkDomainNow(c.var.deps, t, id) : null;
    if (!res) return notFound(c);
    if (res.kind === 'limited') return tooMany(c, res.retryAfterSec, 'domain checks');
    return c.redirect(`${base(t)}?done=${res.failed ? 'failed' : res.state === 'proved' ? 'proved' : 'waiting'}`, 303);
  });
}
