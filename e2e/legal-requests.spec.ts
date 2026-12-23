/** Legal requests (Y07): a trust lead logs a court order and decides it; an admin approves, and the review comes down. */
import { expect, test } from '@playwright/test';
import { checkPage, joinDesk, watch } from './helpers';

test('a court order is logged, decided, and approved by a second person', async ({ page, browser }, info) => {
  const reviews = await (await page.request.get('/products/patang-crm/reviews')).text();
  const id = /id="r-([0-9a-z]{8})"/.exec(reviews)![1]!;
  const ref = `R-${id.toUpperCase()}`;

  const w = watch(page);
  await joinDesk(page, 'Leela Pillai', 'leela@naiview.com', '/');
  if (info.project.name === 'phone') await page.getByLabel('Desk menu').click();
  await page.getByRole('link', { name: /^Legal requests/ }).filter({ visible: true }).first().click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Legal requests');
  await expect(page.getByText('No open requests.')).toBeVisible();
  await expect(page.getByRole('heading', { name: /^Transparency report, Q\d \d{4}$/ })).toBeVisible();
  await checkPage(page);

  await page.getByRole('link', { name: 'Log a request' }).click();
  await page.getByRole('button', { name: 'Log request' }).click();
  await expect(page.getByText('Choose what kind of request it is.').first()).toBeVisible();
  await checkPage(page);
  await page.getByLabel(/^Court order:/).check();
  await page.getByLabel('Who sent it').fill('Delhi High Court, CS(OS) 812/2026');
  await page.getByLabel('What it’s about').fill('1 review of Patang CRM');
  await page.getByLabel('What they ask for').fill('Take down for now (interim order)');
  await page.getByLabel(/^Reviews it names/).fill(ref);
  await page.getByRole('button', { name: 'Log request' }).click();
  await expect(page.getByRole('status')).toContainText('Request logged.');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(/^LR-\d{3}: Court order$/);
  await expect(page.getByText('36 h left')).toBeVisible();
  await expect(page.getByText(`${ref} · Live`)).toBeVisible();
  await checkPage(page);

  await page.getByLabel('Keep and reply').check();
  await page.getByRole('button', { name: 'Save decision' }).click();
  await expect(page.getByText('Confirm where the request came from.').first()).toBeVisible();
  await expect(page.getByText(/A court order or government notice must be followed/).first()).toBeVisible();
  await checkPage(page);
  await page.getByLabel('We confirmed it came through an official channel').check();
  await page.getByLabel('We checked the order or notice number with the court or department').check();
  await page.getByLabel('Remove everywhere').check();
  await page.getByLabel('Note on why').fill('Interim order from the High Court, checked with the registry by phone.');
  await page.getByRole('button', { name: 'Save decision' }).click();
  await expect(page.getByRole('status')).toContainText('Nothing changes until they do.');
  await expect(page.getByText('You decided this, so someone else on the legal desk approves it.')).toBeVisible();
  await expect(page.getByRole('button', { name: /^Approve/ })).toHaveCount(0);
  await checkPage(page);
  const path = new URL(page.url()).pathname;
  w.expectClean();

  const second = await (await browser.newContext({ viewport: page.viewportSize(), isMobile: info.project.name === 'phone' })).newPage();
  const s = watch(second);
  await joinDesk(second, 'Vivek Menon', 'vivek@naiview.com', '/');
  await second.goto(new URL(path, second.url()).toString());
  await expect(second.getByText('Approving takes down 1 review now and adds a note in their place.')).toBeVisible();
  await checkPage(second);
  await second.getByRole('button', { name: 'Approve: remove everywhere' }).click();
  await expect(second.getByRole('status')).toContainText('The reviews it names are down');
  await expect(second.getByText(`${ref} · Removed`)).toBeVisible();
  await expect(second.getByRole('heading', { name: 'Answered' })).toBeVisible();
  await checkPage(second);
  s.expectClean();

  const after = await (await page.request.get('/products/patang-crm/reviews')).text();
  expect(after).not.toContain(`id="r-${id}"`);
});
