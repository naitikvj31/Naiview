/** The community: ask about a category, answer and name a product, follow, mark the answer that helped, and take a post down on the desk. */
import { expect, test } from '@playwright/test';
import { asNewVisitor, checkPage, joinDesk, mailCount, mailOf, signIn, watch } from './helpers';

test('ask in a category, answer it naming a listed product, follow it, mark the answer, and remove it on the desk', async ({ page, browser }, info) => {
  test.setTimeout(120_000);
  const tag = `${info.project.name}${Date.now() % 1e7}`;
  const asker = `community.ask.${tag}@kirantraders.example`;
  const helper = `community.help.${tag}@leafyfoods.example`;
  const w = watch(page);
  await asNewVisitor(page, info);

  await page.goto('/categories/accounting');
  await page.getByRole('link', { name: 'Questions about accounting software' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Questions about accounting software');
  await checkPage(page);
  await page.getByRole('link', { name: 'Ask a question' }).click();
  await signIn(page, asker, { name: 'Meena Rao' });
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Ask about accounting software');
  await page.locator('#f-question').fill('Offline?');
  await page.getByRole('button', { name: 'Post question' }).click();
  await expect(page.locator('#error-summary')).toContainText('Write your question in at least 15 characters.');
  await checkPage(page);
  const question = `Which billing app works offline for shop ${tag}?`;
  await page.locator('#f-question').fill(question);
  await page.locator('#f-details').fill('Our line drops twice a day.');
  await page.locator('#f-choices').fill('Saral Books\nA notebook');
  await page.getByRole('button', { name: 'Post question' }).click();
  await expect(page.getByRole('status')).toHaveText('Your question is up. We’ll email you when someone answers.');
  await checkPage(page);
  const mine = new URL(page.url()).pathname;
  await page.getByRole('link', { name: 'Back to the question page' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(question);
  await checkPage(page);
  const path = new URL(page.url()).pathname;
  await expect(page.getByText('Counts show from 5 votes.')).toBeVisible();
  await page.getByRole('link', { name: 'Vote', exact: true }).click();
  await expect(page.getByText('You can vote once your account is 7 days old.')).toBeVisible();
  await checkPage(page);

  // The hub shows it to anyone.
  const other = await browser.newContext();
  const answerer = await other.newPage();
  const wa = watch(answerer);
  await asNewVisitor(answerer, info);
  await answerer.goto('/community');
  await checkPage(answerer);
  await answerer.getByRole('link', { name: /^Unanswered/ }).click();
  await checkPage(answerer);
  await answerer.getByRole('link', { name: question }).click();
  await answerer.getByRole('link', { name: 'Answer this question' }).click();
  let before = mailCount();
  await signIn(answerer, helper, { name: 'Rohan Shah' });
  await answerer.locator('#f-answer').fill('Saral Books saves bills on the phone and sends them when the line is back.');
  await answerer.locator('#f-products').fill('Rival Books');
  await answerer.getByRole('button', { name: 'Post answer' }).click();
  await expect(answerer.locator('#error-summary')).toContainText('“Rival Books” isn’t listed on NaiView.');
  await checkPage(answerer);
  await answerer.locator('#f-products').fill('Saral Books');
  await answerer.getByRole('button', { name: 'Post answer' }).click();
  await expect(answerer.getByRole('status')).toHaveText('Your answer is up. Thanks for sharing what you know.');
  expect((await mailOf(asker, 'C26', before)).subject).toBe('Your question about accounting software has an answer');

  await answerer.goto(`${mine.replace(/answer$/, 'follow')}`);
  await checkPage(answerer);
  await answerer.getByRole('button', { name: 'Follow this question' }).click();
  await expect(answerer.getByRole('heading', { level: 1 })).toHaveText('You follow this question');
  await answerer.getByRole('link', { name: 'Everything you follow' }).click();
  await expect(answerer.getByRole('link', { name: question })).toBeVisible();
  await checkPage(answerer);
  await answerer.getByRole('button', { name: `Stop following ${question}` }).click();
  await expect(answerer.getByText('Nothing yet.')).toBeVisible();

  // The asker marks the answer, then a report brings a moderator.
  await page.goto(mine);
  await page.getByRole('button', { name: /^This answer helped: answer 1, by Rohan S\.$/ }).click();
  await expect(page.getByRole('status')).toHaveText('Thanks. That answer now shows first.');
  await checkPage(page);
  await page.goto(`${path}?fresh=1`);
  await expect(page.getByText('Accepted answer')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Saral Books, named in answer 1, by Rohan S.' })).toHaveAttribute('rel', 'ugc nofollow');
  await checkPage(page);
  await page.getByRole('link', { name: 'Report answer 1, by Rohan S.' }).click();
  await page.getByLabel('Advertising or spam').check();
  await page.getByRole('button', { name: 'Send report' }).click();
  await expect(page.getByRole('status')).toHaveText('Thanks for the report. A moderator will look at it.');

  const desk = await browser.newContext();
  const mod = await desk.newPage();
  const wm = watch(mod);
  await joinDesk(mod, 'Esha Trivedi', 'community@naiview.com', '/questions');
  await expect(mod.getByRole('heading', { level: 2, name: 'New this week' })).toBeVisible();
  await checkPage(mod);
  await mod.getByRole('row').filter({ hasText: 'Saral Books saves bills' }).getByRole('link', { name: /^Open A-/ }).click();
  await expect(mod.getByText('Products named')).toBeVisible();
  await checkPage(mod);
  before = mailCount();
  await mod.getByLabel('Rule it breaks').selectOption('spam');
  await mod.getByRole('button', { name: 'Remove and email the writer' }).click();
  await expect(mod.getByRole('status')).toContainText('is down.');
  expect((await mailOf(helper, 'C28', before)).text).toContain('about accounting software because it advertised something');
  await page.goto(`${path}?fresh=2`);
  await expect(page.getByRole('heading', { level: 2, name: 'No answers yet' })).toBeVisible();

  w.expectClean();
  wa.expectClean();
  wm.expectClean();
  await other.close();
  await desk.close();
});
