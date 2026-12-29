/** Team (A05, O05): only admins manage access, nobody changes their own, and removing someone ends their sessions at once. */
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { staffMembers, staffPasskeys } from '../../src/modules/staff/tables';
import { auditLog } from '../../src/platform/db/tables';
import { deskBrowser, onboard } from '../desk';
import { Browser, DESK, makeEnv, type TestEnv } from '../helpers';

let env: TestEnv;
let admin: Browser;

beforeAll(async () => {
  env = await makeEnv();
  admin = await deskBrowser(env, 'arjun', 'Arjun Das', 'admin');
});
afterAll(() => env.close());

const html = async (b: Browser, path: string) => {
  const res = await b.get(path);
  return { status: res.status, text: await res.text() };
};
const idOf = (page: string, name: string) => page.match(new RegExp(`/team/([0-9a-f-]{36})">Manage<span class="visually-hidden"> ${name}<`))![1]!;
const linkIn = (page: string) => page.match(/id="f-link" class="input" readonly="" value="([^"]+)"/)![1]!;
const lastAudit = async (action: string) =>
  (await env.deps.db.select().from(auditLog).where(eq(auditLog.action, action))).at(-1);

describe('who can open it', () => {
  it('is for admins only, and is in their menu', async () => {
    const page = await html(admin, '/team');
    expect(page.status).toBe(200);
    expect(page.text).toContain('href="/team"');
    expect(page.text).toContain('Arjun Das');
    for (const [user, role] of [['neha', 'trust_lead'], ['meera', 'moderator'], ['sana', 'support']] as const) {
      const b = await deskBrowser(env, user, user, role);
      expect((await b.get('/team')).status, role).toBe(403);
      expect((await b.post('/team', { name: 'Someone New', email: 'new@naiview.com', roles: 'moderator' })).status, role).toBe(403);
    }
  });

  it('shows who can do what from the rules the desk enforces', async () => {
    const { text } = await html(admin, '/team');
    expect(text).toContain('Who can do what');
    expect(text).toContain('Add staff, change roles and confirm each person’s access every quarter');
    expect(text).toContain('Admins manage access but can’t decide reviews.');
    const row = text.slice(text.indexOf("Decide new reviews and reports"), text.indexOf("</tr>", text.indexOf("Decide new reviews and reports")));
    expect(row.match(/>Yes</g)).toHaveLength(3);
    expect(row.match(/>No</g)).toHaveLength(4);
  });
});

describe('adding a person', () => {
  it('checks the name, the company address and the roles', async () => {
    const res = await admin.post('/team', [['name', 'K'], ['email', 'kiran@gmail.com']]);
    expect(res.status).toBe(422);
    const text = await res.text();
    expect(text).toContain('Enter their full name.');
    expect(text).toContain('Staff sign in with an @naiview.com address.');
    expect(text).toContain('Pick at least one role.');
    const odd = await admin.post('/team', [['name', 'Kiran Rao'], ['email', 'kiran@naiview.com'], ['roles', 'owner']]);
    expect(odd.status).toBe(422);
  });

  it('makes a one-time link that only that person can use, and logs who asked', async () => {
    const res = await admin.post('/team', [['name', 'Kiran Rao'], ['email', 'Kiran@NaiView.com'], ['roles', 'moderator'], ['roles', 'senior_moderator']]);
    expect(res.status).toBe(200);
    const page = await res.text();
    expect(page).toContain('Sign-in link for Kiran Rao');
    expect(page).toContain('only when they open it signed in as kiran@naiview.com');
    const url = linkIn(page);
    expect(page).toContain('Invited');
    expect(page).toContain('0 of 2');
    expect((await lastAudit('staff.invited'))?.actorKind).toBe('staff');

    const list = (await html(admin, '/team')).text;
    expect(list).not.toContain(url);

    const kiran = await onboard(env, 'kiran@naiview.com', url);
    expect((await kiran.get('/signin/role')).status).toBe(200);
    expect((await html(admin, '/team')).text).toMatch(/Kiran Rao[\s\S]*?Moderator, Senior moderator[\s\S]*?Active/);
  });

  it('won’t add someone who is already on the team', async () => {
    const res = await admin.post('/team', [['name', 'Kiran R'], ['email', 'kiran@naiview.com'], ['roles', 'support']]);
    expect(res.status).toBe(422);
    expect(await res.text()).toContain('already on the team');
  });

  it('needs the form token', async () => {
    expect((await admin.post('/team', [['name', 'Ravi Kumar'], ['email', 'ravi@naiview.com'], ['roles', 'support']], { csrf: null })).status).toBe(403);
  });
});

describe('changing access', () => {
  it('changes roles, and someone working in a role they lost picks another', async () => {
    const tara = await deskBrowser(env, 'tara', 'Tara Bose', 'moderator');
    expect((await tara.get('/reviews')).status).toBe(200);
    const id = idOf((await html(admin, '/team')).text, 'Tara Bose');
    const res = await admin.post(`/team/${id}/roles`, [['roles', 'support']]);
    expect(res.status).toBe(303);
    expect((await html(admin, `/team/${id}?done=roles`)).text).toContain('Roles saved.');
    const after = await tara.get('/reviews');
    expect(after.status).toBe(303);
    expect(after.headers.get('location')).toMatch(/^\/signin\/role/);
    expect((await lastAudit('staff.roles_changed'))?.detail).toEqual({ from: ['moderator'], to: ['support'] });
    expect((await admin.post(`/team/${id}/roles`, [])).status).toBe(422);
  });

  it('never lets anyone change or remove themselves', async () => {
    const id = idOf((await html(admin, '/team')).text, 'Arjun Das');
    expect((await html(admin, `/team/${id}`)).text).toContain('This is you.');
    for (const path of ['roles', 'link', 'remove']) {
      const res = await admin.post(`/team/${id}/${path}`, [['roles', 'trust_lead'], ['confirm', 'yes']]);
      expect(res.status, path).toBe(422);
      expect(await res.text()).toContain('You can’t change your own access.');
    }
    const [me] = await env.deps.db.select().from(staffMembers).where(eq(staffMembers.id, id));
    expect(me!.roles).toEqual(['admin']);
    expect(me!.state).toBe('active');
  });

  it('removes access at once: sessions end, passkeys and links go, the log keeps it', async () => {
    const dev = await deskBrowser(env, 'dev', 'Dev Malhotra', 'moderator');
    const id = idOf((await html(admin, '/team')).text, 'Dev Malhotra');
    expect((await admin.post(`/team/${id}/remove`, {})).status).toBe(422);
    const res = await admin.post(`/team/${id}/remove`, { confirm: 'yes' });
    expect(res.status).toBe(303);
    expect(res.headers.get('location')).toBe('/team?done=removed');
    const next = await dev.get('/reviews');
    expect(next.status).toBe(303);
    expect(next.headers.get('location')).toMatch(/^\/signin/);
    expect(await env.deps.db.select().from(staffPasskeys).where(eq(staffPasskeys.memberId, id))).toHaveLength(0);
    const list = (await html(admin, '/team?done=removed')).text;
    expect(list).toContain('Access removed.');
    expect(list).toMatch(/1 person left the team: Dev Malhotra/);
    expect((await lastAudit('staff.removed'))?.target).toBe(`staff:${id}`);
    expect((await admin.post(`/team/${id}/remove`, { confirm: 'yes' })).status).toBe(422);
  });

  it('brings someone back with a new link when they are added again', async () => {
    const res = await admin.post('/team', [['name', 'Dev Malhotra'], ['email', 'dev@naiview.com'], ['roles', 'moderator']]);
    expect(res.status).toBe(200);
    const dev = await onboard(env, 'dev@naiview.com', linkIn(await res.text()));
    expect((await dev.get('/reviews')).status).toBe(200);
  });

  it('resets lost passkeys with a new link that closes the old one', async () => {
    const res = await admin.post('/team', [['name', 'Isha Nair'], ['email', 'isha@naiview.com'], ['roles', 'support']]);
    const first = linkIn(await res.text());
    const id = idOf((await html(admin, '/team')).text, 'Isha Nair');
    const again = await admin.post(`/team/${id}/link`, {});
    const second = linkIn(await again.text());
    expect(second).not.toBe(first);
    const stranger = new Browser(env, {}, DESK);
    expect((await stranger.get(new URL(first).pathname)).status).toBe(404);
    expect((await stranger.get(new URL(second).pathname)).status).toBe(200);
    const isha = await onboard(env, 'isha@naiview.com', second);
    expect((await isha.get('/scam-reports')).status).toBe(200);

    const reset = await admin.post(`/team/${id}/link`, {});
    expect(await reset.text()).toContain('Sign-in link for Isha Nair');
    expect((await isha.get('/scam-reports')).status).toBe(303);
    const [row] = await env.deps.db.select().from(staffMembers).where(and(eq(staffMembers.id, id), eq(staffMembers.state, 'invited')));
    expect(row).toBeDefined();
    expect((await lastAudit('staff.link_made'))?.detail).toEqual({ was: 'active' });
  });
});
