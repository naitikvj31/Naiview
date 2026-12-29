/** Agencies' HTTP interface: the agency's workspace (C05, J05) and the page where a business's owners let agencies in. */
import type { Hono } from 'hono';
import { str } from '../../platform/forms';
import type { AppEnv, Ctx } from '../../platform/http/context';
import { csrfToken } from '../../platform/http/middleware';
import { notFound, tooMany } from '../../views/errors';
import { render } from '../../views/render';
import { listingBySlug, searchListings } from '../catalog';
import { requireViewer, teammates } from '../identity';
import * as svc from './agency';
import { pickTasks, type Task } from './agency-domain';
import { AgenciesPage, AgencyHomePage, AgencyStartPage, AskPage, AskSearchPage, ClientPage } from './agency-views';
import * as repo from './repo';
import { stepAlways } from './step-up';
import { teamFor, teamsActive } from './team';
import { TeamChooser } from './team-views';

const META = { robots: 'noindex, nofollow' as const, area: 'business' as const };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const HOME = '/business/agency';

const DONE: Record<string, string> = {
  made: 'Your agency is set up. Ask a business for access to start.',
  asked: 'Sent. An owner of the agency lets you in.',
  approve: 'Done. They’re in, and can work for every client.',
  decline: 'Turned down.',
  remove: 'Removed. They lost access to every client at once.',
  owner: 'Done. They’re an owner now.',
  left: 'You left the agency.',
  closed: 'Agency closed. Every client’s access ended.',
};
const CLIENT_DONE: Record<string, string> = {
  sent: 'Request sent. The owners have an email about it.',
  ended: 'Access ended. We told the business.',
  withdrawn: 'Request taken back.',
};
const OWNER_DONE: Record<string, string> = {
  approve: 'Access is on. Every owner has an email about it.',
  decline: 'Turned down. We told the agency.',
  tasks: 'Tasks saved. They count from now.',
  renew: 'Renewed for 90 days from today.',
  end: 'Access ended. They can’t open anything now.',
};

const formTasks = (body: Record<string, unknown>): Task[] => pickTasks(body.tasks);

export function agencyRoutes(r: Hono<AppEnv>) {
  const signedIn = requireViewer('business');
  const seatOf = (c: Ctx) => svc.seatOf(c.var.deps.db, c.var.viewer!);

  // ---- The agency's side ----

  async function start(c: Ctx, o: { form?: { name: string; website: string }; errors?: { field: string; message: string }[] } = {}) {
    const v = c.var.viewer!;
    const [seat, found] = await Promise.all([seatOf(c), svc.agencyAtDomain(c.var.deps.db, v.emailDomain)]);
    return render(
      c,
      { ...META, title: 'Work for businesses as an agency | NaiView' },
      <AgencyStartPage
        emailDomain={v.emailDomain}
        emailMasked={v.emailMasked}
        found={found}
        asked={seat}
        form={o.form ?? { name: '', website: '' }}
        errors={o.errors ?? []}
        flash={DONE[c.req.query('done') ?? '']}
        csrf={csrfToken(c)}
      />,
      o.errors ? 422 : 200,
    );
  }

  async function home(c: Ctx, refused?: string) {
    const seat = await seatOf(c);
    if (seat?.status !== 'active') return start(c);
    const [clients, people] = await Promise.all([svc.clientsOf(c.var.deps, seat.agency.id), svc.peopleAt(c.var.deps, [seat.agency.id])]);
    return render(
      c,
      { ...META, title: `${seat.agency.name}, agency workspace | NaiView` },
      <AgencyHomePage seat={seat} me={c.var.viewer!.id} clients={clients} people={people.get(seat.agency.id) ?? []} flash={DONE[c.req.query('done') ?? '']} refused={refused} csrf={csrfToken(c)} />,
      refused ? 422 : 200,
    );
  }

  r.get(HOME, signedIn, (c) => home(c));

  r.post(HOME, signedIn, async (c) => {
    const step = await stepAlways(c, HOME);
    if (step) return step;
    const body = await c.req.parseBody();
    const form = { name: str(body, 'name', 200), website: str(body, 'website', 300) };
    const res = await svc.createAgency(c.var.deps, c.var.viewer!, form);
    return res.kind === 'ok' ? c.redirect(`${HOME}?done=made`, 303) : start(c, { form, errors: res.errors });
  });

  r.post(`${HOME}/join`, signedIn, async (c) => {
    const step = await stepAlways(c, HOME);
    if (step) return step;
    return (await svc.askToJoin(c.var.deps, c.var.viewer!)) ? c.redirect(`${HOME}?done=asked`, 303) : c.redirect(HOME, 303);
  });

  r.post(`${HOME}/people/:userId/:act{approve|decline|remove|owner}`, signedIn, async (c) => {
    const seat = await seatOf(c);
    const userId = c.req.param('userId');
    if (seat?.status !== 'active' || !UUID.test(userId)) return notFound(c);
    const step = await stepAlways(c, HOME);
    if (step) return step;
    const act = c.req.param('act') as svc.PersonAct;
    const me = c.var.viewer!.id;
    const res = await svc.changePerson(c.var.deps, seat, me, userId, act);
    if (res === 'gone') return notFound(c);
    if (res === 'full') return home(c, 'Your agency has all the people it can. Remove someone first.');
    return c.redirect(`${HOME}?done=${act === 'remove' && userId === me ? 'left' : act}`, 303);
  });

  r.post(`${HOME}/close`, signedIn, async (c) => {
    const seat = await seatOf(c);
    if (seat?.status !== 'active' || seat.role !== 'owner') return notFound(c);
    const step = await stepAlways(c, HOME);
    if (step) return step;
    return (await svc.closeAgency(c.var.deps, seat, c.var.viewer!.id)) ? c.redirect(`${HOME}?done=closed`, 303) : notFound(c);
  });

  r.get(`${HOME}/ask`, signedIn, async (c) => {
    const seat = await seatOf(c);
    if (seat?.status !== 'active') return c.redirect(HOME, 303);
    const q = (c.req.query('q') ?? '').trim().slice(0, 80);
    const found = q ? await searchListings(c.var.deps.db, q, 12) : [];
    return render(c, { ...META, title: 'Ask a business for access | NaiView' }, <AskSearchPage q={q} found={found} />);
  });

  async function askPage(c: Ctx, seat: svc.Seat, o: { form?: { tasks: Task[]; reason: string }; errors?: { field: string; message: string }[]; refused?: string } = {}) {
    const l = await listingBySlug(c.var.deps.db, c.req.param('slug') ?? '');
    if (!l || (l.state !== 'claimed' && l.state !== 'unclaimed')) return notFound(c);
    const block = o.refused || o.errors ? null : await svc.canAsk(c.var.deps, seat, c.var.viewer!.id, l);
    return render(
      c,
      { ...META, title: `Ask ${l.companyName} for access | NaiView` },
      <AskPage listing={l} agency={seat.agency.name} form={o.form ?? { tasks: [], reason: '' }} errors={o.errors ?? []} blocked={o.refused ?? (block ? svc.blockWords(block, l) : undefined)} csrf={csrfToken(c)} />,
      o.errors ? 422 : o.refused ? 409 : 200,
    );
  }

  r.get(`${HOME}/ask/:slug`, signedIn, async (c) => {
    const seat = await seatOf(c);
    return seat?.status === 'active' ? askPage(c, seat) : c.redirect(HOME, 303);
  });

  r.post(`${HOME}/ask/:slug`, signedIn, async (c) => {
    const seat = await seatOf(c);
    if (seat?.status !== 'active') return notFound(c);
    const l = await listingBySlug(c.var.deps.db, c.req.param('slug'));
    if (!l || (l.state !== 'claimed' && l.state !== 'unclaimed')) return notFound(c);
    const step = await stepAlways(c, `${HOME}/ask/${l.slug}`);
    if (step) return step;
    const body = await c.req.parseBody({ all: true });
    const form = { tasks: formTasks(body), reason: str(body, 'reason', 1000) };
    const res = await svc.askAccess(c.var.deps, seat, c.var.viewer!, l, form);
    if (res.kind === 'invalid') return askPage(c, seat, { form, errors: res.errors });
    if (res.kind === 'refused') return askPage(c, seat, { form, refused: res.message });
    if (res.kind === 'too_many') return tooMany(c, 86_400, 'requests');
    return c.redirect(`${HOME}/clients/${res.id}?done=sent`, 303);
  });

  r.get(`${HOME}/clients/:id`, signedIn, async (c) => {
    const { deps } = c.var;
    const seat = await seatOf(c);
    const a = seat?.status === 'active' ? (await svc.clientsOf(deps, seat.agency.id)).find((x) => x.id === c.req.param('id')) : undefined;
    if (!a) return notFound(c);
    const [products, log] = await Promise.all([a.state === 'on' ? svc.productsOf(deps, a.vendorId) : [], svc.accessLogOf(deps, [a])]);
    return render(c, { ...META, title: `${a.business}, a client of your agency | NaiView` }, <ClientPage a={a} products={products} log={log} flash={CLIENT_DONE[c.req.query('done') ?? '']} csrf={csrfToken(c)} />);
  });

  r.post(`${HOME}/clients/:id/end`, signedIn, async (c) => {
    const seat = await seatOf(c);
    const id = c.req.param('id');
    if (seat?.status !== 'active' || !UUID.test(id)) return notFound(c);
    // No second step here: giving access up is always safe.
    const res = await svc.endOwn(c.var.deps, seat, c.var.viewer!.id, id);
    return res ? c.redirect(`${HOME}/clients/${id}?done=${res}`, 303) : notFound(c);
  });

  // ---- The business's side: its team sees it, owners decide. Anyone else gets a 404. ----

  const teamHere = async (c: Ctx) => {
    const id = c.req.param('vendorId') ?? '';
    return UUID.test(id) ? teamFor(c.var.deps, id, c.var.viewer!.id) : null;
  };

  async function agenciesPage(c: Ctx, o: { problem?: { id: string; message: string }; refused?: string } = {}, status: 200 | 403 | 409 | 422 = 200) {
    const { deps } = c.var;
    const t = await teamHere(c);
    if (!t) return notFound(c);
    const lines = await svc.agenciesOf(deps, t.vendor.id);
    const [people, log, ownerIds] = await Promise.all([
      svc.peopleAt(deps, [...new Set(lines.filter((l) => l.state === 'on').map((l) => l.agencyId))]),
      svc.accessLogOf(deps, lines),
      t.me.role === 'owner' ? [] : repo.activeOwners(deps.db, t.vendor.id),
    ]);
    const owners = ownerIds.length ? [...(await teammates(deps, ownerIds)).values()].map((p) => p.name ?? 'An owner') : [];
    return render(
      c,
      { ...META, title: `Agencies at ${t.vendor.name} | NaiView` },
      <AgenciesPage vendor={t.vendor} isOwner={t.me.role === 'owner'} owners={owners} lines={lines} people={people} log={log} problem={o.problem} flash={OWNER_DONE[c.req.query('done') ?? '']} refused={o.refused} csrf={csrfToken(c)} />,
      status,
    );
  }

  r.get('/business/agencies', signedIn, async (c) => {
    const teams = await teamsActive(c.var.deps, c.var.viewer!.id);
    if (teams.length > 1) return render(c, { ...META, title: 'Agencies that work for you | NaiView' }, <TeamChooser teams={teams} page="agencies" />);
    return c.redirect(teams[0] ? `/business/agencies/${teams[0].id}` : '/business', 303);
  });

  r.get('/business/agencies/:vendorId', signedIn, (c) => agenciesPage(c));

  r.post('/business/agencies/:vendorId/:id/:act{approve|decline|tasks|renew|end}', signedIn, async (c) => {
    const t = await teamHere(c);
    const id = c.req.param('id');
    if (!t || !UUID.test(id)) return notFound(c);
    const page = `/business/agencies/${t.vendor.id}`;
    const act = c.req.param('act') as svc.OwnerAct;
    if (t.me.role !== 'owner') return agenciesPage(c, { refused: 'Only an owner can do this.' }, 403);
    // Turning a request down or ending access is always safe. The rest lets someone in, so it needs the second step.
    const step = act === 'decline' || act === 'end' ? null : await stepAlways(c, page);
    if (step) return step;
    const res = await svc.ownerDecides(c.var.deps, t.vendor.id, c.var.viewer!.id, id, act, formTasks(await c.req.parseBody({ all: true })));
    if (res === 'no_task') return agenciesPage(c, { problem: { id, message: act === 'tasks' ? 'Choose at least one task, or end access.' : 'Choose at least one task, or turn the request down.' } }, 422);
    if (res === 'not_owner') return agenciesPage(c, { refused: 'Only an owner can do this.' }, 403);
    if (res === 'gone') return agenciesPage(c, { refused: 'That request or access has already ended or been answered.' }, 409);
    return c.redirect(`${page}?done=${act}`, 303);
  });
}
