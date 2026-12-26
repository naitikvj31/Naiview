/** Legal requests (Y07): a trust lead logs an order and decides it; an admin approves. A court order takes the review down, a government notice hides it in India. */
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

  // A government notice hides a review only for visitors in India.
  const id2 = /id="r-([0-9a-z]{8})"/.exec(after)![1]!;
  const ref2 = `R-${id2.toUpperCase()}`;
  await page.goto(new URL('/legal-requests/new', page.url()).toString());
  await page.getByLabel(/^Government notice:/).check();
  await page.getByLabel('Who sent it').fill('Notice under section 69A, IT Act');
  await page.getByLabel('What it’s about').fill('1 review of Patang CRM');
  await page.getByLabel('What they ask for').fill('Block in India');
  await page.getByLabel(/^Reviews it names/).fill(ref2);
  await page.getByRole('button', { name: 'Log request' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(/^LR-\d{3}: Government notice$/);
  await page.getByLabel('We confirmed it came through an official channel').check();
  await page.getByLabel('We checked the order or notice number with the court or department').check();
  await page.getByLabel('Hide in India only').check();
  await page.getByLabel('Note on why').fill('Blocking notice from the ministry, checked with the department by phone.');
  await page.getByRole('button', { name: 'Save decision' }).click();
  await expect(page.getByRole('status')).toContainText('Nothing changes until they do.');
  const path2 = new URL(page.url()).pathname;
  w.expectClean();

  await second.goto(new URL(path2, second.url()).toString());
  await expect(second.getByText('Approving hides 1 review from visitors in India now.')).toBeVisible();
  await second.getByRole('button', { name: 'Approve: hide in India only' }).click();
  await expect(second.getByRole('status')).toContainText('hidden from visitors in India');
  await expect(second.getByText('Reviews hidden in India')).toBeVisible();
  await checkPage(second);
  s.expectClean();

  for (const [country, hidden] of [['IN', true], ['US', false]] as const) {
    const visitor = await (await browser.newContext({ viewport: page.viewportSize(), isMobile: info.project.name === 'phone', extraHTTPHeaders: { 'x-test-country': country } })).newPage();
    const v = watch(visitor);
    await visitor.goto('/products/patang-crm/reviews');
    await expect(visitor.locator(`#r-${id2}`)).toHaveCount(hidden ? 0 : 1);
    await expect(visitor.getByText('A review is hidden in your country')).toHaveCount(hidden ? 1 : 0);
    if (!hidden) await expect(visitor.locator(`#r-${id2}`).getByText('Hidden in India by a government order')).toBeVisible();
    await checkPage(visitor);
    v.expectClean();
    await visitor.context().close();
  }

  // The ministry withdraws the notice: one person asks to lift the hide, the other approves.
  await page.goto(new URL(path2, page.url()).toString());
  await page.getByLabel('We confirmed through the official channel that the order ended or was withdrawn').check();
  await page.getByLabel('Note on why').fill('The ministry withdrew the notice by letter, checked by phone.');
  await page.getByRole('button', { name: 'Ask to lift the hide' }).click();
  await expect(page.getByRole('status')).toContainText('The reviews stay hidden until they do.');
  await checkPage(page);
  await second.goto(new URL(path2, second.url()).toString());
  await second.getByRole('button', { name: 'Approve: lift the hide' }).click();
  await expect(second.getByRole('status')).toHaveText('Lifted. The reviews show in India again.');
  await expect(second.getByText('Reviews shown in India again')).toBeVisible();
  await checkPage(second);
  const india = await (await browser.newContext({ viewport: page.viewportSize(), isMobile: info.project.name === 'phone', extraHTTPHeaders: { 'x-test-country': 'IN' } })).newPage();
  await india.goto('/products/patang-crm/reviews');
  await expect(india.locator(`#r-${id2}`)).toHaveCount(1);
  await expect(india.getByText('A review is hidden in your country')).toHaveCount(0);
  await india.context().close();
  w.expectClean();
  s.expectClean();
});
