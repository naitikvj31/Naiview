/** A buyer, start to finish: search, category, filters, compare, product page, website visit. */
import { expect, test } from '@playwright/test';
import { checkPage, ORIGIN, outsideVisit, watch } from './helpers';

const phone = (name: string) => name === 'phone';

test('home page and search', async ({ page }, info) => {
  const w = watch(page);
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Find the right tool for the job');
  await checkPage(page);
  const search = page.locator('form.big-search input[name=q]');
  await search.fill('crm');
  await search.press('Enter');
  await expect(page).toHaveURL(/\/search\?q=crm/);
  await expect(page.getByRole('link', { name: 'Patang CRM' }).first()).toBeVisible();
  await checkPage(page);
  if (!phone(info.project.name)) {
    await page.locator('header input[name=q]').fill('accounting');
    await page.locator('header input[name=q]').press('Enter');
    await expect(page.getByRole('link', { name: 'Saral Books' }).first()).toBeVisible();
  }
  w.expectClean();
});

test('category page: sort, filter and compare two products', async ({ page }) => {
  const w = watch(page);
  await page.goto('/categories');
  await checkPage(page);
  await page.getByRole('link', { name: /CRM software/ }).first().click();
  await expect(page).toHaveURL(/\/categories\/crm$/);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Best CRM software in India');
  await checkPage(page);

  // The sort menu submits by itself; the Apply button is only for browsers without scripts.
  await expect(page.locator('form.sortbox button[type=submit]')).toBeHidden();
  await page.locator('#f-sort').selectOption('reviews');
  await expect(page).toHaveURL(/sort=reviews/);
  await expect(page.locator('#f-sort')).toHaveValue('reviews');

  await page.locator('label.check:has(input[name=min][value="4"])').click();
  await page.getByRole('button', { name: 'Apply filters' }).click();
  await expect(page).toHaveURL(/min=4/);
  await expect(page.locator('.lcard')).not.toHaveCount(0);
  for (const r of await page.locator('.lcard .rating-line strong').allTextContents()) expect(Number(r)).toBeGreaterThanOrEqual(4);

  await page.getByRole('link', { name: 'Clear all' }).click();
  await expect(page).toHaveURL(/\/categories\/crm$/);
  await expect(page.locator('#compare-bar')).toBeHidden();
  await page.locator('label.compare-check:has(input[value="saral-sales"])').click();
  await page.locator('label.compare-check:has(input[value="patang-crm"])').click();
  await expect(page.locator('#compare-bar')).toBeVisible();
  await expect(page.locator('#compare-text')).toContainText('2 selected');
  await page.locator('label.compare-check:has(input[value="meghdoot-crm"])').click();
  await expect(page.locator('#compare-text')).toContainText('3 selected');
  await page.locator('#compare-go').click();
  await expect(page).toHaveURL(/\/compare\/meghdoot-crm-vs-patang-crm-vs-saral-sales$/);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Meghdoot CRM vs Patang CRM vs Saral Sales');
  await checkPage(page);
  await page.getByRole('link', { name: 'Remove Meghdoot CRM' }).click();
  await expect(page).toHaveURL(/\/compare\/patang-crm-vs-saral-sales$/);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Patang CRM vs Saral Sales');
  await checkPage(page);
  w.expectClean();
});

test('pick what it must do: the list reorders on the same page', async ({ page }) => {
  const w = watch(page);
  await page.goto('/categories/crm');
  const names = () => page.locator('.lcard .lcard-name').allTextContents();
  const need = (name: string) => page.locator('#needs-form').getByRole('checkbox', { name });
  const before = await names();
  await page.evaluate(() => { document.documentElement.dataset.same = 'yes'; });
  await page.locator('label.compare-check:has(input[value="saral-sales"])').click();

  await need('Works with Tally').check();
  await expect(page).toHaveURL(/\/categories\/crm\?need=tally$/);
  await expect(page.locator('#results h2').first()).toHaveText('Best for teams that use Tally');
  await expect(page.locator('#results-status')).toContainText('First: ');
  expect(await names()).not.toEqual(before);
  await expect(page.locator('.lcard .works').first()).toContainText(/Works for \d+ of \d+/);
  // Same page, not a reload, and the product ticked for comparing stays ticked.
  expect(await page.evaluate(() => document.documentElement.dataset.same)).toBe('yes');
  await expect(page.locator('input[name=p][value="saral-sales"]')).toBeChecked();
  await checkPage(page);

  for (const n of ['GST-ready quotes', 'Usable in Hindi', 'Field team on mobile']) await need(n).check();
  await expect(page.locator('#results h2').first()).toHaveText('Best for all 4 needs');
  await expect(need('WhatsApp follow-ups')).toBeDisabled();
  await need('Usable in Hindi').uncheck();
  await expect(need('WhatsApp follow-ups')).toBeEnabled();
  await expect(page.locator('#results h2').first()).toHaveText('Best for all 3 needs');

  // The address holds the choice, so the same list opens again or on someone else's screen.
  const chosen = await names();
  await page.reload();
  expect(await names()).toEqual(chosen);
  await expect(need('Works with Tally')).toBeChecked();
  await page.getByRole('link', { name: 'Clear needs' }).click();
  await expect(page).toHaveURL(/\/categories\/crm$/);
  expect(await names()).toEqual(before);
  w.expectClean();
});

test('needs work without JavaScript', async ({ browser }) => {
  const ctx = await browser.newContext({ javaScriptEnabled: false });
  const page = await ctx.newPage();
  await page.goto(`${ORIGIN}/categories/crm`);
  await page.locator('#needs-form input[value="tally"]').check();
  await page.getByRole('button', { name: 'Show the best match' }).click();
  await expect(page).toHaveURL(/need=tally$/);
  await expect(page.getByRole('heading', { name: 'Best for teams that use Tally' })).toBeVisible();
  await ctx.close();
});

test('from the home page to the best product for one need', async ({ page }) => {
  const w = watch(page);
  await page.goto('/');
  await page.getByRole('link', { name: 'WhatsApp follow-ups' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Best CRM software for WhatsApp follow-ups in India');
  await expect(page.locator('.winner')).toContainText('Patang CRM');
  await checkPage(page);
  await page.getByRole('link', { name: /Works with Tally/ }).click();
  await expect(page).toHaveURL(/need=whatsapp-follow-ups&need=tally$/);
  await expect(page.getByRole('heading', { name: 'Best for both needs' })).toBeVisible();
  w.expectClean();
});

test('product page: ratings, review filters, alternatives', async ({ page }) => {
  const w = watch(page);
  await page.goto('/products/patang-crm');
  await expect(page).toHaveURL(/\/products\/patang-crm\/reviews$/);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Patang CRM reviews');
  await expect(page.locator('.review').first()).toBeVisible();
  await checkPage(page);
  await page.locator('#f-sort').selectOption('lowest');
  await expect(page).toHaveURL(/sort=lowest/);
  const stars = await page.locator('.review .stars').evaluateAll((els) => els.map((e) => e.getAttribute('aria-label')));
  expect(stars.length).toBeGreaterThan(0);
  await page.goto('/products/patang-crm/alternatives');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Best Patang CRM alternatives');
  await checkPage(page);
  w.expectClean();
});

test('visit website: tagged for a proved site, a warning for an unproved one', async ({ page }, info) => {
  const w = watch(page);
  const visitButton = () => (phone(info.project.name) ? page.locator('.pbar a', { hasText: 'Visit website' }) : page.locator('.phero a', { hasText: 'Visit website' }).first());
  await page.goto('/products/patang-crm/reviews');
  await expect(visitButton()).toHaveAttribute('rel', /sponsored|nofollow/);
  const u = await outsideVisit(page, () => visitButton().click());
  expect(u.hostname).toBe('patangcrm.example');
  expect(u.searchParams.get('utm_source')).toBe('naiview');
  expect(u.searchParams.get('utm_medium')).toBe('referral');
  expect(u.searchParams.get('utm_campaign')).toBe('listing');
  expect(u.searchParams.get('nv_click')).toMatch(/^c_[A-Z0-9]{8}$/);

  await page.goto('/products/saral-sales/reviews');
  await visitButton().click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Check before you go');
  await checkPage(page);
  const cont = page.getByRole('link', { name: /saralsales\.example/ });
  await expect(cont).toBeVisible();
  const u2 = await outsideVisit(page, () => cont.click());
  expect(u2.hostname).toBe('saralsales.example');
  w.expectClean();
});

test('privacy choices turn visit tags off, and back on', async ({ page }) => {
  // page.request shares this browser's cookies, so it sees exactly what the visitor's next click would.
  const goTarget = async () => (await page.request.get('/go/lnk_PATNG1', { maxRedirects: 0 })).headers()['location']!;
  await page.goto('/privacy/choices');
  await checkPage(page);
  expect(new URL(await goTarget()).searchParams.get('utm_source')).toBe('naiview');
  await page.getByRole('button', { name: /Turn visit tags off/ }).click();
  await expect(page.getByRole('status')).toContainText('Visit tags are off');
  expect(await goTarget()).toBe('https://patangcrm.example/');
  await page.getByRole('button', { name: /Turn visit tags on/ }).click();
  await expect(page.getByRole('status')).toContainText('Visit tags are on');
  expect(new URL(await goTarget()).searchParams.get('utm_source')).toBe('naiview');
});

test('crawler files and missing pages', async ({ page, request }) => {
  expect((await request.get('/robots.txt')).status()).toBe(200);
  expect(await (await request.get('/sitemap.xml')).text()).toContain('<sitemapindex');
  const res = await page.goto('/products/does-not-exist/reviews');
  expect(res!.status()).toBe(404);
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await expect(page.getByText(/NV-[a-z0-9]+/)).toBeVisible();
});

test('compare from the menu: pick a category, then two products', async ({ page }) => {
  const w = watch(page);
  await page.goto('/compare');
  await expect(page.locator('#f-pa')).toHaveCount(0);
  await page.locator('#f-category').selectOption('crm');
  await expect(page).toHaveURL(/\/compare\?category=crm/);
  await checkPage(page);
  await page.locator('#f-pa').selectOption('saral-sales');
  await page.getByRole('button', { name: 'Compare', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('Choose two different products');
  await expect(page.locator('#f-pa')).toHaveValue('saral-sales');
  // Changing the category starts over instead of opening an old pair.
  await page.locator('#f-pb').selectOption('patang-crm');
  await page.locator('#f-category').selectOption('accounting');
  await expect(page).toHaveURL(/\/compare\?category=accounting/);
  await page.locator('#f-category').selectOption('crm');
  await expect(page.locator('#f-pa option[value="patang-crm"]')).toHaveCount(1);
  await page.locator('#f-pa').selectOption('saral-sales');
  await page.locator('#f-pb').selectOption('patang-crm');
  await page.getByRole('button', { name: 'Compare', exact: true }).click();
  await expect(page).toHaveURL(/\/compare\/patang-crm-vs-saral-sales$/);
  w.expectClean();
});
