/** J08 two-step sign-in, in a real browser: set up an app, give the second step on a new browser, renew codes, turn it off. */
import { expect, test } from '@playwright/test';
import { fromBase32, hotp, stepAt } from '../src/modules/identity/two-step-domain';
import { asNewVisitor, checkPage, mailCount, mailOf, pick, signIn, watch } from './helpers';

const WRONG = 'That code did not match. Check that your phone sets the time automatically, then try the newest code.';

test('two-step sign-in: set up, second step on a new browser, new codes, then off', async ({ browser }, info) => {
  const email = `twostep.${info.project.name}${Date.now() % 1e7}@members.example`;
  const open = async () => (await browser.newContext({ ...info.project.use, baseURL: info.project.use.baseURL })).newPage();
  const page = await open();
  const w = watch(page);
  await asNewVisitor(page, info);
  await signIn(page, email, { name: 'Ira Kapoor' });

  await page.goto('/account');
  await page.getByRole('link', { name: 'Turn on two-step sign-in' }).click();
  await expect(page.locator('h1')).toHaveText('Turn on two-step sign-in');
  await checkPage(page);
  await pick(page, 'method', 'app');
  await page.getByRole('button', { name: 'Continue' }).click();

  await expect(page.locator('h1')).toHaveText('Add your authenticator app');
  await expect(page.getByRole('img', { name: 'QR code for your authenticator app' })).toBeVisible();
  await expect(page.getByRole('list', { name: 'Steps' }).locator('[aria-current="step"]')).toContainText('Set up');
  await checkPage(page);
  const secret = fromBase32((await page.locator('main code').first().innerText()).replace(/\s/g, ''));
  const code = (offset = 0) => hotp(secret, stepAt(Date.now()) + offset);
  const now = await code();
  await page.locator('#f-code').fill(now.slice(0, 5) + String((Number(now[5]) + 5) % 10));
  await page.getByRole('button', { name: 'Check the code' }).click();
  await expect(page.getByText(WRONG).first()).toBeVisible();
  await page.locator('#f-code').fill(await code());
  await page.getByRole('button', { name: 'Check the code' }).click();

  await expect(page.locator('h1')).toHaveText('Save your backup codes');
  await checkPage(page);
  const codes = (await page.locator('ol.steps-list code').allInnerTexts()).map((t) => t.trim());
  expect(codes).toHaveLength(10);
  await page.getByRole('button', { name: 'Turn on two-step sign-in' }).click();
  await expect(page.getByText('Save your backup codes first. They are the only way in if you lose your phone.').first()).toBeVisible();
  const before = mailCount();
  await page.locator('#f-saved').check();
  await page.getByRole('button', { name: 'Turn on two-step sign-in' }).click();
  await expect(page.getByRole('status')).toHaveText('Two-step sign-in is on. We emailed you to confirm.');
  await expect(page.getByText('10 backup codes left.')).toBeVisible();
  await checkPage(page);
  await mailOf(email, 'A17', before);

  // Another browser: the email code alone isn't enough.
  const away = await open();
  const wa = watch(away);
  await asNewVisitor(away, info);
  await signIn(away, email);
  await expect(away).toHaveURL(/\/signin\/second-step/);
  await expect(away.locator('h2')).toHaveText('One more step');
  await checkPage(away);
  await expect(away.locator('#f-remember')).toBeChecked();
  // The code above took this step; the next one is accepted too.
  await away.locator('#f-code').fill(await code(1));
  await away.getByRole('button', { name: 'Continue' }).click();
  await expect(away).toHaveURL(/\/account$/);
  wa.expectClean();

  // New backup codes need the second step first, then replace the old ones once saved.
  await page.goto('/account/two-step');
  await page.getByRole('link', { name: 'Make new backup codes' }).click();
  await expect(page.locator('h1')).toHaveText('Confirm it’s you');
  await expect(page.locator('.sub')).toHaveText('Give your second step to make new backup codes. It counts for this one change.');
  await checkPage(page);
  await page.locator('#f-code').fill(codes[0]!);
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(page.locator('h1')).toHaveText('Your new backup codes');
  const fresh = (await page.locator('ol.steps-list code').allInnerTexts()).map((t) => t.trim());
  expect(fresh.some((c) => codes.includes(c))).toBe(false);
  await page.locator('#f-saved').check();
  await page.getByRole('button', { name: 'Use the new codes' }).click();
  await expect(page.getByRole('status')).toHaveText('Your new backup codes are saved. The old ones no longer work.');

  // A new sign-in email needs a second step from the last 10 minutes; the backup code just given counts.
  await page.goto('/account/email');
  await expect(page.locator('ol.steps-list li').first()).toHaveText('You give your second step, because two-step sign-in is on.');
  await checkPage(page);
  await page.goto('/account/two-step');

  // Turning it off asks again, for that one change.
  await page.getByRole('link', { name: 'Turn off two-step sign-in' }).click();
  await expect(page.locator('.sub')).toHaveText('Give your second step to turn off two-step sign-in. It counts for this one change.');
  await page.locator('#f-code').fill(codes[1]!);
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(page.getByText('That backup code did not match, or it was used already.').first()).toBeVisible();
  const off = mailCount();
  await page.locator('#f-code').fill(fresh[0]!);
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(page.getByRole('status')).toHaveText('Two-step sign-in is off. We emailed you to confirm.');
  await checkPage(page);
  await mailOf(email, 'A18', off);
  w.expectClean();
});

test('a business team member is reminded to turn on two-step sign-in', async ({ page }, info) => {
  const w = watch(page);
  await asNewVisitor(page, info);
  await signIn(page, 'riya@patangcrm.example', { as: 'business' });
  await page.goto('/business');
  const due = page.locator('.alert', { hasText: 'Turn on two-step sign-in by' });
  await expect(due).toContainText('After that, team changes and removal requests need it.');
  await checkPage(page);
  await due.getByRole('link', { name: 'Turn it on' }).click();
  await expect(page.locator('h1')).toHaveText('Turn on two-step sign-in');
  w.expectClean();
});
