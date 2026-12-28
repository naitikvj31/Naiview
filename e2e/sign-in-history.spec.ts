/** X07 sign-in history: the account page lists the last 7 days of sign-ins, and each time the person confirmed it was them. */
import { expect, test } from '@playwright/test';
import { asNewVisitor, checkPage, mailCount, mailOf, signIn, watch } from './helpers';

test('the account page lists recent sign-ins and confirmations, with the country only', async ({ browser }, info) => {
  const email = `history.${info.project.name}${Date.now() % 1e7}@members.example`;
  // Two contexts are two browsers: neither shares the other's cookies.
  const open = async () => (await browser.newContext({ ...info.project.use, baseURL: info.project.use.baseURL })).newPage();
  const home = await open();
  const w = watch(home);
  await asNewVisitor(home, info, { 'x-test-country': 'IN' });
  await signIn(home, email, { name: 'Maya Sen' });

  await home.goto('/account');
  const card = home.getByRole('region', { name: 'Sign-in history, last 7 days' });
  await expect(card.getByRole('heading', { level: 2 })).toHaveText('Sign-in history, last 7 days');
  await expect(card.locator('tbody tr')).toHaveCount(1);
  await expect(card.locator('tbody tr').first()).toContainText('India');
  await expect(card.locator('tbody tr').first()).toContainText('Email code');
  await expect(card.locator('tbody tr').first()).toContainText('Signed in · new browser');
  // As shown, on both sizes: the date, a comma, a space, then the time.
  expect(await card.locator('tbody td').first().innerText()).toMatch(/^\d{1,2} [A-Z][a-z]{2} \d{4}, \d{1,2}:\d{2} [ap]m$/);
  await expect(card).toContainText('Places show only the country. We delete sign-ins 30 days after they end.');
  await checkPage(home);

  const away = await open();
  const wa = watch(away);
  await asNewVisitor(away, info, { 'x-test-country': 'GB' });
  await signIn(away, email);
  await away.goto('/account/password');
  const before = mailCount();
  await away.locator('#f-password').fill('green kites over the sea');
  await away.getByRole('button', { name: 'Add password' }).click();
  await expect(away.getByRole('heading', { level: 1 })).toHaveText('Confirm it’s you');
  await away.locator('#f-code').fill(/\b(\d{6})\b/.exec((await mailOf(email, 'A23', before)).text)![1]!);
  await away.getByRole('button', { name: 'Add password' }).click();
  await expect(away).toHaveURL(/\/account#password$/);

  const rows = away.getByRole('region', { name: 'Sign-in history, last 7 days' }).locator('tbody tr');
  await expect(rows).toHaveCount(3);
  await expect(rows.nth(0)).toContainText('United Kingdom');
  await expect(rows.nth(0)).toContainText('Email code');
  await expect(rows.nth(0)).toContainText('Confirmed it’s you to add a password');
  await expect(rows.nth(1)).toContainText('United Kingdom');
  await expect(rows.nth(1)).toContainText('Signed in · new browser');
  await expect(rows.nth(2)).toContainText('India');
  await checkPage(away);

  // The first browser sees the same history.
  await home.reload();
  await expect(card.locator('tbody tr')).toHaveCount(3);
  await expect(card.locator('tbody tr').filter({ hasText: 'India' })).toHaveCount(1);
  wa.expectClean();
  w.expectClean();
});
