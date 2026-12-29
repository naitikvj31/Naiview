/** Automations over HTTP: the business's pages, and the address its own system sends orders to. */
import { type Context, Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { bool, type FieldError, str } from '../../platform/forms';
import { type AppEnv, clientIp, type Ctx, ipPrefix } from '../../platform/http/context';
import { csrfToken } from '../../platform/http/middleware';
import { currentZone } from '../../platform/zone';
import { notFound } from '../../views/errors';
import { render } from '../../views/render';
import { type ListingRow, listingBySlug } from '../catalog';
import { limitsOf } from '../billing';
import { requireViewer } from '../identity';
import { canEditListing, canManageTeam, ROLE_NAMES, roleFor, stepAlways, teamMembers, type VendorRole } from '../vendors';
import * as connect from './connect';
import { asForm, AUTO, type AutoForm, blankForm, checkForm, RECIPES } from './domain';
import { takeOrder } from './intake';
import { type AutomationRow, retryRun, runsThisMonth, specOf } from './runs';
import * as svc from './service';
import { type RunState, type Trigger, TRIGGERS } from './tables';
import { baseOf, ConnectPage, FormPage, fullText, ListPage, LogPage, RecipesPage, RunPage } from './views';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const ID = ':id{[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}}';
const ROOT = '/business/listings/:slug/automations';

const FLASH: Record<string, string> = {
  created: 'Saved and turned on.',
  saved: 'Changes saved.',
  on: 'Turned on.',
  off: 'Turned off. Anything waiting was cancelled.',
  deleted: 'Deleted. Its past runs stay in the log.',
  retry: 'It’s back in line and runs within a few minutes.',
  address: 'Address saved.',
  paused: 'Webhook paused.',
  resumed: 'Webhook resumed. Failed runs can be tried again from the run log.',
  removed: 'Webhook removed. Its secret is gone too.',
  stopped: 'Order key stopped. Orders sent with it are refused now.',
};

interface Team {
  listing: ListingRow;
  role: VendorRole;
  canEdit: boolean;
  by: connect.By;
}
type Status = 200 | 422 | 429;

const isTrigger = (v: string | undefined): v is Trigger => TRIGGERS.includes(v as Trigger);
const isState = (v: string | undefined): v is RunState => ['waiting', 'done', 'failed', 'skipped'].includes(v ?? '');

export function automationRoutes() {
  const r = new Hono<AppEnv>();

  /** The page and the viewer's place on its team. Anyone else gets a 404. */
  async function load(c: Ctx): Promise<Team | null> {
    const l = await listingBySlug(c.var.deps.db, c.req.param('slug') ?? '');
    if (!l?.vendorId || l.state !== 'claimed') return null;
    const role = await roleFor(c.var.deps, c.var.viewer!.id, l);
    return role ? { listing: l, role, canEdit: canManageTeam(role), by: { listing: l, userId: c.var.viewer!.id } } : null;
  }
  const editor = async (c: Ctx) => {
    const t = await load(c);
    return t?.canEdit ? t : null;
  };
  const meta = (t: Team, title: string) => ({ robots: 'noindex, nofollow' as const, title: `${title} for ${t.listing.name} | NaiView`, area: 'business' as const });
  const done = (c: Ctx) => FLASH[c.req.query('done') ?? ''];
  const biz = requireViewer('business');

  // ---- T01 --------------------------------------------------------------------------------------------------

  async function listPage(c: Ctx, t: Team, refused?: string, status: Status = 200) {
    const { db, now } = c.var.deps;
    const vendorId = t.listing.vendorId!;
    const [rows, last, total, month, hook, orderKey, limits] = await Promise.all([
      svc.automationsOf(db, t.listing), svc.lastRuns(db, t.listing), svc.automationCount(db, vendorId), runsThisMonth(db, vendorId, now()), connect.hookFor(db, t.listing), connect.keyFor(db, t.listing), limitsOf(c.var.deps, vendorId),
    ]);
    return render(c, meta(t, 'Automations'), <ListPage listing={t.listing} canEdit={t.canEdit} rows={rows} last={last} total={total} most={limits.automations} month={{ ...month, most: limits.runsPerMonth }} hook={hook} orderKey={orderKey} flash={refused ? undefined : done(c)} refused={refused} csrf={csrfToken(c)} />, status);
  }

  r.get(ROOT, biz, async (c) => {
    const t = await load(c);
    return t ? listPage(c, t) : notFound(c);
  });

  r.post(`${ROOT}/${ID}/:turn{on|off}`, biz, async (c) => {
    const t = await editor(c);
    const on = c.req.param('turn') === 'on';
    if (!t) return notFound(c);
    const id = c.req.param('id');
    if (!(await svc.automationById(c.var.deps.db, t.listing, id))) return notFound(c);
    if (!(await svc.turnAutomation(c.var.deps, t.by, id, on))) return listPage(c, t, 'This automation breaks a rule now. Edit it, then turn it on.', 422);
    return c.redirect(`${baseOf(t.listing)}?done=${on ? 'on' : 'off'}`, 303);
  });

  r.post(`${ROOT}/${ID}/delete`, biz, async (c) => {
    const t = await editor(c);
    if (!t || !(await svc.deleteAutomation(c.var.deps, t.by, c.req.param('id')))) return notFound(c);
    return c.redirect(`${baseOf(t.listing)}?done=deleted`, 303);
  });

  // ---- T03 --------------------------------------------------------------------------------------------------

  r.get(`${ROOT}/recipes`, biz, async (c) => {
    const t = await editor(c);
    if (!t) return notFound(c);
    const [n, { automations: most }] = await Promise.all([svc.automationCount(c.var.deps.db, t.listing.vendorId!), limitsOf(c.var.deps, t.listing.vendorId!)]);
    return render(c, meta(t, 'Automation recipes'), <RecipesPage listing={t.listing} most={n >= most ? most : null} />);
  });

  // ---- T02 --------------------------------------------------------------------------------------------------

  async function formPage(c: Ctx, t: Team, o: { automation: AutomationRow | null; form: AutoForm; errors?: FieldError[]; refused?: string }, status: Status = 200) {
    const { deps } = c.var;
    const [team, hook, orderKey] = await Promise.all([teamMembers(deps, t.listing.vendorId!), connect.hookFor(deps.db, t.listing), connect.keyFor(deps.db, t.listing)]);
    return render(
      c,
      meta(t, o.automation ? 'Edit automation' : 'New automation'),
      <FormPage
        listing={t.listing}
        automation={o.automation}
        form={o.form}
        errors={o.errors ?? []}
        refused={o.refused}
        team={team.map((m) => ({ ...m, role: ROLE_NAMES[m.role] }))}
        zone={o.automation?.zone ?? currentZone()}
        hook={hook}
        orderKey={orderKey}
        flash={o.errors ? undefined : done(c)}
        csrf={csrfToken(c)}
      />,
      status,
    );
  }

  async function readForm(c: Ctx, trigger: Trigger): Promise<AutoForm> {
    const b = await c.req.parseBody({ all: true });
    // A field sent once is text, and more than once a list.
    const many = (name: string) => [b[name] ?? []].flat().filter((v): v is string => typeof v === 'string').map((v) => v.slice(0, 40)).slice(0, 60);
    const one = Object.fromEntries(Object.entries(b).map(([k, v]) => [k, Array.isArray(v) ? v[0]! : v]));
    return {
      name: str(one, 'name', 100), trigger, stars: many('stars'), days: str(one, 'days', 5), weekday: str(one, 'weekday', 2), hour: str(one, 'hour', 2),
      minValue: str(one, 'min_value', 16), currency: str(one, 'currency', 5), product: str(one, 'product', 200), country: str(one, 'country', 5),
      wait: str(one, 'wait', 5), waitUnit: str(one, 'wait_unit', 5), actions: many('actions'), to: many('to'),
      everyone: bool(one, 'everyone'), permission: bool(one, 'permission'), noReward: bool(one, 'no_reward'),
    };
  }

  r.get(`${ROOT}/new`, biz, async (c) => {
    const t = await editor(c);
    if (!t) return notFound(c);
    const recipe = RECIPES.find((x) => x.key === c.req.query('recipe'));
    const when = c.req.query('when');
    if (!recipe && !isTrigger(when)) return c.redirect(`${baseOf(t.listing)}/recipes`, 303);
    const form = recipe ? recipe.form : blankForm(when as Trigger);
    // The person setting it up is the likeliest reader.
    return formPage(c, t, { automation: null, form: form.actions.includes('email') ? { ...form, to: [t.by.userId] } : form });
  });

  r.post(`${ROOT}/new`, biz, async (c) => {
    const t = await editor(c);
    if (!t) return notFound(c);
    const when = str(await c.req.parseBody(), 'when', 20);
    if (!isTrigger(when)) return notFound(c);
    const form = await readForm(c, when);
    const checked = checkForm(form, (await teamMembers(c.var.deps, t.listing.vendorId!)).map((m) => m.id));
    if (!checked.ok) return formPage(c, t, { automation: null, form, errors: checked.errors }, 422);
    const res = await svc.createAutomation(c.var.deps, t.by, currentZone(), checked.name, checked.spec);
    if (res.kind === 'full') return formPage(c, t, { automation: null, form, refused: fullText(res.most) }, 422);
    if (res.kind === 'broken') return formPage(c, t, { automation: null, form, refused: res.message }, 422);
    return c.redirect(`${baseOf(t.listing)}?done=created`, 303);
  });

  r.get(`${ROOT}/${ID}`, biz, async (c) => {
    const t = await editor(c);
    const a = t && (await svc.automationById(c.var.deps.db, t.listing, c.req.param('id')));
    return t && a ? formPage(c, t, { automation: a, form: asForm(a.name, specOf(a)) }) : notFound(c);
  });

  r.post(`${ROOT}/${ID}`, biz, async (c) => {
    const t = await editor(c);
    const a = t && (await svc.automationById(c.var.deps.db, t.listing, c.req.param('id')));
    if (!t || !a) return notFound(c);
    // What sets it off stays as it was made: the form only shows the fields of that trigger.
    const form = await readForm(c, a.trigger);
    const checked = checkForm(form, (await teamMembers(c.var.deps, t.listing.vendorId!)).map((m) => m.id));
    if (!checked.ok) return formPage(c, t, { automation: a, form, errors: checked.errors }, 422);
    const res = await svc.changeAutomation(c.var.deps, t.by, currentZone(), a.id, checked.name, checked.spec);
    if (!res) return notFound(c);
    if (res.kind === 'broken') return formPage(c, t, { automation: a, form, refused: res.message }, 422);
    return c.redirect(`${baseOf(t.listing)}?done=saved`, 303);
  });

  // ---- T04 --------------------------------------------------------------------------------------------------

  r.get(`${ROOT}/log`, biz, async (c) => {
    const t = await load(c);
    if (!t) return notFound(c);
    const { db } = c.var.deps;
    const state = isState(c.req.query('state')) ? (c.req.query('state') as RunState) : undefined;
    const wanted = c.req.query('automation') ?? '';
    const automation = UUID.test(wanted) ? await svc.automationById(db, t.listing, wanted) : undefined;
    const after = c.req.query('before') ?? '';
    const edge = UUID.test(after) ? await svc.runById(db, t.listing, after) : undefined;
    const { rows, more } = await svc.runLog(db, t.listing, { state, automationId: automation?.id, before: edge ? { at: edge.createdAt, id: edge.id } : undefined });
    const next = more ? `${baseOf(t.listing)}/log?${new URLSearchParams({ ...(state ? { state } : {}), ...(automation ? { automation: automation.id } : {}), before: rows.at(-1)!.id })}` : null;
    return render(c, meta(t, 'Automation run log'), <LogPage listing={t.listing} rows={rows} state={state} automation={automation} next={next} />);
  });

  r.get(`${ROOT}/log/${ID}`, biz, async (c) => {
    const t = await load(c);
    // An order's number is for the people who may send invites.
    const view = t && (await svc.runView(c.var.deps, t.listing, c.req.param('id'), canEditListing(t.role)));
    if (!t || !view) return notFound(c);
    const exists = !!(await svc.automationById(c.var.deps.db, t.listing, view.run.automationId));
    return render(c, meta(t, 'Automation run'), <RunPage listing={t.listing} view={view} canEdit={t.canEdit} exists={exists} flash={done(c)} csrf={csrfToken(c)} />);
  });

  r.post(`${ROOT}/log/${ID}/retry`, biz, async (c) => {
    const t = await editor(c);
    if (!t || !(await retryRun(c.var.deps, t.by.userId, t.listing, c.req.param('id')))) return notFound(c);
    return c.redirect(`${baseOf(t.listing)}/log/${c.req.param('id')}?done=retry`, 303);
  });

  // ---- Webhook and order key --------------------------------------------------------------------------------

  async function connectPage(c: Ctx, t: Team, o: { url?: string; urlError?: string; secret?: string; key?: string; flash?: string; refused?: string } = {}, status: Status = 200) {
    const { deps } = c.var;
    const [hook, orderKey] = await Promise.all([connect.hookFor(deps.db, t.listing), connect.keyFor(deps.db, t.listing)]);
    const url = o.url ?? (hook ? await deps.keys.decrypt(hook.urlEnc) : '');
    return render(
      c,
      meta(t, 'Webhook and order key'),
      <ConnectPage listing={t.listing} hook={hook} orderKey={orderKey} url={url} urlError={o.urlError} siteUrl={deps.config.siteUrl} now={deps.now()} secret={o.secret} newKey={o.key} flash={o.flash ?? done(c)} refused={o.refused} csrf={csrfToken(c)} />,
      status,
    );
  }
  const HOOKS = `${ROOT}/webhooks`;
  const back = (t: Team, flash: string) => `${baseOf(t.listing)}/webhooks?done=${flash}`;

  r.get(HOOKS, biz, async (c) => {
    const t = await editor(c);
    return t ? connectPage(c, t) : notFound(c);
  });

  r.post(HOOKS, biz, async (c) => {
    const t = await editor(c);
    if (!t) return notFound(c);
    const stop = await stepAlways(c, `${baseOf(t.listing)}/webhooks`);
    if (stop) return stop;
    const url = str(await c.req.parseBody(), 'url', 600);
    const res = await connect.setHook(c.var.deps, t.by, url);
    if (!res.ok) return connectPage(c, t, { url, urlError: res.message }, 422);
    // The secret is in this answer only, so there is no address to come back to for it.
    return res.secret ? connectPage(c, t, { secret: res.secret, flash: 'Webhook added.' }) : c.redirect(back(t, 'address'), 303);
  });

  r.post(`${HOOKS}/secret`, biz, async (c) => {
    const t = await editor(c);
    if (!t) return notFound(c);
    const stop = await stepAlways(c, `${baseOf(t.listing)}/webhooks`);
    if (stop) return stop;
    const secret = await connect.replaceSecret(c.var.deps, t.by);
    return secret ? connectPage(c, t, { secret, flash: `New secret made. For ${AUTO.overlapHours} hours we sign with both.` }) : notFound(c);
  });

  r.post(`${HOOKS}/test`, biz, async (c) => {
    const t = await editor(c);
    if (!t) return notFound(c);
    const res = await connect.testHook(c.var.deps, t.by);
    if (res.kind === 'none') return notFound(c);
    if (res.kind === 'limit') return connectPage(c, t, { refused: `You can send ${AUTO.testsPerHour} tests an hour. Try again later.` }, 429);
    return connectPage(c, t, res.ok ? { flash: `Test sent. ${res.words}` } : { refused: `The test failed. ${res.words}` });
  });

  r.post(`${HOOKS}/:do{pause|resume|remove}`, biz, async (c) => {
    const t = await editor(c);
    if (!t) return notFound(c);
    const what = c.req.param('do');
    const ok = what === 'remove' ? await connect.removeHook(c.var.deps, t.by) : await connect.pauseOrResume(c.var.deps, t.by, what === 'resume');
    return ok ? c.redirect(back(t, what === 'remove' ? 'removed' : `${what}d`), 303) : notFound(c);
  });

  r.post(`${HOOKS}/key`, biz, async (c) => {
    const t = await editor(c);
    if (!t) return notFound(c);
    const stop = await stepAlways(c, `${baseOf(t.listing)}/webhooks`);
    if (stop) return stop;
    const key = await connect.newOrderKey(c.var.deps, t.by);
    return connectPage(c, t, { key, flash: 'Order key made.' });
  });

  r.post(`${HOOKS}/key/stop`, biz, async (c) => {
    const t = await editor(c);
    return t && (await connect.stopOrderKey(c.var.deps, t.by)) ? c.redirect(back(t, 'stopped'), 303) : notFound(c);
  });

  // ---- Orders from the business's own system ----------------------------------------------------------------

  const tooBig = (c: Context) => c.json({ error: { message: `Send ${AUTO.orderBytes} bytes at most.` } }, 413);
  r.post('/hooks/orders', bodyLimit({ maxSize: AUTO.orderBytes, onError: tooBig }), async (c) => {
    const res = await takeOrder(c.var.deps, { authorization: c.req.header('authorization') ?? '', network: ipPrefix(clientIp(c)), body: () => c.req.text() });
    c.header('Cache-Control', 'no-store');
    if (res.status === 202) return c.json({ ok: true }, 202);
    if (res.status === 401) {
      c.header('WWW-Authenticate', 'Bearer');
      return c.json({ error: { message: 'The key is missing or wrong.' } }, 401);
    }
    if (res.status === 429) c.header('Retry-After', String(res.retryAfterSec));
    return c.json({ error: { ...('field' in res && res.field ? { field: res.field } : {}), message: res.message } }, res.status);
  });

  return r;
}
