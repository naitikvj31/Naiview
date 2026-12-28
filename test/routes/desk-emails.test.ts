/** Email templates on the desk (A06): every email listed by group, and one email's words with its sample values. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { EMAILS } from '../../src/views/email/templates';
import { deskBrowser } from '../desk';
import { type Browser, makeEnv, type TestEnv } from '../helpers';

let env: TestEnv;
let lead: Browser;

beforeAll(async () => {
  env = await makeEnv();
  lead = await deskBrowser(env, 'neha', 'Neha Pillai', 'trust_lead');
});
afterAll(() => env.close());

describe('email templates', () => {
  it('lists every email, and a group on its own', async () => {
    const html = await (await lead.get('/emails')).text();
    expect(html).toContain(`${Object.keys(EMAILS).length} emails`);
    expect(html).toContain('href="/emails/A13"');
    const group = await (await lead.get('/emails?group=J')).text();
    expect(group).toContain('in Support cases');
    expect(group).not.toContain('href="/emails/A13"');
  });

  it('shows one email’s subject and words with the sample values', async () => {
    const html = await (await lead.get('/emails/A13')).text();
    expect(html).toContain('Subject: Someone asked to recover your NaiView account');
    expect(html).toContain('Stop recovery');
    expect((await lead.get('/emails/ZZ99')).status).toBe(404);
  });

  it('shows which emails have Hindi, and reads one in either language', async () => {
    const html = await (await lead.get('/emails')).text();
    expect(html).toContain('href="/emails/A01?lang=hi"');
    expect(html).not.toContain('href="/emails/K14?lang=hi"');
    expect(html).not.toContain('Hindi is off for now');
    const hindi = await (await lead.get('/emails/A01?lang=hi')).text();
    expect(hindi).toContain('<span lang="hi">482913 आपका NaiView कोड है</span>');
    expect(await (await lead.get('/emails/A01')).text()).toContain('Subject: 482913 is your NaiView code');
    const none = await (await lead.get('/emails/K14?lang=hi')).text();
    expect(none).toContain('There is no Hindi for this email, so it always goes in English.');
    expect(none).not.toMatch(/[\u0900-\u097f]/);
  });

  it('is for support, trust leads and admins', async () => {
    const mod = await deskBrowser(env, 'meera', 'Meera Iyer', 'moderator');
    expect((await mod.get('/emails')).status).toBe(403);
    const sup = await deskBrowser(env, 'sana', 'Sana Khan', 'support');
    expect((await sup.get('/emails/A01')).status).toBe(200);
  });
});
