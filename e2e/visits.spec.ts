/** Visits from NaiView (C02): counted visits, days in the browser's own time zone, groups and the CSV. */
import { expect, test } from '@playwright/test';
import { asNewVisitor, checkPage, ORIGIN, signIn, watch } from './helpers';

// Not this machine's zone, so the page can only have it from the browser.
test.use({ timezoneId: 'Asia/Tokyo' });

const CHROME = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36';

test('visits report: days in the browser’s time zone, another zone, by country, and the CSV', async ({ page, playwright }, info) => {
  for (const [n, ua] of [[1, CHROME], [2, CHROME], [3, 'Mozilla/5.0 (compatible; Googlebot/2.1)']] as const) {
    const api = await playwright.request.newContext({ baseURL: ORIGIN, userAgent: ua, extraHTTPHeaders: { 'cf-connecting-ip': `10.${200 + n}.${info.project.name === 'phone' ? 2 : 1}.7`, 'cf-ipcountry': 'IN' } });
    expect((await api.get('/go/lnk_PATNG1', { maxRedirects: 0 })).status()).toBe(302);
    await api.dispose();
  }

  const w = watch(page);
  await asNewVisitor(page, info);
  await signIn(page, 'riya@patangcrm.example', { as: 'business' });
  await page.goto('/business/listings/patang-crm');
  await page.getByRole('link', { name: 'Visits report' }).click();
  await expect(page).toHaveURL(/\/business\/listings\/patang-crm\/visits$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Visits from NaiView' })).toBeVisible();
  await expect(page.getByText(/Days are Japan time\./)).toBeVisible();
  await expect(page.locator('.stat').filter({ hasText: 'Counted after checks' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Not counted, last 30 days' })).toContainText('Bots and crawlers');
  await page.getByText('Show as a table').click();
  await expect(page.getByRole('columnheader', { name: 'Counted visits' })).toBeVisible();
  await checkPage(page);

  await page.getByLabel('Time zone').selectOption('America/New_York');
  await expect(page).toHaveURL(/tz=America%2FNew_York/);
  await expect(page.getByText(/Days are US Eastern time\./)).toBeVisible();
  await page.getByRole('navigation', { name: 'Group by' }).getByRole('link', { name: 'Country' }).click();
  await expect(page).toHaveURL(/by=country&tz=America%2FNew_York#from$/);
  await expect(page.getByRole('region', { name: 'Where the visits came from' })).toContainText('India');

  const csv = await page.request.get(await page.getByRole('link', { name: 'Download CSV' }).getAttribute('href') ?? '');
  expect(csv.headers()['content-type']).toBe('text/csv; charset=utf-8');
  expect(await csv.text()).toContain('days in US Eastern time (America/New_York)');

  await page.getByRole('link', { name: 'Use my browser’s time zone' }).click();
  await expect(page.getByText(/Days are Japan time\./)).toBeVisible();
  w.expectClean();
});
