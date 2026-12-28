/** Emails write dates in the reader's own time zone: the browser tells us, and the account keeps it. */
import { expect, test } from '@playwright/test';
import { asNewVisitor, checkPage, codeFor, mailCount, mailOf, signIn, watch } from './helpers';

// Whatever the hour, it is another day there than in UTC.
const ZONE = new Date().getUTCHours() < 12 ? 'Etc/GMT+12' : 'Pacific/Kiritimati';
test.use({ timezoneId: ZONE });

const inMonth = (timeZone: string) => new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone }).format(new Date(Date.now() + 30 * 86_400_000)).replace('Sept', 'Sep');

test('an email about your account names the day where you are', async ({ page }, info) => {
  const email = `zones.${info.project.name}${Date.now() % 1e7}@members.example`;
  const w = watch(page);
  await asNewVisitor(page, info);
  await signIn(page, email, { name: 'Tarini Sen' });
  await page.goto('/account/privacy');
  await page.locator('#f-word').fill('delete');
  let before = mailCount();
  await page.getByRole('button', { name: 'Delete my account' }).click();
  await expect(page).toHaveURL(/\/account\/privacy\/confirm\//);
  await checkPage(page);
  const code = await codeFor(email, before, ['A23']);
  before = mailCount();
  await page.locator('#f-code').fill(code);
  await page.locator('main form button[type=submit]').first().click();
  await expect(page).toHaveURL(/done=delete/);
  await checkPage(page);

  const mail = await mailOf(email, 'B03', before);
  expect(mail.text).toContain(inMonth(ZONE));
  expect(mail.text).not.toContain(inMonth('UTC'));
  w.expectClean();
});
