/** Audit log (A08): a trust lead reads the log, filters it, checks the chain and downloads it. */
import { expect, test } from '@playwright/test';
import { checkPage, joinDesk } from './helpers';

test('a trust lead reads, filters, checks and downloads the audit log', async ({ page }, info) => {
  await joinDesk(page, 'Lata Menon', 'lata@naiview.com', '/reviews');
  if (info.project.name === 'phone') await page.getByLabel('Desk menu').click();
  await page.getByRole('link', { name: 'Audit log' }).filter({ visible: true }).first().click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Audit log');
  await checkPage(page);

  await page.getByLabel('Action').selectOption({ label: 'Staff and the desk' });
  await page.getByRole('button', { name: 'Show' }).click();
  await expect(page).toHaveURL(/group=staff/);
  await expect(page.getByText('staff.passkey_added').first()).toBeVisible();
  await expect(page.getByText('account.created')).toHaveCount(0);

  await page.getByRole('button', { name: 'Check now' }).click();
  await expect(page.getByText('Chain intact')).toBeVisible();
  await expect(page.getByText(/by Lata Menon: [\d,]+ entries, none changed or missing/)).toBeVisible();

  const download = page.waitForEvent('download');
  await page.getByRole('link', { name: 'Download as CSV' }).click();
  expect((await download).suggestedFilename()).toMatch(/^naiview-audit-\d{4}-\d{2}-\d{2}\.csv$/);
  await checkPage(page);
});
