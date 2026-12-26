/** J09 account recovery, in a real browser: from the second step, the question, the 72-hour wait, and the stop link. */
import { expect, test } from '@playwright/test';
import { fromBase32, hotp, stepAt } from '../src/modules/identity/two-step-domain';
import { asNewVisitor, checkPage, mailCount, mailOf, pick, signIn, watch } from './helpers';

test('account recovery: lost second step, a wrong then right answer, the wait, and stopping it', async ({ browser }, info) => {
  const email = `recover.${info.project.name}${Date.now() % 1e7}@members.example`;
  const open = async () => (await browser.newContext({ ...info.project.use, baseURL: info.project.use.baseURL })).newPage();

  // Turn on two-step sign-in with an app, then lose it.
  const page = await open();
  await asNewVisitor(page, info);
  await signIn(page, email, { name: 'Dev Arora' });
  await page.goto('/account/two-step');
  await pick(page, 'method', 'app');
  await page.getByRole('button', { name: 'Continue' }).click();
  const secret = fromBase32((await page.locator('main code').first().innerText()).replace(/\s/g, ''));
  await page.locator('#f-code').fill(await hotp(secret, stepAt(Date.now())));
  await page.getByRole('button', { name: 'Check the code' }).click();
  await page.locator('#f-saved').check();
  await page.getByRole('button', { name: 'Turn on two-step sign-in' }).click();
  await expect(page.getByRole('status')).toHaveText('Two-step sign-in is on. We emailed you to confirm.');

  const away = await open();
  const w = watch(away);
  await asNewVisitor(away, info);
  await signIn(away, email);
  await expect(away).toHaveURL(/\/signin\/second-step/);
  await away.getByRole('link', { name: 'Recover your account' }).click();

  await expect(away.locator('h1')).toHaveText('Recover your account');
  await expect(away.locator('legend')).toHaveText('What can’t you reach?');
  await checkPage(away);
  await away.getByRole('button', { name: 'Continue' }).click();
  await expect(away.getByText('Choose what you can’t reach.').first()).toBeVisible();
  await pick(away, 'lost', 'second_step');
  await away.getByRole('button', { name: 'Continue' }).click();

  // A new account has no reviews, so the true answer is “None of these”.
  await expect(away.locator('.main h2')).toHaveText('Check it’s you');
  await checkPage(away);
  const wrong = (await away.locator('#f-answer option').allInnerTexts()).find((t) => t !== 'Choose…' && t !== 'None of these')!;
  await away.locator('#f-answer').selectOption({ label: wrong });
  await away.getByRole('button', { name: 'Continue' }).click();
  await expect(away.getByText('That answer doesn’t match. You have 1 try left').first()).toBeVisible();
  const before = mailCount();
  await away.locator('#f-answer').selectOption({ label: 'None of these' });
  await away.getByRole('button', { name: 'Continue' }).click();

  await expect(away.locator('.main h2')).toHaveText('For your safety, recovery takes 72 hours');
  await expect(away.getByText('Waiting until')).toBeVisible();
  await checkPage(away);
  const a13 = await mailOf(email, 'A13', before);
  const stop = /\/signin\/recover\/stop\/[^\s)]+/.exec(a13.text)![0];

  // The account's owner stops it from the email, with a press.
  const owner = await open();
  await owner.goto(stop);
  await expect(owner.locator('h1')).toHaveText('Stop this recovery?');
  await checkPage(owner);
  await owner.getByRole('button', { name: 'Stop recovery' }).click();
  await expect(owner.locator('h1')).toHaveText('Recovery stopped');

  await away.reload();
  await expect(away.locator('.main h2')).toHaveText('Recovery stopped');
  w.expectClean();
});
