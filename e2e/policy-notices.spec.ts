/** Policy notices (B17, B21): a visitor confirms subprocessor emails; a trust lead announces a subprocessor and an admin approves it. */
import { expect, test } from '@playwright/test';
import { checkPage, joinDesk, mailCount, mailOf, watch } from './helpers';

const dayAhead = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);

test('a follower confirms by email, and a new subprocessor waits for a second person', async ({ page, browser }, info) => {
  const phone = info.project.name === 'phone';
  const email = `follow-${info.project.name}-${Date.now() % 1e7}@example.com`;
  const company = `Mailrelay ${info.project.name}`;

  const w = watch(page);
  await page.goto('/trust/subprocessors');
  await checkPage(page);
  await page.getByLabel('Your email').fill(email);
  const before = mailCount();
  await page.getByRole('button', { name: 'Email me first' }).click();
  await expect(page.getByRole('status')).toContainText('Check your inbox');
  const mail = await mailOf(email, 'B21', before);
  const link = /https?:\/\/\S+?(\/trust\/subprocessors\/confirm\/[\w-]{43})/.exec(mail.text)![1]!;
  await page.goto(link);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Get subprocessor emails?');
  await checkPage(page);
  await page.getByRole('button', { name: 'Confirm' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('You’re on the list');
  w.expectClean();

  const lead = await (await browser.newContext({ viewport: page.viewportSize(), isMobile: phone })).newPage();
  const l = watch(lead);
  await joinDesk(lead, 'Indu Rawat', 'indu@naiview.com', '/');
  if (phone) await lead.getByLabel('Desk menu').click();
  await lead.getByRole('link', { name: /^Policy notices/ }).filter({ visible: true }).first().click();
  await expect(lead.getByRole('heading', { level: 1 })).toHaveText('Policy notices');
  await checkPage(lead);
  await lead.getByRole('button', { name: 'Announce the subprocessor' }).click();
  await expect(lead.getByText('Enter the company’s name.').first()).toBeVisible();
  await checkPage(lead);
  await lead.getByLabel('Company').fill(company);
  await lead.getByLabel('What it does for us').fill('Sends NaiView’s emails');
  await lead.getByLabel('Personal data it sees').fill('Email addresses and what each email says');
  await lead.getByLabel('Where it handles the data').fill('India');
  await lead.getByLabel('Starts on').fill(dayAhead(40));
  await lead.getByRole('button', { name: 'Announce the subprocessor' }).click();
  await expect(lead.getByRole('status')).toContainText('nothing is sent until they do');
  await expect(lead.getByRole('button', { name: /^Approve/ })).toHaveCount(0);
  await checkPage(lead);
  l.expectClean();

  const admin = await (await browser.newContext({ viewport: page.viewportSize(), isMobile: phone })).newPage();
  const a = watch(admin);
  await joinDesk(admin, 'Hari Prasad', 'hari@naiview.com', '/approvals');
  await expect(admin.getByText(`${company} becomes a subprocessor on`)).toBeVisible();
  await checkPage(admin);
  await admin.getByRole('link', { name: /^Open PN-/ }).first().click();
  await expect(admin.getByRole('heading', { level: 1 })).toHaveText('Policy notices');
  await admin.getByRole('button', { name: /^Approve PN-/ }).first().click();
  await expect(admin.getByRole('status')).toContainText('Approved.');
  await checkPage(admin);
  a.expectClean();

  await page.goto('/trust/subprocessors');
  await expect(page.getByRole('heading', { name: 'Coming' })).toBeVisible();
  await expect(page.getByRole('heading', { name: company })).toBeVisible();
  await checkPage(page);
});
