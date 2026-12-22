/** A02 and A03: a sign-in from a browser we don't know emails the person, and its link signs out every device. */
import { expect, test } from '@playwright/test';
import { asNewVisitor, checkPage, mailCount, mailOf, signIn, watch } from './helpers';

test('a new browser gets an email, and its link signs out every device', async ({ browser }, info) => {
  const email = `devices.${info.project.name}${Date.now() % 1e7}@members.example`;
  // Two contexts are two browsers: neither shares the other's cookies.
  const open = async () => (await browser.newContext({ ...info.project.use, baseURL: info.project.use.baseURL })).newPage();
  const home = await open();
  await asNewVisitor(home, info);
  await signIn(home, email, { name: 'Kabir Mehta' });

  const away = await open();
  const w = watch(away);
  await asNewVisitor(away, info);
  const before = mailCount();
  await signIn(away, email);
  const alert = await mailOf(email, 'A02', before);
  const link = new URL(/https?:\/\/\S*\/account\/secure\/[0-9a-f.-]+/.exec(alert.text)![0]);

  await away.goto('/account/this-was-me');
  await expect(away.locator('h1')).toHaveText('Thanks for checking');
  await checkPage(away);

  await away.goto(link.pathname);
  await expect(away.locator('h1')).toHaveText('Sign out every device?');
  await checkPage(away);
  const sent = mailCount();
  await away.getByRole('button', { name: 'Sign out every device' }).click();
  await expect(away.locator('h1')).toHaveText('Every device is signed out');
  await expect(away.locator('.status .sub')).toContainText('We signed out 2 devices.');
  await checkPage(away);
  await mailOf(email, 'A03', sent);

  await home.goto('/account');
  await expect(home).toHaveURL(/\/signin/);
  w.expectClean();
});
