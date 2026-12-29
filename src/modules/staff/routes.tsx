/** Staff sign-in, roles and onboarding on the desk's own site (screens A01 and J07). */
import { Hono } from 'hono';
import type { Child } from 'hono/jsx';
import { createMiddleware } from 'hono/factory';
import { accessEmail } from '../../platform/access';
import { str } from '../../platform/forms';
import { type AppEnv, type Ctx, clientIp, dropCookie, ipPrefix, putCookie, readCookie, zoneToKeep } from '../../platform/http/context';
import { csrfToken } from '../../platform/http/middleware';
import { safeNextPath } from '../../platform/text';
import { renderDesk } from '../../views/desk';
import { forbidden } from '../../views/errors';
import { LinkButton } from '../../views/ui';
import { isRole, isStaffEmail, ROLE_NAME, SALES_ROLES, STAFF, type StaffRole } from './domain';
import * as repo from './repo';
import * as svc from './service';
import { DevAccountStep, InviteProblem, NoAccount, Onboarding, PasskeyStep, RoleStep, SigninFrame } from './views';

const SID = 'nv_desk';
const DEV_ID = 'nv_desk_dev_id';
const CHALLENGE = 'nv_desk_ch';

const isDevStandIn = (c: Ctx) => !c.var.deps.config.access && c.var.deps.config.env !== 'production';

/**
 * The company account behind this request: Cloudflare Access's signed email in production, or, on a developer's
 * computer with no Access, the address typed on the stand-in step, kept in a signed cookie.
 */
async function companyEmail(c: Ctx): Promise<string | null> {
  const deps = c.var.deps;
  if (deps.config.access) return accessEmail(deps, c.req.header('cf-access-jwt-assertion'));
  if (!isDevStandIn(c)) return null;
  const raw = readCookie(c, DEV_ID);
  const cut = raw?.lastIndexOf('|') ?? -1;
  if (!raw || cut < 1) return null;
  const email = raw.slice(0, cut);
  return (await deps.keys.verify('desk-dev-id', email, raw.slice(cut + 1))) ? email : null;
}

/** Every desk page in production needs Cloudflare Access's signature; a request without one never came through Access. */
export const accessGate = createMiddleware<AppEnv>(async (c, next) => {
  if (c.var.deps.config.access && !(await companyEmail(c))) return c.text('This desk opens only through Cloudflare Access.', 403);
  await next();
});

async function sessionOf(c: Ctx) {
  const email = await companyEmail(c);
  const staff = email ? await svc.readStaffSession(c.var.deps, readCookie(c, SID), email) : null;
  const zone = staff ? zoneToKeep(c, staff.timeZone) : null;
  if (staff && zone) await svc.learnZone(c.var.deps, staff.memberId, zone);
  return staff;
}

/**
 * Signed-in staff only, with a role picked; `roles` narrows it further. Others go to sign-in, or get 403. Sales roles
 * get in only where `roles` names them, so a page added later is closed to them until someone decides otherwise.
 */
export function requireStaff(roles?: readonly StaffRole[]) {
  return createMiddleware<AppEnv>(async (c, next) => {
    const staff = await sessionOf(c);
    const here = new URL(c.req.url);
    const next_ = encodeURIComponent(here.pathname + here.search);
    if (!staff) return c.req.method === 'GET' ? c.redirect(`/signin?next=${next_}`, 303) : c.text('Sign in again.', 401);
    if (!staff.role) return c.redirect(`/signin/role?next=${next_}`, 303);
    const selling = SALES_ROLES.includes(staff.role);
    if (selling && here.pathname === '/' && c.req.method === 'GET') return c.redirect('/sales', 303);
    if (roles ? !roles.includes(staff.role) : selling) {
      const other = staff.roles.length > 1;
      return forbidden(
        c,
        'denied',
        `${ROLE_NAME[staff.role]} can’t open this page. ${other ? 'Switch role if one of yours can.' : 'If you need it, ask an admin.'}`,
        other ? (
          <LinkButton href={`/signin/role?next=${next_}`} kind="secondary">
            Switch role
          </LinkButton>
        ) : undefined,
      );
    }
    c.set('staff', staff);
    await next();
  });
}

function frame(c: Ctx, title: string, body: Child, status: 200 | 400 | 403 | 404 = 200) {
  const cfg = c.var.deps.config;
  return renderDesk(
    c,
    title,
    <SigninFrame adminHost={new URL(cfg.adminUrl).host} siteHost={new URL(cfg.siteUrl).host}>
      {body}
    </SigninFrame>,
    { status },
  );
}

async function jsonBody(c: Ctx): Promise<Record<string, unknown>> {
  try {
    const b = await c.req.json();
    return b && typeof b === 'object' ? (b as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

export function staffRoutes() {
  const r = new Hono<AppEnv>();

  r.get('/signin', async (c) => {
    const deps = c.var.deps;
    const next = safeNextPath(c.req.query('next'));
    const email = await companyEmail(c);
    const csrf = csrfToken(c);
    if (!email) return frame(c, 'Sign in', <DevAccountStep csrf={csrf} staffDomain={deps.config.staffDomain} next={next} />);
    const member = await svc.memberByEmail(deps, email);
    if (!member || member.state !== 'active') {
      return frame(c, 'Sign in', <NoAccount csrf={csrf} email={email} invited={member?.state === 'invited'} dev={isDevStandIn(c)} />);
    }
    const staff = await svc.readStaffSession(deps, readCookie(c, SID), email);
    if (staff) return c.redirect(staff.role ? next : `/signin/role?next=${encodeURIComponent(next)}`, 303);
    return frame(c, 'Sign in', <PasskeyStep csrf={csrf} email={email} dev={isDevStandIn(c)} welcome={c.req.query('welcome') === '1'} />);
  });

  r.post('/signin/account', async (c) => {
    if (!isDevStandIn(c)) return c.notFound();
    const deps = c.var.deps;
    const body = await c.req.parseBody();
    const email = str(body, 'email', 254).trim().toLowerCase();
    const next = safeNextPath(str(body, 'next', 500));
    if (!isStaffEmail(email, deps.config.staffDomain)) {
      const error = `Use your @${deps.config.staffDomain} account. Personal addresses are refused.`;
      return frame(c, 'Sign in', <DevAccountStep csrf={csrfToken(c)} staffDomain={deps.config.staffDomain} next={next} error={error} value={email} />, 400);
    }
    putCookie(c, DEV_ID, `${email}|${await deps.keys.sign('desk-dev-id', email)}`, { sameSite: 'Strict', maxAgeSec: STAFF.maxHours * 3600 });
    return c.redirect(next.startsWith('/onboarding/') ? next : `/signin?next=${encodeURIComponent(next)}`, 303);
  });

  r.post('/signin/account/clear', async (c) => {
    if (!isDevStandIn(c)) return c.notFound();
    dropCookie(c, DEV_ID);
    dropCookie(c, SID);
    return c.redirect('/signin', 303);
  });

  r.post('/signin/passkey/options', async (c) => {
    const deps = c.var.deps;
    const email = await companyEmail(c);
    const member = email ? await svc.memberByEmail(deps, email) : undefined;
    if (!member || member.state !== 'active') return c.json({ error: 'Sign in to your company account first.' }, 403);
    const opts = await svc.signinOptions(deps, member);
    if (!opts) return c.json({ error: 'This account has no passkey yet.' }, 403);
    putCookie(c, CHALLENGE, opts.challengeId, { sameSite: 'Strict', maxAgeSec: STAFF.challengeMinutes * 60 });
    return c.json({ options: opts.options });
  });

  r.post('/signin/passkey', async (c) => {
    const deps = c.var.deps;
    const email = await companyEmail(c);
    const member = email ? await svc.memberByEmail(deps, email) : undefined;
    const challengeId = readCookie(c, CHALLENGE);
    if (!member || !challengeId) return c.json({ error: 'Start again from the sign-in page.' }, 403);
    dropCookie(c, CHALLENGE);
    const body = await jsonBody(c);
    const result = await svc.verifySignin(deps, member, challengeId, body.response, {
      ipPrefix: ipPrefix(clientIp(c)),
      userAgent: c.req.header('user-agent') ?? '',
    });
    if (!result.ok) return c.json({ error: result.error }, 400);
    putCookie(c, SID, result.token, { sameSite: 'Strict', maxAgeSec: STAFF.maxHours * 3600 });
    const next = safeNextPath(typeof body.next === 'string' ? body.next : undefined);
    return c.json({ next: member.roles.length === 1 ? next : `/signin/role?next=${encodeURIComponent(next)}` });
  });

  r.get('/signin/role', async (c) => {
    const staff = await sessionOf(c);
    if (!staff) return c.redirect('/signin', 303);
    return frame(c, 'Pick a role', <RoleStep csrf={csrfToken(c)} roles={staff.roles} current={staff.role} next={safeNextPath(c.req.query('next'))} />);
  });

  r.post('/signin/role', async (c) => {
    const staff = await sessionOf(c);
    if (!staff) return c.redirect('/signin', 303);
    const body = await c.req.parseBody();
    const role = str(body, 'role', 40);
    const next = safeNextPath(str(body, 'next', 500));
    if (!isRole(role) || !(await svc.pickRole(c.var.deps, staff, role))) {
      return frame(c, 'Pick a role', <RoleStep csrf={csrfToken(c)} roles={staff.roles} current={staff.role} next={next} error="Pick one of your roles." />, 400);
    }
    return c.redirect(next, 303);
  });

  r.post('/signout', async (c) => {
    const staff = await sessionOf(c);
    if (staff) await svc.endStaffSession(c.var.deps, staff);
    dropCookie(c, SID);
    return c.redirect('/signin', 303);
  });

  /** The invited person, if the company account signed in is the one invited. */
  async function invited(c: Ctx, token: string) {
    const deps = c.var.deps;
    const member = await svc.openInvite(deps, token);
    if (!member) return { problem: 'gone' as const };
    const email = await companyEmail(c);
    if (!email) return { problem: 'account' as const };
    if (!(await svc.isSamePerson(deps, member, email))) return { problem: 'other' as const, email };
    return { member };
  }

  r.get('/onboarding/:token', async (c) => {
    const deps = c.var.deps;
    const token = c.req.param('token');
    const found = await invited(c, token);
    if (found.problem === 'gone') {
      return frame(
        c,
        'Invitation',
        <InviteProblem title="This invitation link has been used or has expired" signinLink>
          Ask the person who invited you for a new one. If you finished setting up, sign in.
        </InviteProblem>,
        404,
      );
    }
    if (found.problem === 'account') {
      return frame(c, 'Invitation', <DevAccountStep csrf={csrfToken(c)} staffDomain={deps.config.staffDomain} next={`/onboarding/${token}`} />);
    }
    if (found.problem === 'other') {
      return frame(
        c,
        'Invitation',
        <InviteProblem title="This invitation is for someone else">
          You’re signed in to Google Workspace as {found.email}. Open the link while signed in to the invited account.
        </InviteProblem>,
        403,
      );
    }
    const member = found.member!;
    const keys = await repo.passkeysOf(deps.db, member.id);
    const invite = await repo.findOpenInvite(deps.db, await deps.keys.hash('staff-invite', token), deps.now());
    return frame(
      c,
      'Set up your account',
      <Onboarding token={token} name={member.name} roles={member.roles} expiresAt={invite?.expiresAt ?? null} passkeys={keys} needed={STAFF.passkeysNeeded} />,
    );
  });

  r.post('/onboarding/:token/passkey/options', async (c) => {
    const found = await invited(c, c.req.param('token'));
    if (!found.member) return c.json({ error: 'Open the invitation link again.' }, 403);
    const opts = await svc.registrationOptions(c.var.deps, found.member);
    putCookie(c, CHALLENGE, opts.challengeId, { sameSite: 'Strict', maxAgeSec: STAFF.challengeMinutes * 60 });
    return c.json({ options: opts.options });
  });

  r.post('/onboarding/:token/passkey', async (c) => {
    const token = c.req.param('token');
    const found = await invited(c, token);
    const challengeId = readCookie(c, CHALLENGE);
    if (!found.member || !challengeId) return c.json({ error: 'Open the invitation link again.' }, 403);
    dropCookie(c, CHALLENGE);
    const body = await jsonBody(c);
    const result = await svc.addPasskey(c.var.deps, found.member, challengeId, body.response);
    if (!result.ok) return c.json({ error: result.error }, 400);
    return c.json({ next: result.activated ? '/signin?welcome=1' : `/onboarding/${token}` });
  });

  return r;
}
