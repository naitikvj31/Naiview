/** Handing a business over (S11, F11, F12): the owner offers it with a code, the admin accepts from the email, and hands it back the same way. */
import { expect, type Page, test } from '@playwright/test';
import { asNewVisitor, checkPage, codeFor, mailCount, mailOf, signIn } from './helpers';

const OWNER = 'arvind@meghdoot.example';
const BUSINESS = 'Meghdoot Cloud';

async function handOver(page: Page, to: string, from: string, admin: Page, adminEmail: string) {
  await page.getByRole('link', { name: `Manage ${to}` }).click();
  await expect(page.getByRole('region', { name: 'Hand the business over' })).toContainText(`${to} becomes the owner of ${BUSINESS}`);
  const before = mailCount();
  await page.getByRole('button', { name: `Make ${to} the owner` }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Confirm it’s you');
  await expect(page.getByText(`Make ${to} the owner of ${BUSINESS}`)).toBeVisible();
  await checkPage(page);
  await page.getByLabel('6-digit code').fill(await codeFor(from, before, ['A23']));
  await page.getByRole('button', { name: 'Send the offer' }).click();
  await expect(page.locator('.alert-ok')).toHaveText('Offer sent. Nothing changes until they accept it, within 7 days.');
  await expect(page.getByRole('region', { name: 'Handover waiting' })).toContainText(`${to} becomes the owner of ${BUSINESS} if they accept by`);
  await checkPage(page);

  const link = /\/business\/handover\/[A-Za-z0-9_-]{20}/.exec((await mailOf(adminEmail, 'F11', before)).text)![0];
  const accepted = mailCount();
  await admin.goto(link);
  await expect(admin.getByRole('heading', { level: 1 })).toHaveText(`Become the owner of ${BUSINESS}`);
  await checkPage(admin);
  await admin.getByRole('button', { name: 'Accept ownership' }).click();
  await expect(admin.locator('.alert-ok')).toHaveText('You’re the owner now. We emailed you both.');
  for (const email of [from, adminEmail]) expect((await mailOf(email, 'F12', accepted)).subject).toBe(`${to} now owns ${BUSINESS} on NaiView`);
}

test('an owner offers the business to an admin, who accepts it and hands it back the same way', async ({ page, browser }, info) => {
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

  await handOver(page, 'Kavya Pillai', OWNER, other, colleague);
  await other.goto(teamUrl);
  await handOver(other, 'Arvind Menon', colleague, page, OWNER);
  await page.goto(teamUrl);
  await page.getByRole('link', { name: 'Manage Kavya Pillai' }).click();
  await expect(page.getByRole('button', { name: 'Make Kavya Pillai the owner' })).toBeVisible();
  await other.context().close();
});
