/** Appeals (O03, J10): a trust lead locks an account, its owner appeals once, and another trust lead decides. */
import { expect, test } from '@playwright/test';
import { asNewVisitor, checkPage, DESK, joinDesk, mailCount, mailOf, signIn, watch } from './helpers';

test('a locked member appeals, the trust lead who locked it can’t keep the lock, and another one unlocks it', async ({ page, browser }, info) => {
  test.setTimeout(120_000);
  const phone = info.project.name === 'phone';
  const fresh = () => browser.newContext(phone ? { viewport: page.viewportSize()!, isMobile: true, hasTouch: true } : {});
  const email = `kiran.${info.project.name}@lotus.example`;
  const member = await (await fresh()).newPage();
  const wm = watch(member);
  await asNewVisitor(member, info);
  await signIn(member, email, { name: 'Kiran Das' });

  const wd = watch(page);
  await joinDesk(page, 'Rhea Joshi', 'rhea@naiview.com');
  if (phone) await page.getByLabel('Desk menu').click();
  await page.getByRole('link', { name: 'People' }).filter({ visible: true }).first().click();
  await page.getByLabel('Name or full email address').fill(email);
  await page.getByRole('button', { name: 'Search' }).click();
  await page.getByRole('link', { name: 'Open Kiran Das' }).click();
  await page.getByLabel('Reason (shown to them)').fill('six reviews came from one device for products of a single business');
  let before = mailCount();
  await page.getByRole('button', { name: 'Lock account' }).click();
  await expect(page.getByText('Account locked. Every session ended.')).toBeVisible();
  expect((await mailOf(email, 'B13', before)).text).toContain('/account/appeal');

  await signIn(member, email);
  await member.goto('/account');
  await expect(member.getByRole('heading', { level: 1 })).toHaveText('Your account is locked');
  await expect(member.getByText(/You can appeal once, until/)).toBeVisible();
  await checkPage(member);
  await member.getByRole('main').getByRole('link', { name: 'Appeal' }).click();
  await expect(member.getByRole('heading', { level: 1 })).toHaveText('Appeal the lock');
  await checkPage(member);
  await member.getByRole('button', { name: 'Send appeal' }).click();
  await expect(member.locator('#error-summary')).toContainText('Tell us what we got wrong');
  await member.getByLabel('What did we get wrong?').fill('Our office shares one laptop for reviews. We pay for both products and I can send the invoices.');
  before = mailCount();
  await member.getByRole('button', { name: 'Send appeal' }).click();
  await expect(member.getByRole('status')).toContainText('Appeal sent.');
  const ref = /AP-[0-9A-Z]{8}/.exec((await member.getByText(/Your appeal AP-/).textContent())!)![0];
  expect((await mailOf(email, 'B19', before)).subject).toContain(ref);
  await checkPage(member);

  await page.goto(`${DESK}/appeals`);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Appeals');
  const row = page.getByRole('row').filter({ hasText: ref });
  await expect(row).toContainText('Your lock: you can only unlock');
  await checkPage(page);
  await row.getByRole('link', { name: `Open ${ref}` }).click();
  await expect(page.getByText('Only another trust lead can keep it locked')).toBeVisible();
  await expect(page.getByLabel(/^Keep locked:/)).toHaveCount(0);
  await checkPage(page);

  const lead = await (await fresh()).newPage();
  const wl = watch(lead);
  await joinDesk(lead, 'Yusuf Khan', 'yusuf@naiview.com');
  if (phone) await lead.getByLabel('Desk menu').click();
  await lead.getByRole('link', { name: 'Appeals' }).filter({ visible: true }).first().click();
  await lead.getByRole('row').filter({ hasText: ref }).getByRole('link', { name: `Open ${ref}` }).click();
  await expect(lead.getByRole('heading', { level: 1 })).toContainText(ref);
  await expect(lead.getByText('by Rhea Joshi')).toBeVisible();
  await checkPage(lead);
  await lead.getByRole('button', { name: 'Decide and email Kiran' }).click();
  await expect(lead.locator('#error-summary')).toContainText('Choose Unlock or Keep locked.');
  await lead.getByLabel(/^Unlock:/).check();
  await lead.getByLabel('Your answer, as they will read it').fill('Your invoices show your company pays for both products, so the reviews are genuine.');
  before = mailCount();
  await lead.getByRole('button', { name: 'Decide and email Kiran' }).click();
  await expect(lead.getByRole('status')).toContainText('Appeal decided.');
  await checkPage(lead);

  const back = await mailOf(email, 'B15', before);
  expect(back.text).toContain('We read your appeal and agree with you.');
  await member.goto('/account');
  await expect(member.getByRole('heading', { level: 1 })).not.toHaveText('Your account is locked');
  for (const w of [wm, wd, wl]) w.expectClean();
  await member.context().close();
  await lead.context().close();
});
