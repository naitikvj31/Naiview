/** Security incidents (X06): the desk opens one, works it, and every legal clock shows where it stands. */
import { like } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sweepSafety } from '../../src/modules/safety';
import { securityIncidents } from '../../src/modules/safety/tables';
import { teamOf } from '../../src/modules/staff';
import { auditLog } from '../../src/platform/db/tables';
import { deskBrowser } from '../desk';
import { type Browser, makeEnv, type TestEnv } from '../helpers';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
/** A datetime-local value; desk pages in tests read times in UTC. */
const local = (ms: number) => new Date(ms).toISOString().slice(0, 16);
const OPEN = {
  title: 'Flood of sign-in code requests from one network',
  severity: 'sev2',
  noticed: '',
  summary: 'Thousands of sign-in code requests from one hosting network. No account was entered.',
  breach: 'unknown',
};
const REVIEW = 'Code requests had no limit per network. Each network now gets 20 an hour, and a bot check after 5.';

let env: TestEnv;
let lead: Browser;
beforeAll(async () => {
  env = await makeEnv();
  lead = await deskBrowser(env, 'vikram', 'Vikram Rao', 'trust_lead');
});
afterAll(() => env.close());

async function open(over: Partial<typeof OPEN> = {}): Promise<number> {
  const res = await lead.post('/security-incidents/new', { ...OPEN, ...over });
  expect(res.status).toBe(303);
  return Number(/\/security-incidents\/(\d+)\?done=opened$/.exec(res.headers.get('location')!)![1]);
}
const page = async (n: number) => (await lead.get(`/security-incidents/${n}`)).text();

describe('security incidents', () => {
  it('opens one and runs the CERT-In clock from when it was noticed', async () => {
    const list = await (await lead.get('/security-incidents')).text();
    expect(list).toContain('No open incidents.');
    expect(list).toContain('href="/security-incidents"');

    const bad = await lead.post('/security-incidents/new', { ...OPEN, title: 'Too short', severity: 'sev9', noticed: local(env.clock.now.getTime() + HOUR) });
    expect(bad.status).toBe(422);
    const errors = await bad.text();
    for (const m of ['Write at least 10 characters.', 'Choose a severity.', 'It can’t be in the future.']) expect(errors).toContain(m);
    expect((await lead.post('/security-incidents/new', { ...OPEN, noticed: local(env.clock.now.getTime() - 8 * DAY) })).status).toBe(422);

    const n = await open({ noticed: local(env.clock.now.getTime() - 2 * HOUR) });
    const html = await page(n);
    expect(html).toContain(`Incident INC-000${n}`);
    expect(html).toContain('4 h left');
    expect(html).toContain('Breach not decided');
    expect(html).toContain('>Noticed</span>');
    expect(html).toContain('>Incident opened</span>');
    // The report text is in India time, since CERT-In reads it there.
    expect(html).toContain(`Our reference: INC-000${n}`);
    expect(html).toContain('Noticed: 21 Dec 2026, 9:30 am IST');
    // The opener leads.
    expect(html).toContain('Incident lead: Vikram Rao');
    const listed = await (await lead.get('/security-incidents')).text();
    expect(listed).toContain(`INC-000${n}: ${OPEN.title}`);
  });

  it('settles each clock once, and a breach starts the 72-hour clocks', async () => {
    const n = await open({ noticed: local(env.clock.now.getTime() - 7 * HOUR) });
    let html = await page(n);
    expect(html).toContain('Late by 1 h');
    // Breach clocks can't be settled before a breach is found.
    expect(html).not.toContain('<option value="board"');

    const told = await lead.post(`/security-incidents/${n}/notice`, { party: 'certin', how: 'told', 'notice-at': '', note: 'Form sent, their reference CERTIn-1234' });
    expect(told.headers.get('location')).toBe(`/security-incidents/${n}?done=notice#clocks`);
    html = await page(n);
    expect(html).toContain('>CERT-In told</span>');
    expect(html).toContain('Told 1 h late');
    expect(html).toContain('21 Dec 2026, 6:00 am: Form sent, their reference CERTIn-1234');
    expect(html).toContain('Form sent, their reference CERTIn-1234');
    expect(html).not.toContain('<option value="certin"');
    const again = await lead.post(`/security-incidents/${n}/notice`, { party: 'certin', how: 'told', 'notice-at': '', note: 'Sent it a second time' });
    expect(again.status).toBe(422);
    expect(await again.text()).toContain('Choose who.');

    expect((await lead.post(`/security-incidents/${n}/assess`, { severity: 'sev1', breach: 'yes', impact: 'About 30 people saw a bot check.' })).status).toBe(303);
    html = await page(n);
    expect(html).toContain('SEV2 to SEV1');
    expect(html).toContain('Not known yet to Yes');
    expect(html).toContain('About 30 people saw a bot check.');
    expect(html.match(/72 h left/g)?.length).toBe(2);
    expect(html).toContain('Not told yet');
    await lead.post(`/security-incidents/${n}/notice`, { party: 'eu', how: 'skipped', 'notice-at': '', note: 'No EU or UK residents affected' });
    html = await page(n);
    expect(html).toContain('>Not needed</span>');
    expect(html).toContain('No EU or UK residents affected');
  });

  it('closes only once contained, with a blameless review for SEV1 and SEV2', async () => {
    const n = await open();
    expect((await lead.post(`/security-incidents/${n}/close`, { review: REVIEW })).headers.get('location')).toBe(`/security-incidents/${n}?done=contain-first`);
    expect((await lead.post(`/security-incidents/${n}/contain`, {})).headers.get('location')).toBe(`/security-incidents/${n}?done=contained`);
    let html = await page(n);
    expect(html).toContain('Due 26 Dec 2026.');
    // Not while a legal question is open.
    const early = await lead.post(`/security-incidents/${n}/close`, { review: REVIEW });
    expect(early.status).toBe(422);
    expect(await early.text()).toContain('Decide if personal data was breached first.');
    await lead.post(`/security-incidents/${n}/assess`, { severity: 'sev2', breach: 'no', impact: '' });
    expect(await (await lead.post(`/security-incidents/${n}/close`, { review: REVIEW })).text()).toContain('Record CERT-In first: told, or not needed.');
    await lead.post(`/security-incidents/${n}/notice`, { party: 'certin', how: 'told', 'notice-at': '', note: 'Form sent, their reference CERTIn-77' });
    const none = await lead.post(`/security-incidents/${n}/close`, { review: '' });
    expect(none.status).toBe(422);
    expect(await none.text()).toContain('Write the review.');

    await lead.post(`/security-incidents/${n}/reopen`, {});
    expect(await page(n)).toContain('Contained?');
    await lead.post(`/security-incidents/${n}/contain`, {});
    expect((await lead.post(`/security-incidents/${n}/close`, { review: REVIEW })).headers.get('location')).toBe(`/security-incidents/${n}?done=closed`);
    html = await page(n);
    expect(html).toContain(REVIEW);
    expect(html).not.toContain(`/security-incidents/${n}/step"`);
    expect((await lead.post(`/security-incidents/${n}/step`, { at: '', step: 'Late note', detail: '' })).headers.get('location')).toBe(`/security-incidents/${n}?done=gone#timeline`);
    expect(await (await lead.get('/security-incidents?show=closed')).text()).toContain(`INC-000${n}`);

    // A SEV3 can close without one.
    const small = await open({ severity: 'sev3', title: 'One account taken over by a reused password', breach: 'no' });
    await lead.post(`/security-incidents/${small}/notice`, { party: 'certin', how: 'skipped', 'notice-at': '', note: 'Not on CERT-In’s list of reportable incidents' });
    await lead.post(`/security-incidents/${small}/contain`, {});
    expect((await lead.post(`/security-incidents/${small}/close`, { review: '' })).headers.get('location')).toBe(`/security-incidents/${small}?done=closed`);
    expect(await page(small)).toContain('No review written.');

    const actions = (await env.deps.db.select({ action: auditLog.action }).from(auditLog).where(like(auditLog.action, 'security.%'))).map((r) => r.action);
    for (const a of ['opened', 'notice', 'assessed', 'contained', 'reopened', 'closed']) expect(actions).toContain(`security.incident_${a}`);
  });

  it('gives roles only to people on the team', async () => {
    await deskBrowser(env, 'pooja', 'Pooja Nair', 'support');
    const pooja = (await teamOf(env.deps)).find((m) => m.name === 'Pooja Nair')!;
    const n = await open();
    const lone = await lead.post(`/security-incidents/${n}/roles`, { lead: '0190f0a0-0000-7000-8000-000000000000', comms: '', scribe: '' });
    expect(lone.status).toBe(422);
    expect(await lone.text()).toContain('Choose people who are on the team.');
    const me = (await teamOf(env.deps)).find((m) => m.name === 'Vikram Rao')!;
    expect((await lead.post(`/security-incidents/${n}/roles`, { lead: me.id, comms: pooja.id, scribe: '' })).status).toBe(303);
    const html = await page(n);
    expect(html).toContain('Lead: Vikram Rao. Communications: Pooja Nair. Notes: Nobody.');
  });

  it('is only for admins and trust leads', async () => {
    const mod = await deskBrowser(env, 'kunal', 'Kunal Shah', 'moderator');
    expect((await mod.get('/security-incidents')).status).toBe(403);
    expect((await mod.post('/security-incidents/new', OPEN)).status).toBe(403);
    expect(await (await mod.get('/trust-rules')).text()).not.toContain('href="/security-incidents"');
    const admin = await deskBrowser(env, 'asha', 'Asha Rao', 'admin');
    expect((await admin.get('/security-incidents')).status).toBe(200);
    expect((await lead.get('/security-incidents/9999')).status).toBe(404);
  });

  it('deletes closed incidents 3 years after closing; open ones stay', async () => {
    env.clock.advance(3 * 365 * DAY + DAY);
    const swept = await sweepSafety(env.deps);
    expect(swept.securityIncidents).toBe(2);
    const left = (await env.deps.db.select({ n: securityIncidents.number, state: securityIncidents.state }).from(securityIncidents)).map((r) => r.state);
    expect(left).toHaveLength(3);
    expect(left).not.toContain('closed');
  });
});
