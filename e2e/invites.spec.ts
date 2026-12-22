/** Review invites, both sides: a business invites one customer and a file of them; the customer opens the link, signs in and reviews. */
import { expect, test } from '@playwright/test';
import { asNewVisitor, checkPage, codeFor, mailCount, mailOf, ORIGIN, signIn, watch, writeReview } from './helpers';

// Desktop and phone runs share one server, so each uses its own business and customers.
const BIZ = {
  desktop: { slug: 'patang-crm', name: 'Patang CRM', company: 'Patang Labs', owner: 'riya@patangcrm.example' },
  phone: { slug: 'saral-books', name: 'Saral Books', company: 'Saral Software', owner: 'jatin@saralbooks.example' },
} as const;

test('invite customers, and one reviews through the link', async ({ page, browser }, info) => {
  const b = BIZ[info.project.name as keyof typeof BIZ];
  const tag = `${info.project.name}${Date.now() % 1e7}`;
  const customer = `asha.${tag}@kirantraders.example`;
  // As the business sees the address: first letter, then up to six stars.
  const masked = 'a******@kirantraders.example';
  const owns = b.company.endsWith('s') ? `${b.company}’` : `${b.company}’s`;
  const w = watch(page);
  await asNewVisitor(page, info);

  await signIn(page, b.owner, { as: 'business' });
  await page.goto(`/business/listings/${b.slug}`);
  await page.getByRole('link', { name: 'Invite customers' }).click();
  await expect(page).toHaveURL(new RegExp(`/business/listings/${b.slug}/invites$`));
  await checkPage(page);

  // One customer.
  const before = mailCount();
  await page.locator('#f-first_name').fill('Asha');
  await page.locator('#f-email').fill(customer);
  await page.locator('#f-consent').check();
  await page.getByRole('button', { name: 'Send invite' }).click();
  await expect(page.locator('.alert-ok')).toHaveText('Invite sent. It shows in the list below.');
  await expect(page.getByText(masked).filter({ visible: true }).first()).toBeVisible();
  await checkPage(page);
  const invite = await mailOf(customer, 'E01', before);
  expect(invite.text).toContain(`${b.company} asked us to invite you to review ${b.name}.`);

  // A file: checked first, sent only after the four confirmations.
  const csv = `First name,Email\nVikram,vikram.${tag}@two.example\nNo At,noat.example\nAsha,${customer}\n`;
  await page.locator('#f-file').setInputFiles({ name: 'orders.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) });
  await page.getByRole('button', { name: 'Check the file' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Check and send');
  await expect(page.getByText('Row 3: the email doesn’t look right (noat.example).')).toBeVisible();
  await checkPage(page);
  await page.getByRole('button', { name: 'Send 1 invite' }).click();
  await expect(page.locator('#error-summary')).toBeVisible();
  for (const id of ['bought', 'everyone', 'permission', 'no_reward']) await page.locator(`#f-${id}`).check();
  const fileBefore = mailCount();
  await page.getByRole('button', { name: 'Send 1 invite' }).click();
  await expect(page.locator('.alert-ok')).toHaveText('Invite sent. It shows in the list below.');
  const vikram = await mailOf(`vikram.${tag}@two.example`, 'E01', fileBefore);

  // The customer, in a browser of their own.
  const ctx = await browser.newContext({ viewport: info.project.use.viewport ?? null, baseURL: ORIGIN });
  const them = await ctx.newPage();
  const tw = watch(them);
  await asNewVisitor(them, info);
  const link = new URL(/https?:\/\/\S+\/r\/[A-Za-z0-9_-]{20}/.exec(invite.text)![0]);
  await them.goto(link.pathname);
  await expect(them.getByRole('heading', { level: 1 })).toHaveText(`${b.company} asked for your review of ${b.name}`);
  await checkPage(them);
  const codeBefore = mailCount();
  await them.getByRole('button', { name: 'Start my review' }).click();
  await expect(them).toHaveURL(/\/signin\/code/);
  await them.locator('input[name=code]').fill(await codeFor(customer, codeBefore));
  await them.locator('form[action="/signin/code"] button[type=submit]').click();
  await them.waitForLoadState('domcontentloaded');
  if (new URL(them.url()).pathname === '/account/details') {
    await them.locator('#f-name').fill('Asha Rao');
    await them.locator('label:has(input[name=display][value=first_initial])').click();
    await them.locator('#f-terms').check();
    await them.locator('#f-adult').check();
    await them.locator('form[action="/account/details"] button[type=submit]').click();
  }
  await expect(them).toHaveURL(new RegExp(`/products/${b.slug}/write\\?invite=[0-9a-f-]{36}$`));
  const query = new URL(them.url()).search;
  await expect(them.locator('.alert-info').first()).toContainText(`You’re reviewing ${b.name} through ${owns} invite.`);
  await writeReview(them, b.slug, 'Invoices go out the same day now', query);
  await them.getByRole('button', { name: /^Send review/ }).click();
  await expect(them).toHaveURL(/\/reviews\/sent\//);

  // The business sees the invite used, never the stars.
  await expect(async () => {
    await page.reload();
    await expect(page.locator('tr, li').filter({ hasText: masked, visible: true }).first()).toContainText('Used');
  }).toPass({ timeout: 10_000 });

  // The other customer stops invites from the link in their email.
  const stop = new URL(/Stop review invites: (\S+)/.exec(vikram.text)![1]!);
  await them.goto(stop.pathname);
  await checkPage(them);
  await them.getByRole('button', { name: 'Stop review invites' }).click();
  await expect(them.getByRole('heading', { level: 1 })).toHaveText('Review invites stopped');
  // E06 confirms it; its button opens the on/off page, which needs that person signed in.
  const e06 = await mailOf(`vikram.${tag}@two.example`, 'E06', fileBefore);
  const back = new URL(/Turn invites back on: (\S+)/.exec(e06.text)![1]!);
  expect(back.pathname).toBe('/account/invites');
  const outCtx = await browser.newContext({ viewport: info.project.use.viewport ?? null, baseURL: ORIGIN });
  const out = await outCtx.newPage();
  await out.goto(back.pathname);
  await expect(out).toHaveURL(/\/signin/);
  await outCtx.close();

  w.expectClean();
  tw.expectClean();
  await ctx.close();
});

test('review invites go off and on again from the account', async ({ page }, info) => {
  const w = watch(page);
  await asNewVisitor(page, info);
  await signIn(page, `kavya.${info.project.name}${Date.now() % 1e7}@three.example`, { name: 'Kavya Rao' });
  await page.goto('/account');
  await page.getByRole('link', { name: 'Review invites from businesses' }).click();
  const heading = page.getByRole('heading', { level: 1 });
  await expect(heading).toHaveText('Review invites are on');
  await checkPage(page);
  await page.getByRole('button', { name: 'Stop review invites' }).click();
  await expect(heading).toHaveText('Review invites are off');
  await checkPage(page);
  await page.getByRole('button', { name: 'Turn invites back on' }).click();
  await expect(heading).toHaveText('Review invites are on');
  w.expectClean();
});
