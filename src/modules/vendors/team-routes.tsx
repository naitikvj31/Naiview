/** The business's team pages (S11) and the teammate's invite link (F06). */
import type { Hono } from 'hono';
import { type AppEnv, type Ctx, clientIp, ipPrefix } from '../../platform/http/context';
import { type FieldError, str } from '../../platform/forms';
import { csrfToken } from '../../platform/http/middleware';
import { hitLimit } from '../../platform/store';
import { notFound, tooMany } from '../../views/errors';
import { render } from '../../views/render';
import { requireViewer } from '../identity';
import { canChangeMember, canManageTeam, isGivenRole, type TeamInviteForm } from './domain';
import * as team from './team';
import { JoinPage, TeamChooser, TeamPage, TeamPersonPage } from './team-views';

const META = { robots: 'noindex, nofollow' as const, area: 'business' as const };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const TOKEN = /^[A-Za-z0-9_-]{20}$/;
const BLANK: TeamInviteForm = { firstName: '', email: '', role: 'editor' };
/** Wrong invite links from one network, per 15 minutes, before the page stops answering. */
const MISSES = 10;

const DONE: Record<string, string> = {
  invited: 'Invite sent. It shows under Invites waiting until it’s used.',
  cancelled: 'Invite cancelled. Its link doesn’t work now.',
  approved: 'Done. They’re on the team now.',
  declined: 'Request turned down.',
  role: 'Role changed. We emailed them.',
  removed: 'Removed. They lost access at once, and we emailed them.',
};

type Status = 200 | 403 | 404 | 410 | 422 | 429;

export function teamRoutes(r: Hono<AppEnv>) {
  /** The business in the address, if the viewer is active on its team. Anyone else gets a 404. */
  async function load(c: Ctx): Promise<team.Team | null> {
    const id = c.req.param('vendorId') ?? '';
    return UUID.test(id) ? team.teamFor(c.var.deps, id, c.var.viewer!.id) : null;
  }

  async function teamPage(c: Ctx, t: team.Team, o: { form?: TeamInviteForm; errors?: FieldError[]; refused?: string; flash?: string } = {}, status: Status = 200) {
    const view = await team.teamView(c.var.deps, t);
    return render(
      c,
      { ...META, title: `Team at ${t.vendor.name} | NaiView` },
      <TeamPage
        vendor={t.vendor}
        canManage={canManageTeam(t.me.role)}
        view={view}
        form={o.form ?? BLANK}
        errors={o.errors ?? []}
        refused={o.refused}
        flash={o.flash}
        csrf={csrfToken(c)}
      />,
      status,
    );
  }

  const base = (t: team.Team) => `/business/team/${t.vendor.id}`;
  const done = (c: Ctx, t: team.Team, what: keyof typeof DONE, path = base(t)) => c.redirect(`${path}?done=${what}`, 303);

  r.get('/business/team', requireViewer('business'), async (c) => {
    const teams = await team.teamsActive(c.var.deps, c.var.viewer!.id);
    if (teams.length === 0) return c.redirect('/business', 303);
    if (teams.length === 1) return c.redirect(`/business/team/${teams[0]!.id}`, 303);
    return render(c, { ...META, title: 'Your teams | NaiView' }, <TeamChooser teams={teams} />);
  });

  r.get('/business/team/:vendorId', requireViewer('business'), async (c) => {
    const t = await load(c);
    if (!t) return notFound(c);
    return teamPage(c, t, { flash: DONE[c.req.query('done') ?? ''] });
  });

  r.post('/business/team/:vendorId/invite', requireViewer('business'), async (c) => {
    const t = await load(c);
    if (!t || !canManageTeam(t.me.role)) return notFound(c);
    const body = await c.req.parseBody();
    const form: TeamInviteForm = { firstName: str(body, 'first_name', 100), email: str(body, 'email', 320), role: str(body, 'role', 20) };
    const res = await team.inviteTeammate(c.var.deps, t, form);
    if (res.kind === 'invalid') return teamPage(c, t, { form, errors: res.errors }, 422);
    if (res.kind === 'refused') return teamPage(c, t, { form, refused: res.message }, 422);
    return done(c, t, 'invited');
  });

  r.post('/business/team/:vendorId/invites/:inviteId/cancel', requireViewer('business'), async (c) => {
    const t = await load(c);
    const id = c.req.param('inviteId');
    if (!t || !UUID.test(id) || !(await team.cancelInvite(c.var.deps, t, id))) return notFound(c);
    return done(c, t, 'cancelled');
  });

  r.post('/business/team/:vendorId/requests/:userId/:decision{approve|decline}', requireViewer('business'), async (c) => {
    const t = await load(c);
    const userId = c.req.param('userId');
    if (!t || !UUID.test(userId)) return notFound(c);
    const approve = c.req.param('decision') === 'approve';
    const role = str(await c.req.parseBody(), 'role', 20);
    if (approve && !isGivenRole(role)) return teamPage(c, t, { refused: 'Choose a role before letting them in.' }, 422);
    const res = await team.decideRequest(c.var.deps, t, userId, approve, isGivenRole(role) ? role : 'editor');
    if (!res) return notFound(c);
    if (res.kind !== 'ok') return teamPage(c, t, { refused: res.kind === 'refused' ? res.message : undefined }, 422);
    return done(c, t, approve ? 'approved' : 'declined');
  });

  async function personPage(c: Ctx, t: team.Team, userId: string, error?: string, status: Status = 200) {
    const view = await team.teamView(c.var.deps, t);
    const person = view.members.find((m) => m.id === userId);
    if (!person) return notFound(c);
    return render(
      c,
      { ...META, title: `${person.name} at ${t.vendor.name} | NaiView` },
      <TeamPersonPage vendor={t.vendor} person={person} canChange={canChangeMember(t.me, person)} error={error} csrf={csrfToken(c)} />,
      status,
    );
  }

  r.get('/business/team/:vendorId/people/:userId', requireViewer('business'), async (c) => {
    const t = await load(c);
    const userId = c.req.param('userId');
    if (!t || !UUID.test(userId)) return notFound(c);
    return personPage(c, t, userId);
  });

  r.post('/business/team/:vendorId/people/:userId/role', requireViewer('business'), async (c) => {
    const t = await load(c);
    const userId = c.req.param('userId');
    if (!t || !UUID.test(userId)) return notFound(c);
    const role = str(await c.req.parseBody(), 'role', 20);
    if (!isGivenRole(role)) return personPage(c, t, userId, 'Choose a role.', 422);
    const res = await team.changeRole(c.var.deps, t, userId, role);
    if (!res) return notFound(c);
    return done(c, t, 'role');
  });

  r.post('/business/team/:vendorId/people/:userId/remove', requireViewer('business'), async (c) => {
    const t = await load(c);
    const userId = c.req.param('userId');
    if (!t || !UUID.test(userId)) return notFound(c);
    const res = await team.removeMember(c.var.deps, t, userId);
    if (!res) return notFound(c);
    return done(c, t, 'removed');
  });

  // ---- The invited person's side ----

  /** The invite, or a 404 that counts toward the network's wrong-link limit. */
  async function invite(c: Ctx): Promise<team.InviteLanding | Response> {
    const deps = c.var.deps;
    const token = c.req.param('token') ?? '';
    const key = `team-join-miss:${await deps.keys.hash('ip-prefix', ipPrefix(clientIp(c)))}`;
    const found = TOKEN.test(token) ? await team.inviteByToken(deps, token) : null;
    if (found) return found;
    const hit = await hitLimit(deps.db, key, MISSES, 15 * 60, deps.now());
    return hit.ok ? notFound(c) : tooMany(c, hit.retryAfterSec);
  }

  function joinPage(c: Ctx, i: team.InviteLanding, forYou: boolean, status: Status = 200) {
    return render(
      c,
      { ...META, title: `Join ${i.business} | NaiView` },
      <JoinPage invite={i} signedIn={!!c.var.viewer} forYou={forYou} next={c.req.path} csrf={csrfToken(c)} />,
      i.state === 'open' ? status : 410,
    );
  }

  r.get('/business/join/:token', async (c) => {
    const i = await invite(c);
    if (i instanceof Response) return i;
    const v = c.var.viewer;
    return joinPage(c, i, !!v && (await team.isInvitee(c.var.deps, i, v.id)));
  });

  r.post('/business/join/:token', requireViewer('business'), async (c) => {
    const i = await invite(c);
    if (i instanceof Response) return i;
    const res = await team.acceptInvite(c.var.deps, c.var.viewer!.id, c.req.param('token'));
    if (res.kind === 'not_for_you') return joinPage(c, i, false, 403);
    if (res.kind === 'ended') return joinPage(c, { ...i, state: i.state === 'open' ? 'used' : i.state }, false);
    return c.redirect('/business?joined=1', 303);
  });
}
