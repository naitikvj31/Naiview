/** The business's team pages (S11), the teammate's invite link (F06) and the admin's handover link (F11). */
import type { Hono } from 'hono';
import { type AppEnv, type Ctx, clientIp, ipPrefix } from '../../platform/http/context';
import { type FieldError, str } from '../../platform/forms';
import { csrfToken } from '../../platform/http/middleware';
import { hitLimit } from '../../platform/store';
import { notFound, tooMany } from '../../views/errors';
import { render } from '../../views/render';
import { ConfirmPage, confirmationView, parseCode, requireViewer, resendConfirmation } from '../identity';
import { canChangeMember, canManageTeam, isGivenRole, type TeamInviteForm } from './domain';
import { stepFirst } from './step-up';
import * as team from './team';
import { HandoverPage, JoinPage, TeamChooser, TeamPage, TeamPersonPage } from './team-views';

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
  offered: 'Offer sent. Nothing changes until they accept it, within 7 days.',
  stopped: 'Handover cancelled. Its link doesn’t work now.',
  owner: 'You’re the owner now. We emailed you both.',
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
        me={t.me}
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
    const step = await stepFirst(c, base(t));
    if (step) return step;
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
    if (!t || !UUID.test(id)) return notFound(c);
    const step = canManageTeam(t.me.role) && (await stepFirst(c, base(t)));
    if (step) return step;
    if (!(await team.cancelInvite(c.var.deps, t, id))) return notFound(c);
    return done(c, t, 'cancelled');
  });

  r.post('/business/team/:vendorId/requests/:userId/:decision{approve|decline}', requireViewer('business'), async (c) => {
    const t = await load(c);
    const userId = c.req.param('userId');
    if (!t || !UUID.test(userId)) return notFound(c);
    const step = canManageTeam(t.me.role) && (await stepFirst(c, base(t)));
    if (step) return step;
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
      <TeamPersonPage vendor={t.vendor} person={person} canChange={canChangeMember(t.me, person)} isOwner={t.me.role === 'owner' && person.id !== t.me.id} error={error} csrf={csrfToken(c)} />,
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
    const step = (await team.mayChange(c.var.deps, t, userId)) && (await stepFirst(c, `${base(t)}/people/${userId}`));
    if (step) return step;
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
    const step = (await team.mayChange(c.var.deps, t, userId)) && (await stepFirst(c, `${base(t)}/people/${userId}`));
    if (step) return step;
    const res = await team.removeMember(c.var.deps, t, userId);
    if (!res) return notFound(c);
    return done(c, t, 'removed');
  });

  // ---- Handing the business over: the owner confirms with a code from their own inbox ----

  async function handoverPage(c: Ctx, t: team.Team, id: string, msg: { error?: string; info?: string } = {}, status: Status = 200) {
    const view = await confirmationView(c.var.deps, c.var.viewer!, id);
    if (view?.action !== 'vendor.handover' || view.detail.vendorId !== t.vendor.id) return c.redirect(base(t), 303);
    const to = (await team.teamView(c.var.deps, t)).members.find((m) => m.id === view.detail.to);
    if (!to) return c.redirect(base(t), 303);
    c.header('Cache-Control', 'private, no-store');
    return render(
      c,
      { ...META, title: 'Confirm it’s you | NaiView' },
      <ConfirmPage
        about={`Make ${to.name} the owner of ${t.vendor.name}`}
        detail={`Next, ${to.name} gets a link to accept. When they do, you become an admin: the new owner can change or remove your place, and only they can hand it over again.`}
        masked={view.masked}
        action={`${base(t)}/handover/${view.id}`}
        resendAction={`${base(t)}/handover/${view.id}/resend`}
        cancelHref={`${base(t)}/people/${to.id}`}
        button={{ label: 'Send the offer', icon: 'users' }}
        resendAt={view.resendAt}
        error={msg.error}
        info={msg.info}
        csrf={csrfToken(c)}
      />,
      status,
    );
  }

  r.post('/business/team/:vendorId/people/:userId/owner', requireViewer('business'), async (c) => {
    const t = await load(c);
    const userId = c.req.param('userId');
    if (!t || !UUID.test(userId)) return notFound(c);
    const step = t.me.role === 'owner' && userId !== t.me.id && (await stepFirst(c, `${base(t)}/people/${userId}`));
    if (step) return step;
    const res = await team.startHandover(c.var.deps, c.var.viewer!, t, userId);
    if (!res) return notFound(c);
    if (res.kind === 'refused') return personPage(c, t, userId, res.message, 422);
    return c.redirect(`${base(t)}/handover/${res.id}`, 303);
  });

  r.get('/business/team/:vendorId/handover/:id', requireViewer('business'), async (c) => {
    const t = await load(c);
    const id = c.req.param('id');
    if (!t) return notFound(c);
    return UUID.test(id) ? handoverPage(c, t, id) : c.redirect(base(t), 303);
  });

  r.post('/business/team/:vendorId/handover/:id', requireViewer('business'), async (c) => {
    const t = await load(c);
    const id = c.req.param('id');
    if (!t) return notFound(c);
    if (!UUID.test(id)) return c.redirect(base(t), 303);
    const view = await confirmationView(c.var.deps, c.var.viewer!, id);
    if (view?.action !== 'vendor.handover' || view.detail.vendorId !== t.vendor.id) return c.redirect(base(t), 303);
    const code = parseCode(str(await c.req.parseBody(), 'code', 20));
    if (!code) return handoverPage(c, t, id, { error: 'Enter all 6 digits of the code.' }, 422);
    const res = await team.confirmHandover(c.var.deps, c.var.viewer!, id, code);
    if (res.kind === 'done') return done(c, t, 'offered');
    if (res.kind === 'refused') return teamPage(c, t, { refused: res.message }, 422);
    if (res.kind === 'gone') return c.redirect(base(t), 303);
    return handoverPage(c, t, id, { error: res.message }, res.kind === 'wrong' ? 422 : 410);
  });

  r.post('/business/team/:vendorId/handover/:id/resend', requireViewer('business'), async (c) => {
    const t = await load(c);
    const id = c.req.param('id');
    if (!t) return notFound(c);
    if (!UUID.test(id)) return c.redirect(base(t), 303);
    const sent = await resendConfirmation(c.var.deps, c.var.viewer!, id);
    if (sent.kind === 'gone') return c.redirect(base(t), 303);
    if (sent.kind === 'error') return handoverPage(c, t, id, { info: sent.message }, 429);
    return handoverPage(c, t, id, { info: `New code sent to ${c.var.viewer!.emailMasked}. Use the newest code; older ones no longer work.` });
  });

  r.post('/business/team/:vendorId/offer/cancel', requireViewer('business'), async (c) => {
    const t = await load(c);
    if (!t || t.me.role !== 'owner') return notFound(c);
    const step = await stepFirst(c, base(t));
    if (step) return step;
    if (!(await team.cancelHandover(c.var.deps, t))) return c.redirect(base(t), 303);
    return done(c, t, 'stopped');
  });

  // ---- The admin's side of a handover: the link works once, for 7 days, and only for them ----

  async function offer(c: Ctx): Promise<team.HandoverLanding | Response> {
    const deps = c.var.deps;
    const token = c.req.param('token') ?? '';
    const found = TOKEN.test(token) ? await team.handoverByToken(deps, token) : null;
    if (found) return found;
    const hit = await hitLimit(deps.db, `team-handover-miss:${await deps.keys.hash('ip-prefix', ipPrefix(clientIp(c)))}`, MISSES, 15 * 60, deps.now());
    return hit.ok ? notFound(c) : tooMany(c, hit.retryAfterSec);
  }

  function offerPage(c: Ctx, o: team.HandoverLanding, forYou: boolean, status: Status = 200) {
    c.header('Cache-Control', 'private, no-store');
    return render(
      c,
      { ...META, title: `Become the owner of ${o.business} | NaiView` },
      <HandoverPage offer={o} signedIn={!!c.var.viewer} forYou={forYou} next={c.req.path} csrf={csrfToken(c)} />,
      o.state === 'open' ? status : 410,
    );
  }

  r.get('/business/handover/:token', async (c) => {
    const o = await offer(c);
    if (o instanceof Response) return o;
    return offerPage(c, o, c.var.viewer?.id === o.to);
  });

  r.post('/business/handover/:token', requireViewer('business'), async (c) => {
    const o = await offer(c);
    if (o instanceof Response) return o;
    if (o.state !== 'open' || o.to !== c.var.viewer!.id) return offerPage(c, o, false, 403);
    const step = await stepFirst(c, c.req.path);
    if (step) return step;
    const res = await team.acceptHandover(c.var.deps, c.var.viewer!.id, c.req.param('token'));
    if (res.kind === 'not_for_you') return offerPage(c, o, false, 403);
    if (res.kind === 'ended') return offerPage(c, { ...o, state: 'cancelled' }, false);
    return c.redirect(`/business/team/${res.vendorId}?done=owner`, 303);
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
