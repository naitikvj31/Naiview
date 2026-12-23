/** Review sources (Z07): a trust lead reads the split, corrects one review's source, and the product page shows it. */
import { expect, test } from '@playwright/test';
import { checkPage, DESK, joinDesk } from './helpers';

test('a trust lead corrects a review’s source and buyers see it under the right filter', async ({ page }, info) => {
  await joinDesk(page, 'Parth Desai', 'parth@naiview.com', '/');
  if (info.project.name === 'phone') await page.getByLabel('Desk menu').click();
  await page.getByRole('link', { name: 'Review sources' }).filter({ visible: true }).first().click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Review sources');
  await expect(page.getByRole('region', { name: 'By category, last 90 days' }).getByRole('listitem').first()).toBeVisible();
  await expect(page.getByRole('region', { name: 'Watch list' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'How we label every review' }).getByRole('cell', { name: 'Not allowed' })).toBeVisible();
  await checkPage(page);

  await page.goto('/products/patang-crm/reviews?source=organic');
  const id = (await page.locator('article[id^="r-"]').first().getAttribute('id'))!.slice(2);

  await page.goto(`${DESK}/review-sources`);
  await page.getByRole('button', { name: 'Correct the source' }).click();
  await expect(page.getByText('Enter the review ID, like R-AB12CD34.').first()).toBeVisible();
  await checkPage(page);
  await page.getByLabel('Review ID').fill(`R-${id.toUpperCase()}`);
  await page.getByLabel('Invited: the business asked').check();
  await page.getByLabel('Why').fill('The reviewer showed the invite email the business sent them.');
  await page.getByRole('button', { name: 'Correct the source' }).click();
  await expect(page.getByRole('status')).toContainText('Source corrected.');
  await expect(page.getByRole('region', { name: 'Recent corrections' })).toContainText(`R-${id.toUpperCase()}: Organic to Invited`);
  await checkPage(page);

  await page.goto('/products/patang-crm/reviews?source=invited');
  await expect(page.locator(`#r-${id}`)).toBeVisible();
});
