/** A banned member emails for a copy, then a deletion (B22): each is confirmed from their own inbox, and a second person approves the deletion. */
import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { asNewVisitor, checkPage, DESK, joinDesk, mailCount, mailOf, pick, signIn, watch } from './helpers';

const linkIn = (text: string, page: 'request' | 'copy' | 'keep') => new RegExp(`/privacy/${page}/[0-9a-f.-]+`).exec(text)![0];

test('a banned member gets a copy and a deletion by email, with links that need no sign-in', async ({ page, browser }, info) => {
  test.setTimeout(150_000);
  const phone = info.project.name === 'phone';
  const fresh = () => browser.newContext(phone ? { viewport: page.viewportSize()!, isMobile: true, hasTouch: true } : {});
  const email = `tarun.${info.project.name}@emailedask.example`;
  const member = await (await fresh()).newPage();
  const wm = watch(member);
  await asNewVisitor(member, info);
  await signIn(member, email, { name: 'Tarun Gokhale' });

  const wd = watch(page);
  await joinDesk(page, 'Varsha Naidu', 'varsha@naiview.com', '/people');
  await page.getByLabel('Name or full email address').fill(email);
  await page.getByRole('button', { name: 'Search' }).click();
  await page.getByRole('link', { name: 'Open Tarun Gokhale' }).click();
  await pick(page, 'banReason', 'abuse');
  await page.getByLabel('What you found (only trust leads see it)').fill('Threats in three answers to other members, all kept with the reports.');
  await page.getByRole('button', { name: 'Ask to ban' }).click();
  await expect(page.getByRole('status')).toContainText('Nothing changes until');
  const person = page.url().split('?')[0]!;
  const ban = /BN-[0-9A-Z]{8}/.exec((await page.getByText(/^Ban BN-[0-9A-Z]{8} waits/).textContent())!)![0];

  const second = await (await fresh()).newPage();
  const ws = watch(second);
  await joinDesk(second, 'Girish Patil', 'girish@naiview.com', `/bans/${ban.slice(3).toLowerCase()}`);
  // A ban needs a third trust lead, who could decide the appeal.
  const third = await (await fresh()).newPage();
  await joinDesk(third, 'Pallavi Wagh', 'pallavi@naiview.com');
  await second.getByRole('button', { name: 'Approve: ban the account' }).click();
  await expect(second.getByRole('status')).toContainText('Banned.');

  // The copy.
  await page.goto(`${DESK}/privacy-requests`);
  await expect(page.getByRole('region', { name: 'Someone emailed privacy@naiview.com' })).toContainText('Send everyone this reply, account or not');
  await checkPage(page);
  await page.goto(person);
  await page.getByRole('link', { name: 'Log a request they emailed' }).click();
  await page.getByRole('button', { name: 'Log and send the link' }).click();
  await expect(page.locator('#error-summary')).toContainText('Choose what they asked for.');
  await checkPage(page);
  await pick(page, 'kind', 'emailed_copy');
  let before = mailCount();
  await page.getByRole('button', { name: 'Log and send the link' }).click();
  await expect(page.getByRole('status')).toContainText('Nothing happens until they confirm.');
  await checkPage(page);

  let link = linkIn((await mailOf(email, 'B22', before)).text, 'request');
  await member.context().clearCookies();
  await member.goto(link);
  await expect(member.getByRole('heading', { level: 1 })).toHaveText('Is this request yours?');
  await checkPage(member);
  before = mailCount();
  await member.getByRole('button', { name: 'Yes, send my copy' }).click();
  await expect(member.getByRole('heading', { level: 1 })).toHaveText('We’re getting your copy ready');
  await checkPage(member);
  link = linkIn((await mailOf(email, 'B02', before)).text, 'copy');
  await member.goto(link);
  await checkPage(member);
  const [file] = await Promise.all([member.waitForEvent('download'), member.getByRole('button', { name: 'Download the ZIP file' }).click()]);
  expect(file.suggestedFilename()).toMatch(/^naiview-data-\d{4}-\d{2}-\d{2}\.zip$/);
  expect(readFileSync(await file.path()).subarray(0, 2).toString()).toBe('PK');
  await member.goto(link);
  await expect(member.getByRole('heading', { level: 1 })).toHaveText('This link has ended');
  await checkPage(member);

  // The deletion.
  await page.goto(person);
  await page.getByRole('link', { name: 'Log a request they emailed' }).click();
  await pick(page, 'kind', 'emailed_delete');
  before = mailCount();
  await page.getByRole('button', { name: 'Log and send the link' }).click();
  await expect(page.getByRole('status')).toContainText('Logged.');
  const request = new URL(page.url()).pathname;
  await member.goto(linkIn((await mailOf(email, 'B22', before)).text, 'request'));
  await checkPage(member);
  await member.getByRole('button', { name: 'Yes, delete my account' }).click();
  await expect(member.getByRole('heading', { level: 1 })).toHaveText('We have your yes');
  await page.goto(`${DESK}${request}`);
  await expect(page.getByText('someone else on the privacy desk approves it')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Approve the deletion' })).toHaveCount(0);
  await checkPage(page);

  await second.goto(`${DESK}/approvals`);
  await second.getByRole('link', { name: `Open ${request.split('/').at(-1)}` }).click();
  await checkPage(second);
  before = mailCount();
  await second.getByRole('button', { name: 'Approve the deletion' }).click();
  await expect(second.getByRole('status')).toContainText('Approved.');
  await checkPage(second);

  await member.goto(linkIn((await mailOf(email, 'B03', before)).text, 'keep'));
  await expect(member.getByRole('heading', { level: 1 })).toHaveText('Keep your account?');
  await checkPage(member);
  await member.getByRole('button', { name: 'Keep my account' }).click();
  await expect(member.getByRole('heading', { level: 1 })).toHaveText('Your account is kept');
  await checkPage(member);
  for (const w of [wm, wd, ws]) w.expectClean();
  for (const p of [member, second, third]) await p.context().close();
});
