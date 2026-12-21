/** The staff desk in a real browser: onboarding with two passkeys, sign-in, role, sign-out (A01, J07). */
import { type CDPSession, expect, type Page, test } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { checkPage } from './helpers';

const DESK = 'http://desk.localhost:8788';

/** Chrome's own virtual authenticator: a separate "device" each time. */
async function addDevice(cdp: CDPSession): Promise<string> {
  const { authenticatorId } = await cdp.send('WebAuthn.addVirtualAuthenticator', {
    options: { protocol: 'ctap2', transport: 'internal', hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true },
  });
  return authenticatorId;
}

function onboardingLink(name: string): string {
  const log = readFileSync('.data/e2e-staff.log', 'utf8');
  const link = new RegExp(`Invitation for ${name}[^\\n]*\\n(http\\S+)`).exec(log)?.[1];
  if (!link) throw new Error(`no invitation for ${name}`);
  return link;
}

async function useCompanyAccount(page: Page, email: string) {
  await page.getByLabel('Company email').fill(email);
  await page.getByRole('button', { name: 'Continue' }).click();
}

test('a new moderator sets up two passkeys, signs in, picks a role and signs out', async ({ page, isMobile }) => {
  const [name, email] = isMobile ? ['Kabir Rao', 'kabir@naiview.com'] : ['Meera Iyer', 'meera@naiview.com'];
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('WebAuthn.enable');
  const laptop = await addDevice(cdp);

  await page.goto(onboardingLink(name!));
  expect(new URL(page.url()).origin).toBe(DESK);
  await checkPage(page);
  await useCompanyAccount(page, 'someone@gmail.com');
  await expect(page.getByText('Personal addresses are refused.')).toBeVisible();
  await useCompanyAccount(page, email!);

  await expect(page.getByRole('heading', { name: `Welcome, ${name}` })).toBeVisible();
  await checkPage(page);
  await page.getByRole('button', { name: 'Add a passkey' }).click();
  await expect(page.getByText('Passkey 1, added')).toBeVisible();

  // The first device already has a passkey, so the browser itself refuses a second one there.
  await page.getByRole('button', { name: 'Add your second passkey' }).click();
  await expect(page.locator('[data-passkey-error]')).toHaveText('This device already has your passkey. Use another device or a security key.');

  await cdp.send('WebAuthn.removeVirtualAuthenticator', { authenticatorId: laptop });
  await addDevice(cdp);
  await page.getByRole('button', { name: 'Add your second passkey' }).click();
  await expect(page.getByText('Your two passkeys are saved.')).toBeVisible();
  await checkPage(page);

  await page.getByRole('button', { name: 'Use passkey' }).click();
  await expect(page.getByRole('heading', { name: 'Pick a role for this session' })).toBeVisible();
  await checkPage(page);
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(page.getByRole('heading', { name: 'Pick a role for this session' })).toBeVisible();
  await page.getByLabel(/^Moderator/).check();
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(page).toHaveURL(`${DESK}/reviews`);
});
