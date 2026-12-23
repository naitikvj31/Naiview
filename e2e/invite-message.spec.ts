/** A business writes its own invite message and reminder (K07), tests it, saves it, and the next invite uses it. */
import { expect, test } from '@playwright/test';
import { asNewVisitor, checkPage, mailCount, mailOf, signIn, watch } from './helpers';

const SLUG = 'meghdoot-crm';
const OWNER = 'arvind@meghdoot.example';

test('a business writes its own invite message, and the next invite uses it', async ({ page }, info) => {
  const tag = `${info.project.name}${Date.now() % 1e7}`;
  const w = watch(page);
  await asNewVisitor(page, info);
  await signIn(page, OWNER, { as: 'business' });
  await page.goto(`/business/listings/${SLUG}/invites`);
  await page.getByRole('link', { name: 'message and reminder' }).click();
  await expect(page).toHaveURL(new RegExp(`/business/listings/${SLUG}/invites/message$`));
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Message and reminder');
  await checkPage(page);

  // Asking for a rating is refused, and the page says what to remove.
  await page.locator('#f-body').fill('Hi {first_name}, please leave us a 5 star review today: {link}');
  await page.getByRole('button', { name: 'Save message' }).click();
  await expect(page.locator('#error-summary')).toContainText('Remove “5 star”.');
  await expect(page.locator('#f-body')).toHaveAttribute('aria-invalid', 'true');
  await checkPage(page);

  await page.locator('#f-subject').fill(`Quick question, {first_name} ${tag}`);
  await page.locator('#f-body').fill('Hi {first_name}, would you review {product}? Good or bad, it helps other buyers choose.\nIt takes 4 minutes: {link}');
  await page.locator('#f-sign_off').fill('Arvind, Meghdoot');
  await page.locator('#f-remind_days').fill('3');
  await page.getByRole('button', { name: 'Update preview' }).click();
  const preview = page.getByLabel('Email preview');
  await expect(preview).toContainText(`Quick question, Kabir ${tag}`);
  await expect(preview).toContainText('Hi Kabir, would you review Meghdoot CRM?');
  await expect(page.getByText('Day 0: link sent · day 3: reminder')).toBeVisible();

  const testBefore = mailCount();
  await page.getByRole('button', { name: 'Send me a test' }).click();
  await expect(page.locator('.alert-ok')).toContainText('Test sent to your email, with the words above.');
  const test = await mailOf(OWNER, 'E05', testBefore);
  expect(test.subject).toBe(`Test: Quick question, Arvind ${tag}`);

  await page.getByRole('button', { name: 'Save message' }).click();
  await expect(page.locator('.alert-ok')).toHaveText('Saved. New links use this message from now. Links already sent keep the message they had.');
  await checkPage(page);

  // The next invite carries the saved words, with the link where the business put it.
  await page.getByRole('link', { name: 'Back to invite customers' }).click();
  const customer = `kabir.${tag}@kirantraders.example`;
  const before = mailCount();
  await page.locator('#f-first_name').fill('Kabir');
  await page.locator('#f-email').fill(customer);
  await page.locator('#f-consent').check();
  await page.getByRole('button', { name: 'Send invite' }).click();
  await expect(page.locator('.alert-ok')).toHaveText('Invite sent. It shows in the list below.');
  const invite = await mailOf(customer, 'E01', before);
  expect(invite.subject).toBe(`Quick question, Kabir ${tag}`);
  expect(invite.text).toMatch(/It takes 4 minutes: \S+\/r\/[A-Za-z0-9_-]{20}/);
  expect(invite.text).toContain('Arvind, Meghdoot');
  await w.expectClean();
});
