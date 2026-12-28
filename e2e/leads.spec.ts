/** B04, H01, H03: a buyer asks a business for a pricing call, the owner answers it, the buyer withdraws it. */
import { expect, test } from '@playwright/test';
import { asNewVisitor, checkPage, mailCount, mailOf, signIn, watch } from './helpers';

const BIZ = {
  desktop: { slug: 'patang-crm', company: 'Patang Labs', owner: 'riya@patangcrm.example' },
  phone: { slug: 'meghdoot-crm', company: 'Meghdoot Cloud', owner: 'arvind@meghdoot.example' },
} as const;

test('ask for a pricing call, the owner marks it contacted, then withdraw it', async ({ page, browser }, info) => {
  test.setTimeout(90_000);
  const biz = BIZ[info.project.name as keyof typeof BIZ];
  const w = watch(page);
  const email = `ishaan.${info.project.name}${Date.now() % 1e7}@lotusprints.example`;
  await asNewVisitor(page, info);
  await signIn(page, email, { name: 'Ishaan Gupta' });

  await page.goto(`/products/${biz.slug}/reviews`);
  await page.getByRole('link', { name: 'Ask for a demo' }).first().click();
  await expect(page).toHaveURL(new RegExp(`/products/${biz.slug}/demo$`));
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(`Ask ${biz.company} for a demo`);
  await expect(page.getByText(email)).toBeVisible();
  await checkPage(page);

  await page.getByRole('button', { name: 'Send request' }).click();
  await expect(page.locator('#error-summary')).toContainText('Tick the box to share your details with them');
  await checkPage(page);
  await page.locator('#f-kind label:has(input[value="pricing"])').click();
  await page.getByRole('textbox', { name: 'Company' }).fill('Lotus Prints');
  await page.getByLabel('Phone').fill('+91 98200 12345');
  await page.getByLabel('What do you want to see?').fill('Prices for 8 people, paid yearly.');
  await page.getByLabel(`Share my details with ${biz.company} for this request`).check();
  const before = mailCount();
  await page.getByRole('button', { name: 'Send request' }).click();
  await expect(page).toHaveURL(/\/account\/requests\?sent=[0-9a-z]{6}$/);
  await expect(page.getByRole('status')).toContainText(`Request sent. ${biz.company} has it`);
  await expect(page.getByRole('row').filter({ hasText: 'Pricing call' })).toContainText('Sent');
  await checkPage(page);

  expect((await mailOf(email, 'H03', before)).subject).toContain(`${biz.company} has your request`);
  const h01 = await mailOf(biz.owner, 'H01', before);
  expect(h01.subject).toContain('pricing call');
  expect(h01.text).not.toContain(email);
  const path = new URL(/https?:\/\/\S+\/leads\/[0-9a-z]{6}/.exec(h01.text)![0]).pathname;

  // The owner opens it from the email, sees the details, and marks it contacted.
  const owner = await (await browser.newContext({ ...info.project.use, baseURL: info.project.use.baseURL })).newPage();
  const wo = watch(owner);
  await asNewVisitor(owner, info);
  await signIn(owner, biz.owner, { as: 'business' });
  await owner.goto(path);
  await expect(owner.getByRole('heading', { level: 1 })).toHaveText('Ishaan Gupta');
  await expect(owner.getByRole('link', { name: email })).toHaveAttribute('href', `mailto:${email}`);
  await expect(owner.getByText('Prices for 8 people, paid yearly.')).toBeVisible();
  await checkPage(owner);
  await owner.getByLabel('Status').selectOption('contacted');
  await owner.getByRole('button', { name: 'Save status' }).click();
  await expect(owner.getByRole('status')).toHaveText('Status saved.');
  await owner.getByRole('navigation', { name: 'Breadcrumb' }).getByRole('link', { name: 'Requests' }).click();
  await expect(owner.getByRole('row').filter({ hasText: 'Ishaan Gupta' })).toContainText('Contacted');
  await checkPage(owner);

  // The buyer sees only that they replied, then withdraws: the owner loses the details.
  await page.reload();
  const row = page.getByRole('row').filter({ hasText: 'Pricing call' });
  await expect(row).toContainText('Replied');
  await row.getByRole('button', { name: /^Withdraw/ }).click();
  await expect(page.getByRole('status')).toHaveText('Request withdrawn. The business no longer has your details.');
  await expect(page.getByRole('row').filter({ hasText: 'Pricing call' })).toContainText('Details deleted');
  await owner.goto(path);
  await expect(owner.getByText('their details are deleted')).toBeVisible();
  await expect(owner.getByText(email)).toHaveCount(0);
  w.expectClean();
  wo.expectClean();
});
