/** Banning a member account (B14): one trust lead asks, a second approves, and the member's sign-in lands on the ban page. */
import { expect, test } from '@playwright/test';
import { asNewVisitor, checkPage, DESK, joinDesk, mailCount, mailOf, pick, signIn, watch } from './helpers';

test('a trust lead asks to ban a member, another approves, and the member can only appeal, to a third', async ({ page, browser }, info) => {
  test.setTimeout(120_000);
  const phone = info.project.name === 'phone';
  const fresh = () => browser.newContext(phone ? { viewport: page.viewportSize()!, isMobile: true, hasTouch: true } : {});
  const email = `rehan.${info.project.name}@lotus.example`;
  const member = await (await fresh()).newPage();
  const wm = watch(member);
  await asNewVisitor(member, info);
  await signIn(member, email, { name: 'Rehan Kapur' });

  const wd = watch(page);
  await joinDesk(page, 'Rohit Malhotra', 'rohit@naiview.com');
  if (phone) await page.getByLabel('Desk menu').click();
  await page.getByRole('link', { name: 'People and accounts' }).filter({ visible: true }).first().click();
  await page.getByLabel('Name or full email address').fill(email);
  await page.getByRole('button', { name: 'Search' }).click();
  await page.getByRole('link', { name: 'Open Rehan Kapur' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Rehan Kapur');
  await page.getByRole('button', { name: 'Ask to ban' }).click();
  await expect(page.locator('#error-summary')).toContainText('Choose why.');
  await checkPage(page);
  await pick(page, 'banReason', 'ring');
  await page.getByLabel('What you found (only trust leads see it)').fill('Six reviews of LedgerLeaf came from one device in an hour, and all name the same rival.');
  await page.getByRole('button', { name: 'Ask to ban' }).click();
  await expect(page.getByRole('status')).toContainText('Nothing changes until a second trust lead approves it.');
  const ref = /BN-[0-9A-Z]{8}/.exec((await page.getByText(/^Ban BN-[0-9A-Z]{8} waits for a second trust lead/).textContent())!)![0];
  await checkPage(page);

  await member.goto('/account');
  await expect(member.getByRole('heading', { level: 1 })).not.toHaveText('Your account is banned');

  const lead = await (await fresh()).newPage();
  const wl = watch(lead);
  await joinDesk(lead, 'Sunita Reddy', 'sunita@naiview.com');
  if (phone) await lead.getByLabel('Desk menu').click();
  await lead.getByRole('link', { name: 'Approvals' }).filter({ visible: true }).first().click();
  await expect(lead.getByText('Part of a review ring: Rehan Kapur')).toBeVisible();
  await checkPage(lead);
  await lead.getByRole('link', { name: `Open ${ref}` }).click();
  await expect(lead.getByRole('heading', { level: 1 })).toHaveText(`Ban ${ref}`);
  await checkPage(lead);
  // Nobody could decide the appeal until a third trust lead has joined.
  const third = await (await fresh()).newPage();
  const wt = watch(third);
  await joinDesk(third, 'Omkar Desai', 'omkar@naiview.com');
  let before = mailCount();
  await lead.getByRole('button', { name: 'Approve: ban the account' }).click();
  await expect(lead.getByRole('status')).toContainText('Banned. Every session ended');
  await checkPage(lead);
  const b14 = await mailOf(email, 'B14', before);
  expect(b14.text).toContain(`Decision ${ref}`);
  const link = /\/account\/ban\/[0-9a-f-]{36}\.[0-9a-f]{32}/.exec(b14.text)![0];

  await member.goto('/account');
  await expect(member).toHaveURL(/\/signin/);
  await signIn(member, email);
  await expect(member).toHaveURL(new RegExp(`${link.replace('.', '\\.')}$`));
  await expect(member.getByRole('heading', { level: 1 })).toHaveText('Your account is banned');
  await expect(member.getByText(/because it was part of a group posting fake reviews\./)).toBeVisible();
  await expect(member.getByText(/You can appeal once, until/)).toBeVisible();
  await checkPage(member);
  await member.getByRole('button', { name: 'Send appeal' }).click();
  await expect(member.locator('#error-summary')).toContainText('Tell us what we got wrong');
  await member.getByLabel('What did we get wrong?').fill('Those reviews came from our shared office laptop. I can send the invoices for every product.');
  before = mailCount();
  await member.getByRole('button', { name: 'Send appeal' }).click();
  await expect(member.getByRole('status')).toContainText('Appeal sent.');
  await expect(member.getByText('Your appeal is with a trust lead who had no part in the ban.')).toBeVisible();
  await checkPage(member);
  expect((await mailOf(email, 'B19', before)).subject).toContain(ref);

  await page.goto(`${DESK}/appeals`);
  await expect(page.getByRole('row').filter({ hasText: ref })).toContainText('Your ban: someone else decides');
  await checkPage(page);

  await third.goto(`${DESK}/appeals`);
  await third.getByRole('link', { name: `Open ${ref}` }).click();
  await pick(third, 'outcome', 'lifted');
  await third.getByLabel('Your answer, as they will read it').fill('The invoices match every product you reviewed, so the ban is lifted.');
  await checkPage(third);
  before = mailCount();
  await third.getByRole('button', { name: /^Decide and email/ }).click();
  await expect(third).toHaveURL(/\/appeals\?done=decided/);
  expect((await mailOf(email, 'B15', before)).subject).toBe('The ban on your NaiView account is lifted');
  await signIn(member, email);
  await expect(member).toHaveURL(/\/account$/);
  for (const w of [wm, wd, wl, wt]) w.expectClean();
  await member.context().close();
  await lead.context().close();
  await third.context().close();
});
