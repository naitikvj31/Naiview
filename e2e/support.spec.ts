/** Support cases (H02 to H04): a member writes in from the help center, support answers on the desk, the member reopens and rates it. */
import { expect, test } from '@playwright/test';
import { asNewVisitor, checkPage, joinDesk, mailCount, mailOf, signIn, watch } from './helpers';

test('ask support, get answers from the desk, reopen and rate', async ({ page, browser }, info) => {
  const w = watch(page);
  const email = `kavya.${info.project.name}@ankurtextiles.example`;
  await asNewVisitor(page, info);
  await page.goto('/help');
  await page.getByRole('link', { name: 'Contact support' }).click();
  await expect(page).toHaveURL(/\/signin/);
  await signIn(page, email, { name: 'Kavya Nair' });
  if (!page.url().endsWith('/support/new')) await page.goto('/support/new');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Contact support');
  await checkPage(page);

  await page.getByLabel('My review', { exact: true }).check();
  await page.getByLabel('Subject').fill('My review is still waiting');
  await page.getByLabel('What happened?').fill('My card is 4111 1111 1111 1111. The review I wrote two days ago still says it is being checked.');
  await page.getByRole('button', { name: 'Send to support' }).click();
  await expect(page.getByText('Remove the card number. Support never needs it.').first()).toBeVisible();
  await page.getByLabel('What happened?').fill('The review I wrote for Patang CRM two days ago still says it is being checked.');
  let before = mailCount();
  await page.getByRole('button', { name: 'Send to support' }).click();
  const sent = page.getByRole('status').filter({ hasText: /Sent\. Your case is C-\d{6}\./ });
  await expect(sent).toBeVisible();
  const ref = /C-\d{6}/.exec((await sent.textContent())!)![0];
  expect((await mailOf(email, 'J01', before)).subject).toBe(`[${ref}] My review is still waiting`);
  await checkPage(page);
  await page.goto('/account');
  await page.getByRole('link', { name: 'Help and support' }).click();
  await expect(page.getByRole('row').filter({ hasText: ref })).toContainText('Open');
  w.expectClean();

  const desk = await (await browser.newContext({ viewport: page.viewportSize(), isMobile: info.project.name === 'phone' })).newPage();
  const d = watch(desk);
  await joinDesk(desk, 'Imran Qureshi', 'imran@naiview.com', '/support');
  await expect(desk.getByRole('heading', { level: 1 })).toHaveText('Support desk');
  await checkPage(desk);
  await desk.getByRole('link', { name: ref }).click();
  const customer = desk.getByRole('region', { name: 'Customer' });
  await expect(customer).toContainText('Kavya Nair');
  await expect(customer).not.toContainText(email);
  await desk.getByLabel('Note', { exact: true }).fill('Checked the queue: the review was published at 9:40.');
  await desk.getByRole('button', { name: 'Add note' }).click();
  await expect(desk.getByRole('status')).toHaveText('Note added. Only staff see it.');
  await expect(desk.getByRole('region', { name: 'Messages' }).getByText('Only staff see this')).toBeVisible();
  await desk.getByLabel('Saved reply').selectOption('review_status');
  await desk.getByRole('button', { name: 'Use' }).click();
  await expect(desk.getByLabel('Your reply')).not.toHaveValue('');
  await desk.getByLabel('Your reply').fill('It’s live now. A moderator decided it this morning.');
  await desk.getByLabel('Solved').check();
  before = mailCount();
  await desk.getByRole('button', { name: 'Send reply' }).click();
  await expect(desk.getByRole('status')).toHaveText('Reply sent. They have it by email and on their case page.');
  await mailOf(email, 'J05', before);
  await checkPage(desk);
  d.expectClean();

  await page.goto(`/support/cases/${ref}`);
  await expect(page.getByRole('region', { name: 'Messages' })).toContainText('It’s live now.');
  await expect(page.getByRole('region', { name: 'Messages' })).not.toContainText('published at 9:40');
  await page.getByLabel('What’s still wrong?').fill('I still don’t see it on the product page.');
  before = mailCount();
  await page.getByRole('button', { name: 'Reopen ticket' }).click();
  await expect(page.getByRole('status')).toContainText('Your case is open again.');
  await mailOf(email, 'J06', before);

  await desk.reload();
  await desk.getByLabel('Your reply').fill('Pages refresh within a few minutes. It shows now.');
  await desk.getByLabel('Solved').check();
  await desk.getByRole('button', { name: 'Send reply' }).click();
  await expect(desk.getByRole('status')).toBeVisible();

  await page.reload();
  await page.getByLabel('4', { exact: true }).check();
  await page.getByLabel('Anything to add?').fill('Quick and clear.');
  await page.getByRole('button', { name: 'Send rating' }).click();
  await expect(page.getByRole('status')).toHaveText('Thank you. Your rating goes to the support lead.');
  await expect(page.getByRole('region', { name: 'How was our support?' })).toHaveCount(0);
  await checkPage(page);
  w.expectClean();
});
