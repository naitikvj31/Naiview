/** People and accounts (Z02, Z03): a trust lead finds a member, locks the account, and the member sees why. */
import { expect, test } from '@playwright/test';
import { asNewVisitor, checkPage, joinDesk, signIn } from './helpers';

test('a trust lead finds a member, locks the account, then unlocks it', async ({ page, browser }, info) => {
  const phone = info.project.name === 'phone';
  const other = await browser.newContext(phone ? { viewport: page.viewportSize()!, isMobile: true, hasTouch: true } : {});
  const member = await other.newPage();
  await asNewVisitor(member, info);
  await signIn(member, 'zoya.kapoor@lotus.example', { name: 'Zoya Kapoor' });

  await joinDesk(page, 'Farhan Ali', 'farhan@naiview.com', '/reviews');
  if (phone) await page.getByLabel('Desk menu').click();
  await page.getByRole('link', { name: 'People and accounts' }).filter({ visible: true }).first().click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('People and accounts');
  await checkPage(page);
  await page.getByLabel('Name or full email address').fill('kapoor');
  await page.getByRole('button', { name: 'Search' }).click();
  await expect(page.getByText('z******@lotus.example')).toBeVisible();
  await expect(page.getByText('zoya.kapoor@lotus.example')).toHaveCount(0);
  await checkPage(page);
  await page.getByRole('link', { name: 'Open Zoya Kapoor' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Zoya Kapoor');
  await checkPage(page);

  await page.getByRole('button', { name: 'Lock account' }).click();
  await expect(page.getByText(/Write a reason of at least \d+ characters/).first()).toBeVisible();
  await page.getByLabel('Reason (shown to them)').fill('several reviews came from one network and named products you sell');
  await page.getByRole('button', { name: 'Lock account' }).click();
  await expect(page.getByText('Account locked. Every session ended.')).toBeVisible();
  await checkPage(page);

  await member.goto('/account');
  await expect(member).toHaveURL(/\/signin/);
  await signIn(member, 'zoya.kapoor@lotus.example');
  await member.goto('/account');
  await expect(member.getByRole('heading', { level: 1 })).toHaveText('Your account is locked');
  await expect(member.getByText('several reviews came from one network and named products you sell', { exact: false })).toBeVisible();
  await checkPage(member);
  await member.getByRole('main').getByRole('link', { name: 'Your data' }).click();
  await expect(member).toHaveURL(/\/account\/privacy$/);

  await page.getByLabel('Reason (for the audit log)').last().fill('Checked the invoices; the reviews are genuine');
  await page.getByRole('button', { name: 'Unlock account' }).click();
  await expect(page.getByText('Account unlocked.')).toBeVisible();
  await member.goto('/account');
  await expect(member.getByRole('heading', { level: 1 })).not.toHaveText('Your account is locked');
  await other.close();
});
