/** Team (A05, O05): admins add staff, change roles, make new sign-in links and remove access. */
import { Hono } from 'hono';
import type { AppEnv, Ctx } from '../../platform/http/context';
import { csrfToken } from '../../platform/http/middleware';
import { hitLimit } from '../../platform/store';
import { renderDesk } from '../../views/desk';
import { ALREADY_STAFF, changeRoles, checkInvite, freshLink, type InviteErrors, type InviteForm, inviteMember, removeAccess, requireStaff, ROLES, type StaffRole, teamOf } from '../staff';
import { shell, TEAM } from './shell';
import { MemberPage, type NewLink, TeamPage } from './team-views';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
/** Access changes an admin makes in an hour. Far above real use; it caps a stolen session. */
const CHANGES_PER_HOUR = 30;

const DONE: Record<string, string> = {
  roles: 'Roles saved.',
  removed: 'Access removed. Their sessions ended and their passkeys are gone.',
};

const rolesOf = (body: Record<string, string | File | (string | File)[]>): string[] => {
  const v = body.roles;
  return (Array.isArray(v) ? v : v === undefined ? [] : [v]).filter((x): x is string => typeof x === 'string').slice(0, ROLES.length + 1);
};

const text = (body: Record<string, string | File | (string | File)[]>, key: string, max: number): string => {
  const v = body[key];
  const s = Array.isArray(v) ? v[0] : v;
  return typeof s === 'string' ? s.slice(0, max).replaceAll('\0', '') : '';
};

async function listPage(c: Ctx, extra: { form?: InviteForm; errors?: InviteErrors; link?: NewLink; done?: string } = {}, status: 200 | 422 | 429 = 200) {
  const deps = c.var.deps;
  return renderDesk(
    c,
    'Team',
    <TeamPage
      lines={await teamOf(deps)}
      form={extra.form ?? { name: '', email: '', roles: [] }}
      errors={extra.errors ?? []}
      domain={deps.config.staffDomain}
      csrf={csrfToken(c)}
      link={extra.link}
      done={extra.done}
    />,
    { shell: await shell(c, '/team'), status },
  );
}

async function memberPage(c: Ctx, id: string, extra: { picked?: string[]; error?: string; url?: string; done?: string } = {}, status: 200 | 422 | 429 = 200) {
  const line = (await teamOf(c.var.deps)).find((l) => l.id === id);
  if (!line) return c.notFound();
  return renderDesk(
    c,
    line.name,
    <MemberPage line={line} you={line.id === c.var.staff!.memberId} picked={extra.picked ?? line.roles} error={extra.error} csrf={csrfToken(c)} link={extra.url ? { name: line.name, email: line.email, url: extra.url } : undefined} done={extra.done} />,
    { shell: await shell(c, '/team'), status },
  );
}

const overLimit = async (c: Ctx) => !(await hitLimit(c.var.deps.db, `team:${c.var.staff!.memberId}`, CHANGES_PER_HOUR, 3600, c.var.deps.now())).ok;
const SLOW_DOWN = 'That’s a lot of access changes in an hour. Wait a while and try again.';

export function teamRoutes() {
  const r = new Hono<AppEnv>();
  const only = requireStaff(TEAM);

  r.get('/team', only, (c) => listPage(c, { done: DONE[c.req.query('done') ?? ''] }));

  r.post('/team', only, async (c) => {
    const deps = c.var.deps;
    const body = await c.req.parseBody({ all: true });
    const form: InviteForm = { name: text(body, 'name', 120), email: text(body, 'email', 300), roles: rolesOf(body) };
    const checked = checkInvite(form, deps.config.staffDomain);
    if (!checked.ok) return listPage(c, { form, errors: checked.errors }, 422);
    if (await overLimit(c)) return listPage(c, { form, errors: [{ field: 'name', message: SLOW_DOWN }] }, 429);
    try {
      const { url } = await inviteMember(deps, { email: checked.email, name: checked.name, roles: checked.roles, invitedBy: c.var.staff!.memberId });
      return listPage(c, { link: { name: checked.name, email: checked.email, url } });
    } catch (err) {
      if (err instanceof Error && err.message === ALREADY_STAFF) {
        return listPage(c, { form, errors: [{ field: 'email', message: 'This person is already on the team. Open their row to change their roles.' }] }, 422);
      }
      throw err;
    }
  });

  r.get('/team/:id', only, (c) => {
    const id = c.req.param('id');
    return UUID.test(id) ? memberPage(c, id, { done: DONE[c.req.query('done') ?? ''] }) : c.notFound();
  });

  r.post('/team/:id/roles', only, async (c) => {
    const id = c.req.param('id');
    if (!UUID.test(id)) return c.notFound();
    const picked = rolesOf(await c.req.parseBody({ all: true }));
    const roles = ROLES.filter((x) => picked.includes(x)) as StaffRole[];
    if (roles.length !== new Set(picked).size) return memberPage(c, id, { picked, error: 'Pick at least one role.' }, 422);
    if (await overLimit(c)) return memberPage(c, id, { picked, error: SLOW_DOWN }, 429);
    const res = await changeRoles(c.var.deps, c.var.staff!.memberId, id, roles);
    return res.ok ? c.redirect(`/team/${id}?done=roles`, 303) : memberPage(c, id, { picked, error: res.error }, 422);
  });

  r.post('/team/:id/link', only, async (c) => {
    const id = c.req.param('id');
    if (!UUID.test(id)) return c.notFound();
    if (await overLimit(c)) return memberPage(c, id, { error: SLOW_DOWN }, 429);
    const res = await freshLink(c.var.deps, c.var.staff!.memberId, id);
    return res.ok ? memberPage(c, id, { url: res.url }) : memberPage(c, id, { error: res.error }, 422);
  });

  r.post('/team/:id/remove', only, async (c) => {
    const id = c.req.param('id');
    if (!UUID.test(id)) return c.notFound();
    const body = await c.req.parseBody({ all: true });
    if (text(body, 'confirm', 10) !== 'yes') return memberPage(c, id, { error: 'Tick the box to confirm, then press Remove access.' }, 422);
    if (await overLimit(c)) return memberPage(c, id, { error: SLOW_DOWN }, 429);
    const res = await removeAccess(c.var.deps, c.var.staff!.memberId, id);
    return res.ok ? c.redirect('/team?done=removed', 303) : memberPage(c, id, { error: res.error }, 422);
  });

  return r;
}
