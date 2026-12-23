/** Who has a support case (H04): assign one by name (J11), hand yours over (J14), and a leaving teammate's cases move. */
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createEventBus } from '../../src/app';
import { activeWith } from '../../src/modules/staff';
import { assignCase } from '../../src/modules/support';
import { cases } from '../../src/modules/support/tables';
import { auditLog } from '../../src/platform/db/tables';
import { verifyAuditChain } from '../../src/platform/store';
import { deskBrowser } from '../desk';
import { Browser, makeEnv, type TestEnv } from '../helpers';

let env: TestEnv;
let kavya: Browser;
let sana: Browser;
let imran: Browser;
let admin: Browser;
const id: Record<string, string> = {};
let ref = '';
let second = '';

const deliver = () => createEventBus().drainAll(env.deps);
const caseOf = async (r: string) => (await env.deps.db.select().from(cases).where(eq(cases.ref, r)))[0]!;
const ask = { topic: 'my_review', subject: 'My review is still waiting', body: 'I wrote a review of Patang CRM two days ago and it still says it is being checked.', urgent: '' };

async function open(subject: string) {
  const res = await kavya.post('/support/new', { as: 'reviewer', ...ask, subject });
  return /C-\d{6}/.exec(res.headers.get('location') ?? '')![0];
}

beforeAll(async () => {
  env = await makeEnv();
  kavya = new Browser(env);
  await kavya.signIn('kavya@ankurtextiles.example', 'member', 'Kavya Nair');
  sana = await deskBrowser(env, 'sana', 'Sana Khan', 'support');
  imran = await deskBrowser(env, 'imran', 'Imran Sheikh', 'support');
  admin = await deskBrowser(env, 'asha', 'Asha Menon', 'admin');
  for (const p of await activeWith(env.deps, ['support', 'admin'])) id[p.name] = p.id;
  ref = await open('My review is still waiting');
  second = await open('Can’t change my display name');
  await deliver();
});
afterAll(() => env.close());

describe('assigning a case (H04, J11)', () => {
  it('lists only people on the support desk, and refuses anyone else', async () => {
    const html = await (await sana.get(`/support/cases/${ref}`)).text();
    expect(html).toContain('Give it to');
    expect(html).toContain('Imran Sheikh');
    expect(html).not.toContain(`value="${id['Asha Menon']}"`);
    expect(html).toContain('Nobody yet');
    const bad = await sana.post(`/support/cases/${ref}/assign`, { to: id['Asha Menon']! });
    expect(bad.status).toBe(422);
    expect(await bad.text()).toContain('Choose someone on the support desk.');
    expect((await sana.post(`/support/cases/${ref}/assign`, { to: 'not-an-id' })).status).toBe(422);
    expect((await sana.post('/support/cases/C-000000/assign', { to: id['Imran Sheikh']! })).status).toBe(404);
  });

  it('gives the case to a teammate, emails them, and shows who has it', async () => {
    const res = await sana.post(`/support/cases/${ref}/assign`, { to: id['Imran Sheikh']! });
    expect(res.headers.get('location')).toBe(`/support/cases/${ref}?done=assigned`);
    expect((await caseOf(ref)).agentId).toBe(id['Imran Sheikh']);
    await deliver();
    const mail = env.mailer.lastTo('imran@naiview.com', 'J11');
    expect(mail?.subject).toBe(`[${ref}] Assigned to you: My review is still waiting`);
    expect(mail?.text).toContain('Kavya Nair');
    expect(mail?.text).toContain(`/support/cases/${ref}`);
    expect(await (await sana.get(`/support/cases/${ref}?done=assigned`)).text()).toContain('Assigned. We emailed them.');
    expect(await (await sana.get('/support')).text()).toContain('· Imran Sheikh');
    expect(await (await imran.get('/support?show=mine')).text()).toContain(ref);

    const again = await sana.post(`/support/cases/${ref}/assign`, { to: id['Imran Sheikh']! });
    expect(again.headers.get('location')).toBe(`/support/cases/${ref}?done=same`);
    const [row] = await env.deps.db.select().from(auditLog).where(eq(auditLog.action, 'support.assigned'));
    expect(row?.detail).toMatchObject({ from: null, to: id['Imran Sheikh'] });
  });

  it('takes a case for yourself without emailing you', async () => {
    const before = env.mailer.sent.length;
    const res = await sana.post(`/support/cases/${second}/assign`, { to: id['Sana Khan']! });
    expect(res.headers.get('location')).toBe(`/support/cases/${second}?done=yours`);
    await deliver();
    expect(env.mailer.sent.slice(before).filter((m) => m.kind === 'J11')).toHaveLength(0);
  });

  it('won’t move a closed case', async () => {
    await env.deps.db.update(cases).set({ status: 'closed', dueAt: null }).where(eq(cases.ref, second));
    expect(await assignCase(env.deps, id['Sana Khan']!, second, id['Imran Sheikh']!)).toBe('not_open');
    expect((await sana.post(`/support/cases/${second}/assign`, { to: id['Imran Sheikh']! })).status).toBe(409);
    expect(await (await sana.get(`/support/cases/${second}`)).text()).not.toContain('Give it to');
    await env.deps.db.update(cases).set({ status: 'open', dueAt: new Date(env.deps.now().getTime() + 86_400_000) }).where(eq(cases.ref, second));
  });
});

describe('handing cases over (H04, J14)', () => {
  it('moves all of yours to one teammate and emails them the list', async () => {
    const mine = await (await sana.get('/support?show=mine')).text();
    expect(mine).toContain('Hand over your cases');
    expect(mine).not.toContain(`value="${id['Sana Khan']}"`);
    expect((await sana.post('/support/handover', { to: id['Sana Khan']! })).status).toBe(422);
    expect((await sana.post('/support/handover', { to: '' })).status).toBe(422);

    const res = await sana.post('/support/handover', { to: id['Imran Sheikh']! });
    expect(res.headers.get('location')).toBe('/support?show=mine&done=moved');
    expect((await caseOf(second)).agentId).toBe(id['Imran Sheikh']);
    await deliver();
    const mail = env.mailer.lastTo('imran@naiview.com', 'J14');
    expect(mail?.subject).toBe('1 case moved to you from Sana Khan');
    expect(mail?.text).toContain(`${second} · Can’t change my display name`);
    expect(mail?.text).toContain('/support?show=mine');
    const after = await (await sana.get('/support?show=mine&done=moved')).text();
    expect(after).toContain('Handed over. We emailed them the list.');
    expect(after).not.toContain('Hand over your cases');
  });
});

describe('when someone leaves the team', () => {
  it('asks who takes their cases, and moves them there', async () => {
    const page = await (await admin.get(`/team/${id['Imran Sheikh']}`)).text();
    expect(page).toContain('Their 2 open support cases go to');
    expect(page).toContain('Back to the queue');
    const bad = await admin.post(`/team/${id['Imran Sheikh']}/remove`, { confirm: 'yes', cases: id['Imran Sheikh']! });
    expect(bad.status).toBe(422);
    expect((await caseOf(ref)).agentId).toBe(id['Imran Sheikh']);

    const res = await admin.post(`/team/${id['Imran Sheikh']}/remove`, { confirm: 'yes', cases: id['Sana Khan']! });
    expect(res.headers.get('location')).toBe('/team?done=removed');
    expect((await caseOf(ref)).agentId).toBe(id['Sana Khan']);
    expect((await caseOf(second)).agentId).toBe(id['Sana Khan']);
    await deliver();
    const mail = env.mailer.lastTo('sana@naiview.com', 'J14');
    expect(mail?.subject).toBe('2 cases moved to you from Imran Sheikh');
  });

  it('puts them back in the queue when nobody is chosen', async () => {
    await env.deps.db.update(cases).set({ agentId: id['Sana Khan']! }).where(eq(cases.ref, ref));
    const res = await admin.post(`/team/${id['Sana Khan']}/remove`, { confirm: 'yes', cases: '' });
    expect(res.headers.get('location')).toBe('/team?done=removed');
    expect((await caseOf(ref)).agentId).toBeNull();
    expect((await caseOf(second)).agentId).toBeNull();
    expect(await verifyAuditChain(env.deps.db)).toBeNull();
  });
});
