/** Sign-in and password rules (Z04) on the desk: read-only, every number from the code that enforces it. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { EMAIL_CHANGE } from '../../src/modules/identity/email-change';
import { OTP, PASSWORD, SESSION_DAYS } from '../../src/modules/identity/domain';
import { STAFF } from '../../src/modules/staff';
import { EMAIL_DOMAIN_LISTS } from '../../src/platform/text';
import { deskBrowser } from '../desk';
import { makeEnv, type TestEnv } from '../helpers';

let env: TestEnv;
beforeAll(async () => {
  env = await makeEnv();
});
afterAll(() => env.close());

describe('sign-in rules', () => {
  it('shows the live numbers to admins and trust leads, from the nav', async () => {
    const admin = await deskBrowser(env, 'asha', 'Asha Rao', 'admin');
    const res = await admin.get('/sign-in-rules');
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('private, no-store');
    const page = await res.text();
    expect(page).toContain('href="/sign-in-rules"');
    expect(page).toContain(`${OTP.digits} digits, works for ${OTP.ttlMin} minutes`);
    expect(page).toContain(`${PASSWORD.min} to ${PASSWORD.max} characters`);
    expect(page).toContain(`password sign-in pauses ${PASSWORD.pauseMin} minutes after ${PASSWORD.failsBeforePause}`);
    expect(page).toContain(`Signed in for ${SESSION_DAYS} days`);
    expect(page).toContain(`Waits ${EMAIL_CHANGE.waitHours} hours, or ${EMAIL_CHANGE.newDeviceWaitHours}`);
    expect(page).toContain(`${STAFF.passkeysNeeded} passkeys, no password`);
    expect(page).toContain(`${EMAIL_DOMAIN_LISTS.free.length} free email services`);
    for (const d of ['gmail.com', 'rediffmail.com', 'mailinator.com']) expect(page).toContain(d);
    // What isn't built says so, instead of a switch that does nothing.
    expect(page.match(/Not built/g)?.length).toBe(1);
    expect(page).toContain('Optional: a passkey or an authenticator app, with 10 backup codes');
    expect(page).toContain('An owner can set 1 to 30 days, and a sign-out after 15 to 240 minutes without activity');
    expect(page).not.toMatch(/<form[^>]*sign-in-rules/);
    const lead = await deskBrowser(env, 'ravi', 'Ravi Iyer', 'trust_lead');
    expect((await lead.get('/sign-in-rules')).status).toBe(200);
  });

  it('is not for other roles', async () => {
    const mod = await deskBrowser(env, 'kunal', 'Kunal Shah', 'moderator');
    expect((await mod.get('/sign-in-rules')).status).toBe(403);
    expect(await (await mod.get('/trust-rules')).text()).not.toContain('href="/sign-in-rules"');
  });
});
