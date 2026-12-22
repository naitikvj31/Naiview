/** “Is this really NaiView?” (Y06): a business owner checks a sender and reports it; support reads it on the desk. */
import { expect, test } from '@playwright/test';
import { asNewVisitor, checkPage, DESK, joinDesk, watch } from './helpers';

test('check a lookalike sender, report it, and support marks it done', async ({ page, browser }, info) => {
  const w = watch(page);
  await asNewVisitor(page, info);
  await page.goto('/');
  await page.getByRole('contentinfo').getByRole('link', { name: 'Is this really NaiView?' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Is this really NaiView?');
  await checkPage(page);

  await page.getByLabel('Paste what you got').fill('offers@naiveiw.com');
  await page.getByRole('button', { name: 'Check' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'naiveiw.com looks like NaiView but isn’t' })).toBeVisible();

  const warning = page.getByText('This is a scam, whoever sent it');
  await expect(warning).toBeHidden();
  await page.getByLabel('Pay to remove or hide a review').check();
  await expect(warning).toBeVisible();

  await page.getByLabel('What happened?').fill('offers@naiveiw.com asked us to pay by UPI to take down a one-star review.');
  await page.getByLabel(/Your email/).fill(`owner.${info.project.name}@ankurtextiles.example`);
  await page.getByRole('button', { name: 'Send report' }).click();
  const thanks = page.getByRole('status').filter({ hasText: /Your report is SC-\d+\./ });
  await expect(thanks).toBeVisible();
  const number = /SC-\d+/.exec((await thanks.textContent())!)![0];
  await checkPage(page);
  w.expectClean();

  const desk = await (await browser.newContext({ viewport: page.viewportSize(), isMobile: info.project.name === 'phone' })).newPage();
  await joinDesk(desk, 'Sana Khan', 'sana@naiview.com', '/scam-reports');
  const card = desk.getByRole('listitem').filter({ hasText: number });
  await expect(card.getByText('Pay to remove or hide a review')).toBeVisible();
  await expect(card.getByText(`owner.${info.project.name}@ankurtextiles.example`)).toBeVisible();
  await checkPage(desk);
  await card.getByRole('button', { name: `Mark done ${number}` }).click();
  await expect(desk.getByRole('status').filter({ hasText: 'Marked done.' })).toBeVisible();
  await desk.goto(`${DESK}/scam-reports?show=done`);
  await expect(desk.getByRole('heading', { name: number })).toBeVisible();
});
