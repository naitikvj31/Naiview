/** Who has a support case (H04): assign one to a teammate, take it yourself, then hand your cases over. */
import { expect, test } from '@playwright/test';
import { asNewVisitor, checkPage, DESK, joinDesk, mailCount, mailOf, signIn, watch } from './helpers';

test('assign a case, take it, and hand your cases over', async ({ page, browser }, info) => {
  const email = `rohan.${info.project.name}@ankurtextiles.example`;
  await asNewVisitor(page, info);
  await page.goto('/support/new');
  await signIn(page, email, { name: 'Rohan Gupta' });
  if (!page.url().endsWith('/support/new')) await page.goto('/support/new');
  await page.getByLabel('My review', { exact: true }).check();
  await page.getByLabel('Subject').fill('Can’t change my display name');
  await page.getByLabel('What happened?').fill('I want my reviews to show my first name only, but the account page keeps the full name.');
  await page.getByRole('button', { name: 'Send to support' }).click();
  const sent = page.getByRole('status').filter({ hasText: /Sent\. Your case is C-\d{6}\./ });
  await expect(sent).toBeVisible();
  const ref = /C-\d{6}/.exec((await sent.textContent())!)![0];

  const context = { viewport: page.viewportSize(), isMobile: info.project.name === 'phone' };
  // Only people who have joined the desk can be given a case.
  const teammate = await (await browser.newContext(context)).newPage();
  await joinDesk(teammate, 'Hina Mirza', 'hina@naiview.com', '/support');
  const desk = await (await browser.newContext(context)).newPage();
  const d = watch(desk);
  await joinDesk(desk, 'Salma Qadri', 'salma@naiview.com', '/support');
  await desk.getByRole('link', { name: ref }).click();
  const assign = desk.getByRole('region', { name: 'Assign' });
  await assign.getByLabel('Give it to').selectOption({ label: 'Hina Mirza' });
  let before = mailCount();
  await assign.getByRole('button', { name: 'Assign' }).click();
  await expect(desk.getByRole('status')).toHaveText('Assigned. We emailed them.');
  expect((await mailOf('hina@naiview.com', 'J11', before)).subject).toBe(`[${ref}] Assigned to you: Can’t change my display name`);
  await expect(desk.getByRole('region', { name: 'Case' })).toContainText('Hina Mirza');
  await checkPage(desk);

  await desk.getByRole('region', { name: 'Assign' }).getByLabel('Give it to').selectOption({ label: 'Salma Qadri' });
  await desk.getByRole('region', { name: 'Assign' }).getByRole('button', { name: 'Assign' }).click();
  await expect(desk.getByRole('status')).toHaveText('It’s yours now.');

  await desk.goto(`${DESK}/support?show=mine`);
  await expect(desk.getByRole('link', { name: ref })).toBeVisible();
  const hand = desk.getByRole('region', { name: 'Hand over your cases' });
  await hand.getByLabel('Give them to').selectOption({ label: 'Hina Mirza' });
  before = mailCount();
  await hand.getByRole('button', { name: 'Hand them over' }).click();
  await expect(desk.getByRole('status')).toHaveText('Handed over. We emailed them the list.');
  const moved = await mailOf('hina@naiview.com', 'J14', before);
  expect(moved.subject).toBe('1 case moved to you from Salma Qadri');
  expect(moved.text).toContain(`${ref} · Can’t change my display name`);
  await expect(desk.getByRole('link', { name: ref })).toHaveCount(0);
  await checkPage(desk);
  d.expectClean();
});
