/**
 * Fraud signals: clusters (F02) with their evidence (O04). Three accounts write from one network; a senior moderator
 * marks it normal, then reads the Trust rules (O02). Another three act as a ring: a senior asks, a second trust lead approves.
 */
import { expect, test } from '@playwright/test';
import { checkPage, DESK, joinDesk, signIn, watch, writeReview } from './helpers';

test('three accounts on one network form a cluster a senior can mark normal', async ({ page, browser }, info) => {
  test.setTimeout(150_000);
  // One office network for all three, apart from every other test's visitors.
  const ip = `10.251.${info.project.name === 'phone' ? 2 : 1}.9`;
  const people = [
    ['Asha Rao', 'saral-books', 'Bills go out the same day now'],
    ['Bina Shah', 'saral-books', 'Our accountant finally stopped chasing us'],
    ['Chetan Das', 'patang-crm', 'Follow-ups no longer slip through'],
  ] as const;
  for (const [i, [name, slug, title]] of people.entries()) {
    const ctx = await browser.newContext({ viewport: page.viewportSize(), isMobile: info.project.name === 'phone', extraHTTPHeaders: { 'cf-connecting-ip': ip } });
    const p = await ctx.newPage();
    await signIn(p, `office${i}.${info.project.name}${Date.now() % 1e7}@lotusprints.example`, { name });
    await writeReview(p, slug, title);
    await p.getByRole('button', { name: /^Send review/ }).click();
    await expect(p).toHaveURL(/\/reviews\/sent\/[0-9a-z]{8}$/);
    await ctx.close();
  }

  const w = watch(page);
  await joinDesk(page, 'Devika Sethi', 'devika@naiview.com', '/');
  await expect(page.locator('.desk-stats')).toContainText('Fraud signals');
  const menu = page.locator('summary[aria-label="Desk menu"]');
  if (await menu.isVisible()) await menu.click();
  await page.locator('a[href="/clusters"]:visible', { hasText: 'Fraud signals' }).first().click();
  await expect(page).toHaveURL(`${DESK}/clusters`);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Fraud signals: clusters');
  await expect(page.getByRole('region', { name: 'When accounts form a cluster' })).toBeVisible();
  await checkPage(page);

  const row = page.locator('tr', { hasText: 'Saral Books (2), Patang CRM (1)' });
  await expect(row).toContainText('Same product within 7 days');
  const ref = (await row.locator('a').textContent())!.trim();
  expect(ref).toMatch(/^N-[0-9A-F]{6}$/);
  await row.getByRole('link', { name: ref }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(`Cluster ${ref}`);
  await expect(page.getByRole('region', { name: 'Reviews in this cluster' }).locator('tbody tr')).toHaveCount(3);
  await expect(page.getByRole('region', { name: 'Summary' })).toContainText('3 waiting, 0 live');
  const evidence = page.getByRole('region', { name: 'Evidence' });
  await expect(evidence).toContainText('All 3 accounts used one network');
  await expect(evidence.getByRole('rowheader', { name: 'Timing' })).toBeVisible();
  await checkPage(page);

  await page.getByRole('button', { name: 'Mark normal' }).click();
  await expect(page.getByText('Choose what this network or device is.')).toBeVisible();
  await page.getByLabel('What is it?').selectOption('office');
  await page.getByLabel('What you checked').fill('One company’s office. Three people, different words, two products.');
  await page.getByRole('button', { name: 'Mark normal' }).click();
  await expect(page).toHaveURL(`${DESK}/clusters?done=normal`);
  await expect(page.getByRole('status')).toContainText('Marked normal.');
  await page.getByRole('link', { name: /^Marked normal/ }).click();
  await expect(page.locator('tr', { hasText: ref })).toContainText('Normal: an office or co-working space');
  await checkPage(page);

  // Trust rules (O02): every rule, and the reviews above counted against the ones they hit.
  if (await menu.isVisible()) await menu.click();
  await page.locator('a[href="/trust-rules"]:visible').first().click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Trust rules');
  await expect(page.getByRole('region', { name: 'Rules, in the order they run' }).locator('tbody tr')).toHaveCount(18);
  await expect(page.getByRole('region', { name: 'How the score decides' })).toContainText('a person reads every review');
  await checkPage(page);
  w.expectClean();
});

test('a review ring is acted on only after a second trust lead approves (O04)', async ({ page, browser }, info) => {
  test.setTimeout(180_000);
  const phone = info.project.name === 'phone';
  const ip = `10.252.${phone ? 2 : 1}.9`;
  const run = `${info.project.name}${Date.now() % 1e7}`;
  const titles = ['Saral Books changed how we bill', 'Saral Books is the one to pick', 'Nothing beats Saral Books for invoices'];
  const writers: { email: string; ctx: Awaited<ReturnType<typeof browser.newContext>> }[] = [];
  for (const [i, title] of titles.entries()) {
    const ctx = await browser.newContext({ viewport: page.viewportSize(), isMobile: phone, extraHTTPHeaders: { 'cf-connecting-ip': ip } });
    const p = await ctx.newPage();
    const email = `ring${i}.${run}@kitebooks.example`;
    await signIn(p, email, { name: ['Gita Rao', 'Hari Das', 'Isha Sen'][i] });
    await writeReview(p, 'saral-books', title);
    await p.getByRole('button', { name: /^Send review/ }).click();
    await expect(p).toHaveURL(/\/reviews\/sent\/[0-9a-z]{8}$/);
    writers.push({ email, ctx });
  }

  const w = watch(page);
  await joinDesk(page, 'Samir Gupta', 'samir@naiview.com', '/clusters');
  const row = page.locator('tr', { hasText: 'Saral Books (3)' });
  const ref = (await row.locator('a').textContent())!.trim();
  await row.getByRole('link', { name: ref }).click();
  const act = page.getByRole('region', { name: 'Act on this ring' });
  await expect(act).toContainText('3 waiting won’t be published');
  // The ring praised Saral Books, which has a business: pausing its invites is offered, with the email its owners would get.
  // Not chosen here: other tests send that business's invites.
  await expect(act).toContainText(/Pause .+’s review invites for 30 days/);
  await expect(act).toContainText(/“Review invites for .+ are paused until \d{1,2} [A-Z][a-z]{2} \d{4} \(UTC\)”/);
  await checkPage(page);
  await act.getByRole('button', { name: 'Ask for approval' }).click();
  await expect(page.getByText('Choose at least one action.')).toBeVisible();
  await page.getByLabel('Lock 3 accounts').check();
  await page.getByLabel('Take down 3 reviews').check();
  await page.getByLabel('Why this is a ring').fill('Three new accounts on one network, the same product, all within minutes.');
  await page.getByRole('button', { name: 'Ask for approval' }).click();
  await expect(page.getByRole('status')).toContainText('Asked. A trust lead other than you approves it');
  await expect(page.getByRole('region', { name: 'Waiting for a second approver' })).toContainText('You asked, so a trust lead other than you approves it.');
  await expect(page.getByRole('button', { name: /^Approve/ })).toHaveCount(0);
  await checkPage(page);

  const ctx = await browser.newContext({ viewport: page.viewportSize(), isMobile: phone });
  const lead = await ctx.newPage();
  const wl = watch(lead);
  await joinDesk(lead, 'Anika Bhat', 'anika@naiview.com', '/approvals');
  await expect(lead.getByRole('heading', { level: 1 })).toHaveText('Approvals');
  await expect(lead.locator('li', { hasText: `Cluster ${ref}` })).toContainText('Lock 3 accounts and take down their reviews');
  await checkPage(lead);
  await lead.getByRole('link', { name: `Open Cluster ${ref}` }).click();
  await expect(lead.getByRole('heading', { level: 1 })).toHaveText(`Cluster ${ref}`);
  await lead.getByRole('button', { name: 'Approve: lock 3 accounts and take down 3 reviews' }).click();
  await expect(lead.getByRole('status')).toContainText('Approved and done.');
  await expect(lead.getByRole('region', { name: 'Ring acted on' })).toContainText('3 accounts locked; 3 waiting reviews not published.');
  await expect(lead.getByRole('region', { name: 'Summary' })).toContainText('0 waiting, 0 live, 3 not published');
  await checkPage(lead);

  // The writer is signed out and, signing in again, sees why.
  const writer = await writers[0]!.ctx.newPage();
  await writer.goto('/account');
  await expect(writer).toHaveURL(/\/signin/);
  await signIn(writer, writers[0]!.email);
  await writer.goto('/account');
  await expect(writer.getByRole('heading', { level: 1 })).toHaveText('Your account is locked');
  await expect(writer.getByText('one of several accounts on one network writing reviews together', { exact: false })).toBeVisible();
  for (const x of writers) await x.ctx.close();
  await ctx.close();
  wl.expectClean();
  w.expectClean();
});
