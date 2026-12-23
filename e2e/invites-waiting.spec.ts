/** Invites waiting (R01): a business invites a customer, who finds it on My reviews, starts it, then says they aren't a customer. */
import { expect, test } from '@playwright/test';
import { asNewVisitor, checkPage, signIn, watch } from './helpers';

const BIZ = {
  desktop: { slug: 'patang-crm', name: 'Patang CRM', company: 'Patang Labs', owner: 'riya@patangcrm.example' },
  phone: { slug: 'saral-books', name: 'Saral Books', company: 'Saral Software', owner: 'jatin@saralbooks.example' },
} as const;

test('an invite waits on My reviews, with Start and Not a customer', async ({ page, browser }, info) => {
  const b = BIZ[info.project.name as keyof typeof BIZ];
  const customer = `rohan.${info.project.name}${Date.now() % 1e7}@kirantraders.example`;
  await asNewVisitor(page, info);
  await signIn(page, b.owner, { as: 'business' });
  await page.goto(`/business/listings/${b.slug}/invites`);
  await page.locator('#f-first_name').fill('Rohan');
  await page.locator('#f-email').fill(customer);
  await page.locator('#f-consent').check();
  await page.getByRole('button', { name: 'Send invite' }).click();
  await expect(page.locator('.alert-ok')).toHaveText('Invite sent. It shows in the list below.');

  const ctx = await browser.newContext({ viewport: page.viewportSize(), isMobile: info.project.name === 'phone' });
  const me = await ctx.newPage();
  const w = watch(me);
  await asNewVisitor(me, info);
  await signIn(me, customer, { name: 'Rohan Gupta' });
  await me.goto('/account/reviews');
  const waiting = me.getByRole('region', { name: 'Invites waiting for you' });
  await expect(waiting).toContainText(`${b.name}, from ${b.company}`);
  await expect(waiting).toContainText('Invited today · ends in 30 days');
  await checkPage(me);

  await waiting.getByRole('link', { name: `Start your ${b.name} review` }).click();
  await expect(me).toHaveURL(new RegExp(`/products/${b.slug}/write\\?invite=`));
  await me.goto('/account/reviews');
  await me.getByRole('button', { name: `Not a customer of ${b.company}` }).click();
  await expect(me.getByRole('status')).toHaveText('Thanks. Nobody can use that invite now, and the business sees it as cancelled.');
  await expect(me.getByRole('region', { name: 'Invites waiting for you' })).toHaveCount(0);
  await checkPage(me);
  w.expectClean();
});
