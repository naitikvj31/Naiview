/** Support access (Y05): support asks from a case, an owner lets them look, support sees the business view only, and the owner ends it. */
import { expect, test } from '@playwright/test';
import { asNewVisitor, checkPage, joinDesk, mailCount, mailOf, signIn, watch } from './helpers';

// Each size runs against its own server, but a business that no other spec signs in as keeps sign-in codes free.
const BIZ = {
  desktop: { company: 'Meghdoot Cloud', product: 'Meghdoot CRM', owner: 'arvind@meghdoot.example' },
  phone: { company: 'Saral Software', product: 'Saral Books', owner: 'jatin@saralbooks.example' },
} as const;

test('support asks, the owner lets them look, then ends it', async ({ page, browser }, info) => {
  const b = BIZ[info.project.name as keyof typeof BIZ];
  const w = watch(page);
  await asNewVisitor(page, info);
  await signIn(page, b.owner, { as: 'business' });
  await page.goto('/support/new');
  await page.getByLabel('Widgets and website links').check();
  await page.getByLabel('Which product?').selectOption({ label: b.product });
  await page.getByLabel('Subject').fill('Widget not on our pricing page');
  await page.getByLabel('What happened?').fill('The widget code is on our pricing page but nothing shows there since this morning.');
  await page.getByRole('button', { name: 'Send to support' }).click();
  const sent = page.getByRole('status').filter({ hasText: /Sent\. Your case is C-\d{6}\./ });
  const ref = /C-\d{6}/.exec((await sent.textContent())!)![0];
  w.expectClean();

  const desk = await (await browser.newContext({ viewport: page.viewportSize(), isMobile: info.project.name === 'phone' })).newPage();
  const d = watch(desk);
  await joinDesk(desk, 'Kavita Iyer', 'kavita@naiview.com', `/support/cases/${ref}`);
  const account = desk.getByRole('region', { name: 'Their account' });
  await account.getByLabel('Widgets and badges').check();
  let before = mailCount();
  await account.getByRole('button', { name: 'Ask the owners' }).click();
  await expect(desk.getByRole('status')).toContainText('Asked.');
  await mailOf(b.owner, 'J03', before);

  await page.goto('/business/team');
  if (!new URL(page.url()).pathname.startsWith('/business/team/')) await page.getByRole('link', { name: b.company }).click();
  await page.getByRole('link', { name: 'Support access' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Support access');
  await expect(page.getByText('Kavita from NaiView support asked to look')).toBeVisible();
  await checkPage(page);
  await page.getByLabel('1 hour').check();
  before = mailCount();
  await page.getByRole('button', { name: 'Give access' }).click();
  await expect(page.getByRole('status')).toContainText('Access is on.');
  await mailOf(b.owner, 'F15', before);

  await desk.reload();
  await desk.getByRole('link', { name: `View ${b.company}` }).click();
  await expect(desk.getByText(`Viewing ${b.company} with permission`)).toBeVisible();
  await expect(desk.getByLabel('Widget code').first()).toHaveValue(/data-naiview-product=/);
  await checkPage(desk);

  await page.reload();
  await expect(page.getByRole('region', { name: 'What support did' })).toContainText('Kavita from support opened Products');
  before = mailCount();
  await page.getByRole('button', { name: 'End access now' }).click();
  await expect(page.getByRole('status')).toHaveText('Access ended. Support can’t see your account now.');
  await mailOf(b.owner, 'F16', before);
  await checkPage(page);
  // As the design has it, support access leads on to the company's other security settings.
  await page.getByRole('link', { name: 'Company security' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Company security');
  await checkPage(page);
  w.expectClean();

  const ended = await desk.reload();
  expect(ended!.status()).toBe(403);
  await expect(desk.getByRole('heading', { level: 1 })).toHaveText('Access ended');
  d.expectClean();
});
