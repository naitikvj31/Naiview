/** Trust Map (G02): a buyer reads the map, switches views, asks about a position; the research team fixes the map. */
import { expect, test } from '@playwright/test';
import { asNewVisitor, checkPage, joinDesk, watch } from './helpers';

const NOTE = 'Two Patang CRM reviews were counted twice. They now count once.';

test('a buyer reads the map and asks; the research team fixes it with a public note', async ({ page, browser }, info) => {
  const w = watch(page);
  await asNewVisitor(page, info);
  await page.goto('/categories/crm');
  await page.getByRole('link', { name: /^CRM software Trust Map, Q[1-4] 20\d\d$/ }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(/^CRM software Trust Map, Q[1-4] 20\d\d$/);
  await checkPage(page);

  await page.getByRole('link', { name: /^Patang CRM: satisfaction \d+, market presence \d+, / }).click();
  await expect(page).toHaveURL(/#p-patang-crm$/);
  const card = page.getByRole('article', { name: 'Patang CRM' });
  await expect(card).toContainText('from all company sizes, last 12 months');
  await expect(card.getByRole('link', { name: 'Read reviews' })).toHaveAttribute('href', '/products/patang-crm/reviews');
  await expect(page.getByRole('region', { name: 'Not on the map this quarter' })).toContainText('Meghdoot CRM');

  await page.getByRole('link', { name: 'Small business' }).click();
  await expect(page.getByRole('heading', { name: 'No product is on this map yet' })).toBeVisible();
  await page.getByRole('link', { name: 'All sizes' }).click();
  await page.getByRole('link', { name: 'Table', exact: true }).click();
  await expect(page.getByRole('table')).toContainText('Patang CRM');
  await checkPage(page);

  await page.getByRole('link', { name: 'Tell the research team' }).click();
  await page.getByRole('button', { name: 'Send to the research team' }).click();
  await expect(page.getByRole('alert')).toContainText('Fix 3 things to send:');
  await page.getByLabel('Product', { exact: true }).selectOption({ label: 'Patang CRM' });
  await page.getByLabel('What looks wrong?').fill('Patang CRM shows 10 counted reviews, but its page lists more this year.');
  const email = `asha.${info.project.name}@firm.example`;
  await page.getByLabel('Work email').fill(email);
  await page.getByRole('button', { name: 'Send to the research team' }).click();
  const sent = page.getByRole('status').filter({ hasText: /Sent as TM-\d+/ });
  const number = /TM-\d+/.exec((await sent.textContent())!)![0];
  await checkPage(page);
  w.expectClean();

  const desk = await (await browser.newContext({ viewport: page.viewportSize(), isMobile: info.project.name === 'phone' })).newPage();
  const d = watch(desk);
  await joinDesk(desk, 'Meenal Kapoor', 'meenal@naiview.com', '/map-questions');
  await expect(desk.getByRole('heading', { level: 1 })).toHaveText('Trust Map questions');
  const q = desk.getByRole('region', { name: number });
  await expect(q).toContainText(email);
  await q.getByText('The data was wrong: fix the map').click();
  await q.getByLabel('Public note on the map').fill(NOTE);
  await q.getByRole('button', { name: 'Rebuild the map with this note' }).click();
  await expect(desk.getByRole('status')).toContainText('Map rebuilt, with your note on it.');
  await checkPage(desk);
  d.expectClean();

  // Browsers keep a public page for a minute; a reload asks again.
  await page.goto('/categories/crm/trust-map');
  await page.reload();
  await expect(page.getByText(NOTE)).toBeVisible();
  w.expectClean();
});
