/** Send reset link (Z02): support sends a member the reset link they could ask for themselves, with a logged reason. */
import { expect, test } from '@playwright/test';
import { asNewVisitor, checkPage, joinDesk, mailCount, mailOf, signIn, watch } from './helpers';

test('support sends a reset link, and it works', async ({ page, browser }, info) => {
  const phone = info.project.name === 'phone';
  const email = `omkar.${info.project.name}${Date.now() % 1e7}@kirantraders.example`;
  const other = await browser.newContext(phone ? { viewport: page.viewportSize()!, isMobile: true, hasTouch: true } : {});
  const member = await other.newPage();
  await asNewVisitor(member, info);
  await signIn(member, email, { name: 'Omkar Patil' });
  await member.goto('/account/password');
  await member.locator('#f-password').fill('green kites over the sea');
  let before = mailCount();
  await member.getByRole('button', { name: 'Add password' }).click();
  await member.locator('#f-code').fill(/\b(\d{6})\b/.exec((await mailOf(email, 'A23', before)).text)![1]!);
  await member.getByRole('button', { name: 'Add password' }).click();
  await expect(member).toHaveURL(/\/account#password$/);

  const w = watch(page);
  await joinDesk(page, 'Tahir Hussain', 'tahir@naiview.com', '/support');
  if (phone) await page.getByLabel('Desk menu').click();
  await page.getByRole('link', { name: 'People' }).filter({ visible: true }).first().click();
  await page.getByLabel('Name or full email address').fill(email);
  await page.getByRole('button', { name: 'Search' }).click();
  await page.getByRole('link', { name: 'Open Omkar Patil' }).click();
  const card = page.getByRole('region', { name: 'Password' });
  await expect(card).toContainText('There is no “see password” or “set password” here.');
  await checkPage(page);

  await card.getByRole('button', { name: 'Send reset link' }).click();
  await expect(page.getByText(/Write a reason of at least \d+ characters/).first()).toBeVisible();
  await page.locator('#f-reset-reason').fill('Case C-482130: they lost the phone with their password manager');
  before = mailCount();
  await page.getByRole('region', { name: 'Password' }).getByRole('button', { name: 'Send reset link' }).click();
  await expect(page.getByRole('status')).toHaveText('Reset link sent to their address. It works for 30 minutes.');
  await checkPage(page);
  w.expectClean();

  const path = /\/signin\/reset\/[A-Za-z0-9_-]{43}/.exec((await mailOf(email, 'A06', before)).text)![0];
  await member.goto(path);
  await expect(member.getByRole('heading', { name: 'Choose a new password' })).toBeVisible();
});
