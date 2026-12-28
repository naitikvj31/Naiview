/** A buyer who reads Hindi: from English to Hindi and back, needs, compare, a product, search, and a page that isn't there. */
import { expect, test } from '@playwright/test';
import { asNewVisitor, checkPage, signIn, watch } from './helpers';

test('a buyer switches to Hindi, picks a need, compares and reads reviews, all in Hindi', async ({ page }, info) => {
  const w = watch(page);
  const phone = info.project.name === 'phone';
  await page.goto('/categories/crm');
  await page.getByRole('link', { name: phone ? /हिं/ : 'हिन्दी', exact: !phone }).filter({ visible: true }).first().click();
  await expect(page).toHaveURL(/\/hi\/categories\/crm$/);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('भारत में बेस्ट CRM सॉफ्टवेयर');
  await checkPage(page);

  await page.locator('#needs-form').getByRole('checkbox', { name: 'Tally के साथ चले' }).click();
  await expect(page).toHaveURL(/\/hi\/categories\/crm\?need=tally/);
  await expect(page.locator('#results-status')).toContainText('सबसे ऊपर');
  await checkPage(page);

  await page.locator('label.compare-check:has(input[value="saral-sales"])').click();
  await page.locator('label.compare-check:has(input[value="patang-crm"])').click();
  await expect(page.locator('#compare-text')).toContainText('तुलना के लिए 2 चुने');
  await page.locator('#compare-go').click();
  await expect(page).toHaveURL(/\/hi\/compare\/patang-crm-vs-saral-sales$/);
  await checkPage(page);

  await page.goto('/hi/products/patang-crm/reviews');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Patang CRM के रिव्यू');
  await checkPage(page);
  await page.getByRole('link', { name: 'Read in English' }).click();
  await expect(page).toHaveURL(/\/products\/patang-crm\/reviews$/);
  await checkPage(page);
  await page.getByRole('link', { name: 'हिन्दी में पढ़ें' }).click();
  await expect(page).toHaveURL(/\/hi\/products\/patang-crm\/reviews$/);
  w.expectClean();
});

test('a vote answers in Hindi', async ({ page }, info) => {
  const w = watch(page);
  await asNewVisitor(page, info);
  await signIn(page, `hindi.voter.${info.project.name}${Date.now() % 1e7}@voters.example`);
  await page.goto(`/hi/products/${info.project.name === 'phone' ? 'taara-crm' : 'chakra-crm'}/reviews`);
  const card = page.locator('article.review').first();
  await card.locator('a[data-vote="yes"]').click();
  await expect(card.locator('.vote-note')).toHaveText('शुक्रिया। वोट वापस लेने के लिए “हाँ” फिर दबाएँ।');
  await checkPage(page);
  w.expectClean();
});

test('search understands Hindi and Hinglish, and a wrong address says so in Hindi', async ({ page }) => {
  await page.goto('/hi');
  await checkPage(page);
  const search = page.locator('form.big-search input[name=q]');
  await search.fill('sabse accha hisab kitab app');
  await search.press('Enter');
  await expect(page).toHaveURL(/\/hi\/search\?q=/);
  await expect(page.locator('main').getByRole('link', { name: 'अकाउंटिंग सॉफ्टवेयर' }).first()).toBeVisible();
  await checkPage(page);
  await page.locator('main').getByRole('link', { name: 'अकाउंटिंग सॉफ्टवेयर' }).first().click();
  await expect(page).toHaveURL(/\/hi\/categories\/accounting$/);
  await page.goto('/hi/no-such-page');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('यह पेज हमें नहीं मिला');
  await checkPage(page);
});
