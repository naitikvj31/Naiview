/** Grievance Officer (Y07): someone complains from the footer, gets a case number by email, and a trust lead decides. */
import { expect, test } from '@playwright/test';
import { asNewVisitor, checkPage, DESK, joinDesk, mailCount, mailOf, ORIGIN, pick, watch } from './helpers';

test('complain to the Grievance Officer, get a case number, and get the decision by email', async ({ page, browser }, info) => {
  test.setTimeout(90_000);
  const w = watch(page);
  const email = `asha.${info.project.name}@shop.example`;
  await asNewVisitor(page, info);
  await page.goto('/');
  await page.getByRole('contentinfo').getByRole('link', { name: 'Grievance Officer' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Complain to our Grievance Officer');
  await checkPage(page);

  await page.getByRole('button', { name: 'Send to the Grievance Officer' }).click();
  await expect(page.locator('#error-summary')).toContainText('Choose what it is about.');
  await checkPage(page);

  await pick(page, 'topic', 'content');
  await page.getByLabel(/Link to it/).fill(`${ORIGIN}/products/neev-crm/reviews`);
  await page.getByLabel('What happened, and what should we do?').fill('A review of my shop gives my home address. I reported it and it is still up.');
  await page.getByLabel('Your name').fill('Asha Verma');
  await page.getByLabel('Your email').fill(email);
  const before = mailCount();
  await page.getByRole('button', { name: 'Send to the Grievance Officer' }).click();
  const thanks = page.getByRole('status').filter({ hasText: /Your case is GR-[0-9A-Z]{6}\./ });
  await expect(thanks).toBeVisible();
  const caseId = /GR-[0-9A-Z]{6}/.exec((await thanks.textContent())!)![0];
  await expect(thanks).toContainText(/We emailed a\*+@shop\.example to confirm/);
  const ack = await mailOf(email, 'B11', before);
  expect(ack.text).toContain(`Case ${caseId}`);
  await checkPage(page);
  w.expectClean();

  const desk = await (await browser.newContext({ viewport: page.viewportSize(), isMobile: info.project.name === 'phone' })).newPage();
  const wd = watch(desk);
  await joinDesk(desk, 'Ira Bose', 'ira@naiview.com');
  await desk.goto(`${DESK}/grievances`);
  await expect(desk.getByRole('heading', { level: 1 })).toHaveText('Grievances');
  await checkPage(desk);
  await desk.getByRole('link', { name: caseId }).click();
  await expect(desk.getByRole('heading', { level: 1 })).toHaveText(caseId);
  await expect(desk.getByText('Asha Verma · a')).toBeVisible();
  await expect(desk.getByRole('link', { name: `${ORIGIN}/products/neev-crm/reviews` })).toBeVisible();
  await checkPage(desk);

  await desk.getByRole('button', { name: 'Send decision' }).click();
  await expect(desk.locator('#error-summary')).toContainText('Use 20 to 1000 characters.');
  const decision = 'We removed the review. It gave your home address, which our guidelines don’t allow.';
  await desk.getByLabel('Your decision, as they will read it').fill(decision);
  const sent = mailCount();
  await desk.getByRole('button', { name: 'Send decision' }).click();
  await expect(desk.getByRole('status').filter({ hasText: 'Decision sent. They have it by email.' })).toBeVisible();
  const mail = await mailOf(email, 'B12', sent);
  expect(mail.text).toContain(decision);
  await desk.goto(`${DESK}/grievances?show=decided`);
  await expect(desk.getByRole('link', { name: caseId })).toBeVisible();
  await checkPage(desk);
  wd.expectClean();
});
