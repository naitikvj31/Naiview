/** B04, S08, V01: an owner opens demo times and adds a meeting link; a buyer in New York books a time and moves it. */
import { expect, test } from '@playwright/test';
import { asNewVisitor, checkPage, mailCount, mailOf, signIn, watch } from './helpers';

const OWNER = 'jatin@saralbooks.example';
const BASE = '/business/listings/saral-books';

test('an owner opens demo times, and a buyer books one in their own time zone and moves it', async ({ page, browser }, info) => {
  test.setTimeout(120_000);
  const tag = `${info.project.name}${Date.now() % 1e7}`;
  const w = watch(page);
  await asNewVisitor(page, info);
  await signIn(page, OWNER, { as: 'business' });

  // Demo times, from the requests page.
  await page.goto(`${BASE}/leads`);
  await page.getByRole('link', { name: 'Demo times' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Demo times for Saral Books');
  await page.getByLabel('Your time zone').selectOption('Asia/Kolkata');
  await page.getByLabel('Length').selectOption('30');
  await page.getByLabel('Notice you need').selectOption('2');
  await checkPage(page);
  await page.getByRole('button', { name: 'Save demo times' }).click();
  await expect(page.getByRole('status')).toHaveText('Demo times saved.');
  await checkPage(page);

  // The owner hosts, with their own link: https, from a meeting service.
  await page.getByRole('link', { name: 'Add my meeting link' }).click();
  const link = page.getByLabel('Link for Saral Software demos');
  await link.fill('http://zoom.us/j/5550001111');
  await page.getByRole('button', { name: 'Save the link for Saral Software' }).click();
  await expect(page.getByText('Use a secure link that starts with https://')).toBeVisible();
  await checkPage(page);
  await link.fill('https://zoom.us/j/5550001111');
  await page.getByRole('button', { name: 'Save the link for Saral Software' }).click();
  await expect(page.getByRole('status')).toHaveText('Link saved. Buyers can book you when the hours allow.');
  await checkPage(page);

  // A buyer in New York sees the times in their own zone.
  const context = await browser.newContext({ ...info.project.use, baseURL: info.project.use.baseURL, timezoneId: 'America/New_York' });
  const buyer = await context.newPage();
  const wb = watch(buyer);
  await asNewVisitor(buyer, info);
  await signIn(buyer, `mitali.${tag}@grovercrafts.example`, { name: 'Mitali Grover' });
  await buyer.goto('/products/saral-books/demo');
  await expect(buyer.getByRole('heading', { level: 1 })).toHaveText('Book a free demo');
  await expect(buyer.getByLabel('Time zone')).toHaveValue('America/New_York');
  await checkPage(buyer);
  await buyer.locator('.chips a').first().click();
  await expect(buyer).toHaveURL(/\/products\/saral-books\/demo\?at=/);
  await expect(buyer.locator('.sub')).toContainText('US Eastern time');
  await buyer.getByRole('textbox', { name: 'Company' }).fill('Grover Crafts');
  await buyer.getByLabel('What do you want to see?').fill('GST invoices for two shops.');
  await buyer.getByRole('button', { name: 'Confirm booking' }).click();
  await expect(buyer.locator('#error-summary')).toContainText('Tick the box');
  await checkPage(buyer);
  await buyer.getByLabel('Share my details with Saral Software for this meeting').check();
  let before = mailCount();
  await buyer.getByRole('button', { name: 'Confirm booking' }).click();
  await expect(buyer).toHaveURL(/\/account\/demos\/[0-9a-z]{10}\?done=booked$/);
  await expect(buyer.getByRole('status')).toHaveText('Booked. We emailed you both, with a calendar file.');
  await checkPage(buyer);
  expect((await mailOf(OWNER, 'H05', before)).text).toContain('GST invoices for two shops.');

  // The owner sees it in Meetings and in My day.
  await page.goto(`${BASE}/demos`);
  await expect(page.getByRole('row').filter({ hasText: 'Mitali Grover' })).toContainText('Booked');
  await checkPage(page);
  await page.goto('/business/my-day');
  await expect(page.getByRole('link', { name: 'Mitali Grover' }).first()).toBeVisible();
  await checkPage(page);

  // The buyer moves it to another time.
  await buyer.getByRole('link', { name: 'Reschedule' }).click();
  await expect(buyer.getByRole('heading', { level: 1 })).toHaveText('Move the demo');
  await checkPage(buyer);
  await buyer.locator('.chips a').nth(1).click();
  before = mailCount();
  await buyer.getByRole('button', { name: 'Move it to this time' }).click();
  await expect(buyer.getByRole('status')).toHaveText('Moved. We emailed you both the new time.');
  await mailOf(OWNER, 'H08', before);
  await checkPage(buyer);

  // Stopping demo times brings back the request form; the booked demo stays.
  await page.goto(`${BASE}/leads/hours`);
  await page.getByRole('button', { name: 'Stop taking bookings' }).click();
  await expect(page.getByRole('status')).toHaveText('Stopped. Buyers see the request form again.');
  await checkPage(page);
  await buyer.goto('/products/saral-books/demo');
  await expect(buyer.getByRole('heading', { level: 1 })).toHaveText('You already asked Saral Software');
  await checkPage(buyer);
  w.expectClean();
  wb.expectClean();
  await context.close();
});
