/** Quarterly access review (O05): an admin confirms each person still needs their roles; nobody confirms their own. */
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { staffMembers } from '../../src/modules/staff/tables';
import { auditLog } from '../../src/platform/db/tables';
import { verifyAuditChain } from '../../src/platform/store';
import { deskBrowser } from '../desk';
import { type Browser, makeEnv, type TestEnv } from '../helpers';

let env: TestEnv;
let admin: Browser;
let meera = '';
let kiran = '';

const idOf = async (name: string) => (await env.deps.db.select({ id: staffMembers.id }).from(staffMembers).where(eq(staffMembers.name, name)))[0]!.id;

beforeAll(async () => {
  env = await makeEnv();
  admin = await deskBrowser(env, 'kiran', 'Kiran Joshi', 'admin');
  await deskBrowser(env, 'meera', 'Meera Iyer', 'moderator');
  kiran = await idOf('Kiran Joshi');
  meera = await idOf('Meera Iyer');
});
afterAll(() => env.close());

describe('quarterly access review', () => {
  it('shows who is confirmed this quarter and when it is due', async () => {
    const html = await (await admin.get('/team')).text();
    expect(html).toContain('Quarterly access review');
    expect(html).toContain('People confirmed: <span class="strong">0 of 2</span> · due 31 Dec 2026');
    expect(html).toContain('<td data-label="Access review">Due 31 Dec 2026</td>');
    const page = await (await admin.get(`/team/${meera}`)).text();
    expect(page).toContain('Do they still need Moderator?');
    expect(page).toContain(`action="/team/${meera}/confirm"`);
    // Their own access isn't theirs to confirm, so only Meera counts.
    expect(await (await admin.get('/my-work')).text()).toContain('1 person’s access to confirm this quarter');
  });

  it('records a confirmation in the audit log, never for oneself, and only by an admin', async () => {
    const mod = await deskBrowser(env, 'arjun', 'Arjun Kumar', 'moderator');
    expect((await mod.post(`/team/${meera}/confirm`, {})).status).toBe(403);
    const own = await admin.post(`/team/${kiran}/confirm`, {});
    expect(own.status).toBe(422);
    expect(await own.text()).toContain('You can’t confirm your own access. Ask another admin.');
    const res = await admin.post(`/team/${meera}/confirm`, {});
    expect(res.status).toBe(303);
    expect(res.headers.get('location')).toBe(`/team/${meera}?done=confirmed`);
    const page = await (await admin.get(`/team/${meera}?done=confirmed`)).text();
    expect(page).toContain('Confirmed for this quarter. It’s in the audit log.');
    expect(page).toContain('Confirmed for 2026 Q4 by Kiran Joshi on 21 Dec 2026.');
    expect(await (await admin.get('/team')).text()).toContain('<td data-label="Access review">Done, 21 Dec</td>');
    const logged = await env.deps.db.select().from(auditLog).where(and(eq(auditLog.action, 'staff.access_confirmed'), eq(auditLog.target, `staff:${meera}`)));
    expect(logged).toHaveLength(1);
    expect(logged[0]!.detail).toEqual({ quarter: '2026-Q4', roles: ['moderator'] });
    expect(await verifyAuditChain(env.deps.db)).toBeNull();
  });

  it('asks again after a change of roles, and again next quarter', async () => {
    expect((await admin.post(`/team/${meera}/roles`, [['roles', 'moderator'], ['roles', 'senior_moderator']])).status).toBe(303);
    expect(await (await admin.get(`/team/${meera}`)).text()).toContain('Do they still need Moderator and Senior moderator?');
    expect((await admin.post(`/team/${meera}/confirm`, {})).status).toBe(303);
    env.clock.advance(14 * 86_400_000);
    const next = await deskBrowser(env, 'kiran2', 'Kiran Rao', 'admin');
    const html = await (await next.get('/team')).text();
    expect(html).toContain('due 31 Mar 2027');
    expect(await (await next.get(`/team/${meera}`)).text()).toContain('They still need these roles');
  });
});
