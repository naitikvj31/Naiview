/** The question bank (K11): a trust lead asks for an extra question, an admin approves it, and a reviewer answers it. */
import { expect, type Page, test } from '@playwright/test';
import { asNewVisitor, checkPage, DESK, joinDesk, pick, signIn, watch, writeReview } from './helpers';

const PRODUCT = 'hisaab-pro';
const WHY = 'Buyers keep asking support about this one.';

async function approveLatest(admin: Page, what: string) {
  await admin.goto(`${DESK}/approvals`);
  await expect(admin.getByText(what)).toBeVisible();
  await admin.getByRole('link', { name: /^Open QB-/ }).first().click();
  await expect(admin.getByRole('heading', { level: 1 })).toHaveText('Question bank');
  await checkPage(admin);
  await admin.getByRole('button', { name: /^Approve QB-/ }).first().click();
  await expect(admin.getByRole('status')).toContainText('Approved. New reviews follow it from now on.');
}

test('an extra question goes from the desk, through a second person, to a review and back off the form', async ({ browser, page }, info) => {
  test.setTimeout(150_000);
  const phone = info.project.name === 'phone';
  const other = async () => (await browser.newContext({ viewport: page.viewportSize(), isMobile: phone })).newPage();
  const w = watch(page);
  await joinDesk(page, 'Bina Solanki', 'bina@naiview.com', '/categories');
  await checkPage(page);
  await page.getByRole('link', { name: 'Questions of Accounting software' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Question bank');
  await expect(page.getByText('No extra questions. The form asks only the core questions.')).toBeVisible();
  await expect(page.getByRole('region', { name: 'Core questions' })).toContainText('fixed and can’t be changed');
  await checkPage(page);

  await page.getByLabel('Name', { exact: true }).fill('Best bank import');
  await page.getByRole('button', { name: 'Send for approval' }).click();
  await expect(page.locator('#error-summary')).toContainText('pushes people toward an answer');
  await checkPage(page);
  await page.getByLabel('Name', { exact: true }).fill('Bank import');
  await pick(page, 'kind', 'thumbs');
  await page.getByLabel('Why?').fill(WHY);
  await page.getByRole('button', { name: 'Send for approval' }).click();
  await expect(page.getByRole('status')).toContainText('Sent for approval.');
  await expect(page.getByRole('button', { name: /^Approve QB-/ })).toHaveCount(0);
  await expect(page.getByRole('button', { name: /^Withdraw QB-/ })).toBeVisible();
  await checkPage(page);

  const admin = await other();
  const a = watch(admin);
  await joinDesk(admin, 'Jatin Arora', 'jatin@naiview.com', '/approvals');
  await checkPage(admin);
  await approveLatest(admin, 'Add “Bank import”');

  const member = await other();
  const m = watch(member);
  await asNewVisitor(member, info);
  await signIn(member, `meenakshi.${info.project.name}@bankquestions.example`, { name: 'Meenakshi Rao' });
  await writeReview(member, PRODUCT, 'Month-end closing takes a day less');
  await member.locator('.stepper a[href="#step-3"]').click();
  const ask = member.getByRole('radiogroup', { name: 'Bank import' });
  await expect(ask).toBeVisible();
  await expect(member.getByText('They don’t show on your public review')).toBeVisible();
  await checkPage(member);
  await ask.locator('label:has(input[value="up"])').click();
  await member.locator('.stepper a[href="#step-5"]').click();
  await member.getByRole('button', { name: 'Send review' }).click();
  await expect(member).toHaveURL(/\/reviews\/sent\//);
  const answers = member.getByRole('region', { name: 'Your other answers' });
  await expect(answers).toContainText('Bank import');
  await expect(answers).toContainText('Liked it');
  await checkPage(member);
  m.expectClean();

  await page.goto(`${DESK}/question-bank?category=accounting`);
  await expect(page.getByRole('region', { name: 'Questions', exact: true })).toContainText('1 answer');
  await page.getByRole('link', { name: 'Change Bank import' }).click();
  await expect(page.getByText('Old reviews keep the words they answered.').first()).toBeVisible();
  await checkPage(page);
  await page.getByLabel('Why?').fill('Few people answered it this month.');
  await page.getByRole('button', { name: 'Ask to turn it off' }).click();
  await expect(page.getByRole('status')).toContainText('Sent for approval.');
  await approveLatest(admin, 'Turn off “Bank import”');
  await checkPage(admin);
  a.expectClean();

  await member.reload();
  await expect(answers).toContainText('Liked it');
  await page.goto(`${DESK}/question-bank?category=accounting`);
  await expect(page.getByRole('link', { name: 'Turn on Bank import' })).toBeVisible();
  await checkPage(page);
  w.expectClean();
});
