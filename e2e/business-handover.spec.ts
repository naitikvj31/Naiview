/** Handing a business over (S11): the owner makes an admin the owner with a code, and the new owner hands it back the same way. */
import { expect, type Page, test } from '@playwright/test';
import { asNewVisitor, checkPage, codeFor, mailCount, mailOf, signIn } from './helpers';

const OWNER = 'arvind@meghdoot.example';
const BUSINESS = 'Meghdoot Cloud';

async function handOver(page: Page, to: string, from: string) {
  await page.getByRole('link', { name: `Manage ${to}` }).click();
  await expect(page.getByRole('region', { name: 'Hand the business over' })).toContainText(`${to} becomes the owner of ${BUSINESS}`);
  const before = mailCount();
  await page.getByRole('button', { name: `Make ${to} the owner` }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Confirm it’s you');
  await expect(page.getByText(`Make ${to} the owner of ${BUSINESS}`)).toBeVisible();
  await checkPage(page);
  await page.getByLabel('6-digit code').fill(await codeFor(from, before, ['A23']));
  await page.getByRole('button', { name: 'Hand it over' }).click();
  await expect(page.locator('.alert-ok')).toHaveText('Handed over. They’re the owner now and you’re an admin. We emailed them.');
}

test('an owner hands the business to an admin with a code, and gets it back the same way', async ({ page, browser }, info) => {
  const tag = `${info.project.name}${Date.now() % 1e7}`;
  const other = await (await browser.newContext({ ...info.project.use, baseURL: info.project.use.baseURL })).newPage();
  await asNewVisitor(other, info);
  const colleague = `kavya.${tag}@meghdoot.example`;
  await other.goto('/business/claim/meghdoot-crm');
  await signIn(other, colleague, { as: 'business', name: 'Kavya Pillai', company: BUSINESS });
  await other.getByRole('button', { name: 'Ask to join' }).click();
  await expect(other).toHaveURL(/\/business$/);

  await asNewVisitor(page, info);
  await signIn(page, OWNER, { as: 'business' });
  await page.goto('/business/team');
  if (!new URL(page.url()).pathname.startsWith('/business/team/')) await page.getByRole('link', { name: BUSINESS }).click();
  const teamUrl = page.url();
  const request = page.getByRole('region', { name: 'Asking to join' });
  await request.getByLabel('Role for Kavya Pillai').selectOption('admin');
  await request.getByRole('button', { name: 'Let Kavya Pillai in' }).click();
  await expect(page.locator('.alert-ok')).toHaveText('Done. They’re on the team now.');

  const before = mailCount();
  await handOver(page, 'Kavya Pillai', OWNER);
  expect((await mailOf(colleague, 'F10', before)).subject).toBe(`You’re now Owner at ${BUSINESS}`);
  await checkPage(page);

  await other.goto(teamUrl);
  await handOver(other, 'Arvind Menon', colleague);
  await page.goto(teamUrl);
  await page.getByRole('link', { name: 'Manage Kavya Pillai' }).click();
  await expect(page.getByRole('button', { name: 'Make Kavya Pillai the owner' })).toBeVisible();
  await other.context().close();
});
