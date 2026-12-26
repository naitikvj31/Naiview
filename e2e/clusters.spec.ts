/** Fraud signals: clusters (F02) with their evidence (O04). Three accounts write from one network; a senior moderator marks it normal, then reads the Trust rules (O02). */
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
