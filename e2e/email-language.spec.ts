/** Emails in Hindi: a person chooses it on their account page and the next email follows; staff read both on the desk. */
import { expect, test } from '@playwright/test';
import { asNewVisitor, checkPage, joinDesk, mailCount, mailOf, signIn, watch } from './helpers';

test('someone chooses Hindi, and the next email comes in Hindi', async ({ page }, info) => {
  const email = `emaillang.${info.project.name}${Date.now() % 1e7}@members.example`;
  const w = watch(page);
  await asNewVisitor(page, info);
  let before = mailCount();
  await signIn(page, email, { name: 'Sarita Devi' });
  expect((await mailOf(email, 'A01', before)).subject).toContain('is your NaiView code');

  await page.goto('/account');
  const choice = page.getByRole('group', { name: 'Language of your emails' });
  await expect(choice.getByLabel('English')).toBeChecked();
  await choice.getByText('हिन्दी (Hindi)').click();
  await page.locator('form[action="/account/emails"] button[type=submit]').click();
  await expect(page.getByRole('group', { name: 'Language of your emails' }).getByLabel('हिन्दी (Hindi)')).toBeChecked();
  await checkPage(page);

  await page.goto('/account/privacy');
  await page.locator('#f-word').fill('delete');
  before = mailCount();
  await page.getByRole('button', { name: 'Delete my account' }).click();
  await expect(page).toHaveURL(/\/account\/privacy\/confirm\//);
  const mail = await mailOf(email, 'A23', before);
  expect(mail.subject).toMatch(/^\d{6} अपना अकाउंट डिलीट करने का कोड है$/);
  await page.locator('#f-code').fill(mail.subject.slice(0, 6));
  await page.locator('main form button[type=submit]').first().click();
  await expect(page).toHaveURL(/done=delete/);
  expect((await mailOf(email, 'B03', before)).text).toMatch(/\d{1,2} (जनवरी|फ़रवरी|मार्च|अप्रैल|मई|जून|जुलाई|अगस्त|सितंबर|अक्टूबर|नवंबर|दिसंबर) 20\d\d/);
  await checkPage(page);
  w.expectClean();
});

test('staff see which emails have Hindi, and read one in both languages', async ({ page }, info) => {
  const w = watch(page);
  await asNewVisitor(page, info);
  await joinDesk(page, 'Hemant Joglekar', 'hemant@naiview.com', '/emails');
  await checkPage(page);
  await page.getByRole('link', { name: 'Read A01 in Hindi' }).click();
  await expect(page.getByRole('heading', { level: 2, name: /आपका NaiView कोड है/ })).toBeVisible();
  await checkPage(page);
  await page.getByRole('navigation', { name: 'Language' }).getByRole('link', { name: 'English' }).click();
  await expect(page.getByRole('heading', { level: 2, name: /is your NaiView code/ })).toBeVisible();
  await checkPage(page);
  w.expectClean();
});
