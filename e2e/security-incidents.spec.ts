/** Security incidents (X06): a trust lead opens one, records CERT-In, finds a breach, then contains and closes it. */
import { expect, test } from '@playwright/test';
import { checkPage, joinDesk } from './helpers';

test('a trust lead runs a security incident from open to closed', async ({ page }, info) => {
  await joinDesk(page, 'Tanvi Kulkarni', 'tanvi@naiview.com', '/');
  if (info.project.name === 'phone') await page.getByLabel('Desk menu').click();
  await page.getByRole('link', { name: /^Security incidents/ }).filter({ visible: true }).first().click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Security incidents');
  await expect(page.getByText('No open incidents.')).toBeVisible();
  await checkPage(page);

  await page.getByRole('link', { name: 'Open an incident' }).click();
  await page.getByRole('button', { name: 'Open the incident' }).click();
  await expect(page.getByText('Write a short name.').first()).toBeVisible();
  await checkPage(page);
  await page.getByLabel('Short name').fill('Flood of sign-in code requests from one network');
  await page.getByLabel(/^SEV2:/).check();
  await page.getByLabel('What happened').fill('Thousands of sign-in code requests from one hosting network. No account was entered.');
  await page.getByRole('button', { name: 'Open the incident' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(/^Incident INC-\d{4}$/);
  await expect(page.getByRole('status')).toContainText('Incident opened');
  const clock = (who: string) => page.getByRole('region', { name: 'Clocks' }).getByRole('listitem').filter({ hasText: who });
  await expect(clock('CERT-In')).toContainText('6 h left');
  await expect(clock('Data Protection Board')).toContainText('Breach not decided');
  await expect(page.getByLabel('Report text', { exact: true })).toHaveValue(/Our reference: INC-\d{4}/);
  await checkPage(page);

  const record = async (who: string, how: 'We told them' | 'Not needed', note: string) => {
    await page.getByText('Record who you told').click();
    const notice = page.locator('form[action$="/notice"]');
    await notice.getByLabel('Who').selectOption({ label: who });
    await notice.getByLabel(how).check();
    await notice.getByLabel('How, or why not').fill(note);
    await notice.getByRole('button', { name: 'Save' }).click();
    await expect(clock(who)).toContainText(how === 'Not needed' ? 'Not needed' : 'Told');
  };
  await record('CERT-In', 'We told them', 'Form sent, their reference CERTIn-1234');

  await page.getByText('Change severity, breach or impact').click();
  const assess = page.locator('form[action$="/assess"]');
  await assess.getByRole('group', { name: 'Was personal data breached?' }).getByLabel('Yes').check();
  await assess.getByRole('button', { name: 'Save' }).click();
  await expect(clock('Data Protection Board')).toContainText('72 h left');
  const timeline = page.getByRole('region', { name: 'Timeline' });
  await expect(timeline.getByText('Not known yet to Yes')).toBeVisible();

  await page.getByText('Add to the timeline').click();
  await page.getByLabel('Step').fill('Network blocked for code requests');
  await page.getByRole('button', { name: 'Add' }).click();
  await expect(timeline.getByText('Network blocked for code requests', { exact: true })).toBeVisible();

  await page.getByRole('button', { name: 'Mark it contained' }).click();
  await expect(page.getByRole('status')).toContainText('Marked contained.');
  // It can't close while someone is still owed a notice.
  await expect(page.getByRole('region', { name: 'Close' })).toContainText('Record Data Protection Board, Affected people and EU or UK regulator first');
  await record('Data Protection Board', 'We told them', 'Breach form sent to the Board');
  await record('Affected people', 'We told them', 'Emailed the 30 people affected');
  await record('EU or UK regulator', 'Not needed', 'No EU or UK residents affected');
  await page.getByLabel('Review', { exact: true }).fill('Code requests had no limit per network. Each network now gets 20 an hour, and a bot check after 5.');
  await page.getByRole('button', { name: 'Close the incident' }).click();
  await expect(page.getByRole('status')).toContainText('Incident closed.');
  await expect(page.getByRole('heading', { name: 'Blameless review' })).toBeVisible();
  await checkPage(page);
});
