/** A business runs its team (S11): lets in someone who asked, invites a teammate by email, changes their role and removes them. */
import { expect, test } from '@playwright/test';
import { asNewVisitor, checkPage, mailCount, mailOf, pick, signIn, watch } from './helpers';

const OWNER = 'jatin@saralbooks.example';
const BUSINESS = 'Saral Software';

test('an owner lets in a teammate who asked, invites another, changes a role and removes them', async ({ page, browser }, info) => {
  const tag = `${info.project.name}${Date.now() % 1e7}`;
  const w = watch(page);
  const fresh = async () => (await browser.newContext({ ...info.project.use, baseURL: info.project.use.baseURL })).newPage();

  // Someone at the company asks to join.
  const askerPage = await fresh();
  await asNewVisitor(askerPage, info);
  const asker = `ravi.${tag}@saralbooks.example`;
  await askerPage.goto('/business/claim/saral-books');
  await signIn(askerPage, asker, { as: 'business', name: 'Ravi Patel', company: BUSINESS });
  await expect(askerPage).toHaveURL(/\/business\/claim\/saral-books$/);
  await askerPage.getByRole('button', { name: 'Ask to join' }).click();
  await expect(askerPage).toHaveURL(/\/business$/);

  // The owner sees the request and lets them in as an analyst.
  await asNewVisitor(page, info);
  await signIn(page, OWNER, { as: 'business' });
  await page.goto('/business');
  await expect(page.locator('.alert', { hasText: `1 person is asking to join ${BUSINESS}` })).toBeVisible();
  await page.getByRole('link', { name: 'Let them in or turn them down' }).click();
  await expect(page).toHaveURL(/\/business\/team\/[0-9a-f-]{36}$/);
  const teamUrl = page.url();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Team');
  await checkPage(page);
  const request = page.getByRole('region', { name: 'Asking to join' });
  await request.getByLabel('Role for Ravi Patel').selectOption('analyst');
  await request.getByRole('button', { name: 'Let Ravi Patel in' }).click();
  await expect(page.locator('.alert-ok')).toHaveText('Done. They’re on the team now.');
  await expect(page.getByRole('region', { name: 'People' })).toContainText('Ravi Patel');
  await askerPage.goto(teamUrl);
  await expect(askerPage.getByText('Only the owner and admins can add or remove people.')).toBeVisible();
  await askerPage.context().close();

  // An invite needs a work email at the company's own domain.
  await page.locator('#f-first_name').fill('Neha');
  await page.locator('#f-email').fill(`neha.${tag}@gmail.com`);
  await page.getByRole('button', { name: 'Send invite' }).click();
  await expect(page.locator('#error-summary')).toContainText('Use a work email at saralbooks.example.');
  await expect(page.locator('#f-email')).toHaveAttribute('aria-invalid', 'true');
  await checkPage(page);

  const invitee = `neha.${tag}@saralbooks.example`;
  const before = mailCount();
  await page.locator('#f-email').fill(invitee);
  await pick(page, 'role', 'editor');
  await page.getByRole('button', { name: 'Send invite' }).click();
  await expect(page.locator('.alert-ok')).toHaveText('Invite sent. It shows under Invites waiting until it’s used.');
  await expect(page.getByRole('region', { name: 'Invites waiting' })).toContainText(`Neha · neha.${tag}@ · Editor`);
  const mail = await mailOf(invitee, 'F06', before);
  expect(mail.subject).toBe(`Jatin Shah invited you to ${BUSINESS} on NaiView`);
  const join = /\/business\/join\/[A-Za-z0-9_-]{20}/.exec(mail.text)![0];

  // The invitee opens the link, signs in with the invited address, and joins with one press.
  const newPage = await fresh();
  await asNewVisitor(newPage, info);
  await newPage.goto(join);
  await expect(newPage.getByRole('heading', { level: 1 })).toHaveText(`Join ${BUSINESS}`);
  await checkPage(newPage);
  await newPage.getByRole('link', { name: 'Sign in to accept' }).click();
  await signIn(newPage, invitee, { as: 'business', name: 'Neha Joshi', company: BUSINESS });
  await expect(newPage).toHaveURL(new RegExp(`${join}$`));
  const joinedBefore = mailCount();
  await newPage.getByRole('button', { name: `Join ${BUSINESS}` }).click();
  await expect(newPage).toHaveURL(/\/business\?joined=1$/);
  await expect(newPage.locator('.alert-ok')).toContainText('You’re on the team now.');
  await checkPage(newPage);
  expect((await mailOf(OWNER, 'F08', joinedBefore)).subject).toBe(`Neha Joshi joined ${BUSINESS} on NaiView`);

  // The owner makes her an admin, then removes her; she loses access at once.
  await page.goto(teamUrl);
  await page.getByRole('link', { name: 'Manage Neha Joshi' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Neha Joshi');
  await checkPage(page);
  const roleBefore = mailCount();
  await pick(page, 'role', 'admin');
  await page.getByRole('button', { name: 'Change role' }).click();
  await expect(page.locator('.alert-ok')).toHaveText('Role changed. We emailed them.');
  expect((await mailOf(invitee, 'F10', roleBefore)).subject).toBe(`You’re now Admin at ${BUSINESS}`);

  await page.getByRole('link', { name: 'Manage Neha Joshi' }).click();
  const removeBefore = mailCount();
  await page.getByRole('button', { name: 'Remove Neha Joshi' }).click();
  await expect(page.locator('.alert-ok')).toHaveText('Removed. They lost access at once, and we emailed them.');
  await expect(page.getByRole('region', { name: 'People' })).not.toContainText('Neha Joshi');
  expect((await mailOf(invitee, 'F09', removeBefore)).text).toContain(`Jatin Shah removed you from the ${BUSINESS} team`);
  expect((await newPage.goto('/business/listings/saral-books'))!.status()).toBe(404);
  await newPage.context().close();
  await w.expectClean();
});
