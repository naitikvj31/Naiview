/** Questions and answers (C26 to C28): ask from the product page, answer, mark the answer that helped, report it, and a moderator removes it. */
import { expect, test } from '@playwright/test';
import { asNewVisitor, checkPage, joinDesk, mailCount, mailOf, signIn, watch } from './helpers';

test('ask a question, answer it, mark the answer that helped, then report it and remove it on the desk', async ({ page, browser }, info) => {
  const tag = `${info.project.name}${Date.now() % 1e7}`;
  const asker = `meena.${tag}@kirantraders.example`;
  const helper = `rohan.${tag}@leafyfoods.example`;
  const w = watch(page);
  await asNewVisitor(page, info);

  await page.goto('/products/saral-books/reviews');
  await page.getByRole('link', { name: /^Questions \(\d+\)$/ }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Questions about Saral Books');
  await checkPage(page);
  await page.getByRole('link', { name: 'Sign in to ask' }).click();
  await signIn(page, asker, { name: 'Meena Rao' });
  await expect(page).toHaveURL(/\/products\/saral-books\/questions$/);
  await page.locator('#f-question').fill('Is it good?');
  await page.getByRole('button', { name: 'Post question' }).click();
  await expect(page.locator('#error-summary')).toContainText('Write your question in at least 15 characters.');
  await checkPage(page);
  const question = `Can our CA open the books without a login of their own? ${tag}`;
  await page.locator('#f-question').fill(question);
  await page.locator('#f-details').fill('We file GST every month, and our CA works from another office.');
  await page.getByRole('button', { name: 'Post question' }).click();
  await expect(page.getByRole('status')).toHaveText('Your question is up. We’ll email you when someone answers.');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(question);
  await checkPage(page);
  const path = new URL(page.url()).pathname;

  // Another member answers.
  const other = await browser.newContext();
  const answerer = await other.newPage();
  const wa = watch(answerer);
  await asNewVisitor(answerer, info);
  await answerer.goto(path);
  await answerer.getByRole('link', { name: 'Sign in to answer' }).click();
  let before = mailCount();
  await signIn(answerer, helper, { name: 'Rohan Shah' });
  await expect(answerer).toHaveURL(new RegExp(`${path}$`));
  await answerer.locator('#f-answer').fill('Yes. Our CA has a read-only seat on the Pro plan and opens the books from her office every month.');
  await answerer.getByRole('button', { name: 'Post answer' }).click();
  await expect(answerer.getByRole('status')).toHaveText('Your answer is up. Thanks for sharing what you know.');
  await expect(answerer.getByText('You answered this on')).toBeVisible();
  await checkPage(answerer);
  const c26 = await mailOf(asker, 'C26', before);
  expect(c26.subject).toBe('Your question about Saral Books has an answer');

  // The asker marks it as the one that helped.
  before = mailCount();
  await page.goto(path);
  await page.getByRole('button', { name: /^This answer helped: answer 1, by Rohan S\.$/ }).click();
  await expect(page.getByRole('status')).toHaveText('Thanks. That answer now shows first.');
  await expect(page.getByText('Helped the asker')).toBeVisible();
  await checkPage(page);
  expect((await mailOf(helper, 'C27', before)).subject).toBe('Your answer helped someone');

  // Then reports it, and a moderator takes it down.
  await page.getByRole('link', { name: 'Report answer 1, by Rohan S.' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Report this answer');
  await checkPage(page);
  await page.getByLabel('Advertising or spam').check();
  await page.getByRole('button', { name: 'Send report' }).click();
  await expect(page.getByRole('status')).toHaveText('Thanks for the report. A moderator will look at it.');
  await expect(page.getByText('You reported this answer.')).toBeVisible();

  const desk = await browser.newContext();
  const mod = await desk.newPage();
  const wm = watch(mod);
  await joinDesk(mod, 'Qasim Ali', 'qasim@naiview.com', '/questions');
  await expect(mod.getByRole('heading', { level: 1 })).toHaveText('Questions and answers');
  await checkPage(mod);
  await mod.getByRole('link', { name: /^Open A-/ }).first().click();
  await expect(mod.getByText('Our CA has a read-only seat on the Pro plan')).toBeVisible();
  await checkPage(mod);
  before = mailCount();
  await mod.getByLabel('Rule it breaks').selectOption('spam');
  await mod.getByLabel('Note to the writer').fill('It reads as an offer from a reseller.');
  await mod.getByRole('button', { name: 'Remove and email the writer' }).click();
  await expect(mod.getByRole('status')).toContainText('is down. Its writer has an email with the reason.');
  const c28 = await mailOf(helper, 'C28', before);
  expect(c28.subject).toBe('We removed your answer on NaiView');
  expect(c28.text).toContain('It reads as an offer from a reseller.');

  await page.goto(path);
  await expect(page.getByRole('heading', { level: 2, name: 'No answers yet' })).toBeVisible();
  await checkPage(page);
  w.expectClean();
  wa.expectClean();
  wm.expectClean();
  await other.close();
  await desk.close();
});
