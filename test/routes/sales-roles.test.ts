/** Sales roles: never held with a role that decides reviews, and closed to every desk page that isn't named for them. */
import { eq, sql } from 'drizzle-orm';
import { Hono } from 'hono';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { deskRoutes } from '../../src/modules/desk';
import { changeRoles, confirmAccess, inviteMember, requireStaff, type StaffRole } from '../../src/modules/staff';
import { staffAccessReviews, staffMembers } from '../../src/modules/staff/tables';
import type { AppEnv } from '../../src/platform/http/context';
import { deskBrowser } from '../desk';
import { type Browser, DESK, makeEnv, type TestEnv } from '../helpers';

let env: TestEnv;
let admin: Browser;
const SALES: StaffRole[] = ['sales', 'sales_manager'];
const JUDGES: StaffRole[] = ['moderator', 'senior_moderator', 'trust_lead', 'support'];
const CLASH = /A sales role can’t go with a moderator, senior moderator, trust lead or support role/;

beforeAll(async () => {
  env = await makeEnv();
  admin = await deskBrowser(env, 'arjun', 'Arjun Das', 'admin');
});
afterAll(() => env.close());

const memberOf = async (name: string) => (await env.deps.db.select().from(staffMembers).where(eq(staffMembers.name, name)))[0]!;

describe('one person never sells and decides', () => {
  it('refuses every mix in an invite, on the page and in the service', async () => {
    for (const a of SALES) {
      for (const b of JUDGES) {
        const res = await admin.post('/team', [['name', 'Mixed Role'], ['email', 'mixed@naiview.com'], ['roles', a], ['roles', b]]);
        expect(res.status, `${a} + ${b}`).toBe(422);
        expect(await res.text()).toMatch(CLASH);
        await expect(inviteMember(env.deps, { email: 'mixed@naiview.com', name: 'Mixed Role', roles: [a, b], invitedBy: null })).rejects.toThrow(CLASH);
      }
    }
    expect((await admin.post('/team', [['name', 'Both Sales'], ['email', 'both@naiview.com'], ['roles', 'sales'], ['roles', 'sales_manager']])).status).toBe(200);
  });

  it('refuses a mix when roles change', async () => {
    await deskBrowser(env, 'mod', 'Mod Person', 'moderator');
    const { id } = await memberOf('Mod Person');
    const by = (await memberOf('Arjun Das')).id;
    expect(await changeRoles(env.deps, by, id, ['moderator', 'sales'])).toMatchObject({ ok: false, error: expect.stringMatching(CLASH) });
    const res = await admin.post(`/team/${id}/roles`, [['roles', 'moderator'], ['roles', 'sales_manager']]);
    expect(res.status).toBe(422);
    expect(await res.text()).toMatch(CLASH);
    expect((await memberOf('Mod Person')).roles).toEqual(['moderator']);
  });

  it('refuses it in the database too, for members and for the quarterly review', async () => {
    const { id } = await memberOf('Mod Person');
    const by = (await memberOf('Arjun Das')).id;
    const review = (roles: StaffRole[], quarter: string) =>
      env.deps.db.insert(staffAccessReviews).values({ id: crypto.randomUUID(), memberId: id, quarter, roles, reviewedBy: by, reviewedAt: env.clock.now });
    for (const a of SALES) {
      for (const b of JUDGES) {
        await expect(env.deps.db.update(staffMembers).set({ roles: [b, a] }).where(eq(staffMembers.id, id)), `${a} + ${b}`).rejects.toThrow();
        await expect(review([a, b], '2025-Q1')).rejects.toThrow();
      }
    }
    await review(['sales', 'admin'], '2025-Q1');
  });

  it('won’t confirm a mix that got in some other way', async () => {
    const { id } = await memberOf('Mod Person');
    const by = (await memberOf('Arjun Das')).id;
    await env.deps.db.execute(sql`alter table staff.members drop constraint staff_members_sales_apart_ck`);
    await env.deps.db.update(staffMembers).set({ roles: ['moderator', 'sales'] }).where(eq(staffMembers.id, id));
    expect(await confirmAccess(env.deps, by, id)).toMatchObject({ ok: false, error: expect.stringMatching(CLASH) });
    await env.deps.db.update(staffMembers).set({ roles: ['moderator'] }).where(eq(staffMembers.id, id));
    await env.deps.db.execute(
      sql`alter table staff.members add constraint staff_members_sales_apart_ck check (not ((roles @> '["sales"]' or roles @> '["sales_manager"]') and (roles @> '["moderator"]' or roles @> '["senior_moderator"]' or roles @> '["trust_lead"]' or roles @> '["support"]')))`,
    );
  });
});

describe('what sales people can open', () => {
  /** A value the parameter's own pattern accepts, so the request reaches the route and not a 404 beside it. */
  const sample = (pattern?: string) =>
    pattern ? pattern.replace(/\(([^|()]*)(?:\|[^()]*)?\)/g, '$1').split('|')[0]!.replace(/\[([^\]]+)\](?:\{(\d+)(?:,\d*)?\})?/g, (_m, chars: string, n?: string) => chars[0]!.repeat(Number(n ?? 1))) : '0190b0a0-0000-7000-8000-000000000000';
  /** Every address of the desk, from its own route table, so a page added later is walked too. */
  const walk = [...new Map(deskRoutes().routes.filter((r) => r.method === 'GET' || r.method === 'POST').map((r) => [`${r.method} ${r.path}`, r])).values()].map((r) => ({
    method: r.method,
    path: r.path,
    url: r.path.replace(/:[A-Za-z]+(?:\{((?:[^{}]|\{[^}]*\})*)\})?\??/g, (_m, pattern?: string) => sample(pattern)),
  }));
  /** What each role may open. Anything else must answer 403 before it reads a thing. */
  const FOR_ALL = [
    'GET /sales', 'GET /sales/new', 'POST /sales/new', 'GET /sales/import', 'POST /sales/import', 'GET /sales/do-not-contact', 'POST /sales/do-not-contact',
    'GET /sales/leads/:ref', 'POST /sales/leads/:ref/plan', 'POST /sales/leads/:ref/stage', 'POST /sales/leads/:ref/notes', 'POST /sales/leads/:ref/contacts', 'POST /sales/leads/:ref/contacts/:id/show',
    'POST /sales/leads/:ref/contacts/:id/consent', 'POST /sales/leads/:ref/contacts/:id/delete', 'POST /sales/leads/:ref/contacts/:id/stop', 'POST /sales/leads/:ref/proposals',
    'GET /sales/proposals', 'GET /sales/proposals/:ref', 'POST /sales/proposals/:ref/approve', 'POST /sales/proposals/:ref/refuse', 'POST /sales/proposals/:ref/send', 'POST /sales/proposals/:ref/withdraw',
    'GET /businesses', 'GET /businesses/:id',
  ];
  const FOR_MANAGERS = ['POST /sales/target', 'POST /sales/leads/:ref/owner'];

  it.each([
    ['sales', FOR_ALL],
    ['sales_manager', [...FOR_ALL, ...FOR_MANAGERS]],
  ] as const)('walks every desk address as %s: only the sales pages open', async (role, may) => {
    expect(walk.length).toBeGreaterThan(200);
    const b = await deskBrowser(env, `walk.${role.replace('_', '')}`, `Walk ${role}`, role);
    const opened: string[] = [];
    for (const r of walk) {
      const res = r.method === 'GET' ? await b.get(r.url) : await b.post(r.url, {});
      if (res.status !== 403) opened.push(`${r.method} ${r.path}`);
    }
    // The desk's home sends them to their own.
    expect(opened.sort()).toEqual([...may, 'GET /'].sort());
    const home = await b.get('/');
    expect(home.status).toBe(303);
    expect(home.headers.get('location')).toBe('/sales');
  }, 120_000);

  it('refuses them on a new page nobody thought about, while others get in', async () => {
    const app = new Hono<AppEnv>();
    app.use('*', async (c, next) => {
      c.set('deps', env.deps);
      await next();
    });
    app.get('/added-later', requireStaff(), (c) => c.text('open'));
    const open = async (user: string, role: StaffRole) => {
      const b = await deskBrowser(env, user, user, role);
      return (await app.request(`${DESK}/added-later`, { headers: { cookie: [...b.cookies].map(([k, v]) => `${k}=${v}`).join('; ') } })).status;
    };
    expect(await open('later.sales', 'sales')).toBe(403);
    expect(await open('later.manager', 'sales_manager')).toBe(403);
    expect(await open('later.support', 'support')).toBe(200);
  });

  it('keeps the sales desk from everyone else, except what an admin and the trust lead need', async () => {
    const sales = walk.filter((r) => r.path.startsWith('/sales'));
    const may: Partial<Record<StaffRole, string[]>> = {
      trust_lead: ['GET /sales/notes'],
      admin: ['GET /sales/proposals/:ref', 'POST /sales/proposals/:ref/approve', 'POST /sales/proposals/:ref/refuse'],
    };
    for (const role of ['moderator', 'senior_moderator', 'support', 'trust_lead', 'admin'] as const) {
      const b = await deskBrowser(env, `other.${role.replace('_', '')}`, `Other ${role}`, role);
      const opened: string[] = [];
      for (const r of sales) if ((r.method === 'GET' ? await b.get(r.url) : await b.post(r.url, {})).status !== 403) opened.push(`${r.method} ${r.path}`);
      expect(opened.sort(), role).toEqual((may[role] ?? []).sort());
    }
  });

  it('shows them only the sales menu, on a desk with its own name', async () => {
    const b = await deskBrowser(env, 'menu', 'Menu Seller', 'sales');
    const page = await (await b.get('/sales')).text();
    expect(page).toContain('NaiView Sales desk');
    for (const hidden of ['Trust desk', 'href="/reviews"', 'href="/people"', 'href="/support"', 'href="/reports"', 'href="/clusters"', 'Risk']) expect(page).not.toContain(hidden);
  });
});
