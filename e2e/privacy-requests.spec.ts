/** A privacy request from the privacy page: checked in the browser, then its number by email and on the page (B09). */
import { expect, test } from '@playwright/test';
import { asNewVisitor, checkPage, mailCount, mailOf, signIn, watch } from './helpers';

test('ask about your data and see the request waiting', async ({ page }, info) => {
  const w = watch(page);
  const email = `ask-${info.project.name}@privacyask.example`;
  await asNewVisitor(page, info);
  await signIn(page, email, { name: 'Meher Kapoor' });
  await page.goto('/account/privacy');
  const card = page.getByRole('region', { name: 'Ask us about your data' });
  await expect(card).toContainText('We answer within 15 days');

  await card.getByRole('button', { name: 'Send request' }).click();
  await expect(page.locator('#error-summary')).toContainText('Choose what you’d like us to do.');
  await checkPage(page);

  const before = mailCount();
  await page.getByLabel('Correct something you hold about me').check();
  await page.getByLabel('Tell us more').fill('My old job title still shows on two of my reviews. Please change it to Finance lead.');
  await page.getByRole('button', { name: 'Send request' }).click();
  await expect(page.getByRole('status')).toContainText('Request sent. We’ve emailed you its number.');
  const mail = await mailOf(email, 'B09', before);
  const ref = /PR-[0-9A-Z]{6}/.exec(mail.subject)![0];
  await expect(page.getByRole('region', { name: 'Ask us about your data' })).toContainText(`${ref} · Correct something you hold about me`);
  await checkPage(page);
  w.expectClean();
});
