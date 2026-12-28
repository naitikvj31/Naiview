/** V01, V02: a rule gives a buyer's request to an editor, who sees it in My day, plans a follow-up and keeps a note. */
import { expect, test } from '@playwright/test';
import { asNewVisitor, checkPage, mailCount, mailOf, pick, signIn, watch } from './helpers';

const OWNER = 'jatin@saralbooks.example';
const BUSINESS = 'Saral Software';

test('an owner adds a rule, tries it, and the teammate it picks works the request', async ({ page, browser }, info) => {
  test.setTimeout(120_000);
  const tag = `${info.project.name}${Date.now() % 1e7}`;
  const fresh = async () => {
    const p = await (await browser.newContext({ ...info.project.use, baseURL: info.project.use.baseURL })).newPage();
    await asNewVisitor(p, info);
    return p;
  };
  const w = watch(page);

  // An editor joins the team.
  await asNewVisitor(page, info);
  await signIn(page, OWNER, { as: 'business' });
  await page.goto('/business');
  await page.getByRole('link', { name: 'Team', exact: true }).click();
  const editor = `lalit.${tag}@saralbooks.example`;
  let before = mailCount();
  await page.locator('#f-first_name').fill('Lalit');
  await page.locator('#f-email').fill(editor);
  await pick(page, 'role', 'editor');
  await page.getByRole('button', { name: 'Send invite' }).click();
  const join = /\/business\/join\/[A-Za-z0-9_-]{20}/.exec((await mailOf(editor, 'F06', before)).text)![0];
  const rep = await fresh();
  const wr = watch(rep);
  await rep.goto(join);
  await rep.getByRole('link', { name: 'Sign in to accept' }).click();
  await signIn(rep, editor, { as: 'business', name: 'Lalit Bose', company: BUSINESS });
  await rep.getByRole('button', { name: `Join ${BUSINESS}` }).click();
  await expect(rep).toHaveURL(/\/business\?joined=1$/);

  // The owner adds a rule and tries it.
  await page.goto('/business/listings/saral-books/leads');
  await page.getByRole('link', { name: 'Who gets requests' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Who gets requests');
  await checkPage(page);
  await page.getByRole('button', { name: 'Add rule' }).click();
  await expect(page.locator('#error-summary')).toContainText('Choose at least one person from your team.');
  await checkPage(page);
  await page.locator('#f-size').selectOption('11-50');
  await page.getByLabel('Lalit Bose').check();
  await page.getByRole('button', { name: 'Add rule' }).click();
  await expect(page.getByRole('status')).toHaveText('Rule added at the bottom.');
  await expect(page.getByRole('list', { name: 'Rules' })).toContainText('Goes to Lalit Bose');
  await page.getByLabel('Buyer’s company size').selectOption('11-50');
  await page.getByRole('button', { name: 'See who gets it' }).click();
  await expect(page.getByRole('status')).toHaveText('Rule 1 gives it to Lalit Bose.');
  await checkPage(page);

  // A buyer with a company that size asks.
  const buyer = await fresh();
  await signIn(buyer, `gauri.${tag}@neemcrafts.example`, { name: 'Gauri Menon' });
  await buyer.goto('/products/saral-books/demo');
  await buyer.getByRole('textbox', { name: 'Company' }).fill('Neem Crafts');
  await buyer.getByLabel('Company size').selectOption('11-50');
  await buyer.getByLabel('Language for the call').selectOption('Hindi');
  await checkPage(buyer);
  await buyer.getByLabel(`Share my details with ${BUSINESS} for this request`).check();
  before = mailCount();
  await buyer.getByRole('button', { name: 'Send request' }).click();
  await expect(buyer).toHaveURL(/\/account\/requests\?sent=/);

  // It is the editor's: from the email to the page, a follow-up today and a note.
  const h18 = await mailOf(editor, 'H18', before);
  await rep.goto(new URL(/https?:\/\/\S+\/leads\/[0-9a-z]{6}/.exec(h18.text)![0]).pathname);
  await expect(rep.getByRole('heading', { level: 1 })).toHaveText('Gauri Menon');
  await expect(rep.getByText('11-50 people')).toBeVisible();
  await expect(rep.getByText('is deleted with their details')).toBeVisible();
  const today = await rep.evaluate(() => new Intl.DateTimeFormat('en-CA').format(new Date()));
  await rep.getByLabel('Follow up on').fill(today);
  await rep.getByLabel('Private note').fill('Prefers a call in the morning.');
  await rep.getByRole('button', { name: 'Save follow-up and note' }).click();
  await expect(rep.getByRole('status')).toHaveText('Saved.');
  await expect(rep.getByLabel('Private note')).toHaveValue('Prefers a call in the morning.');
  await checkPage(rep);
  await rep.goto('/business');
  await rep.getByRole('link', { name: 'My day' }).click();
  await expect(rep.getByRole('region', { name: 'Due (1)' }).getByRole('row').filter({ hasText: 'Gauri Menon' })).toContainText('Today');
  await expect(rep.getByText('Nobody has these')).toHaveCount(0);
  await checkPage(rep);

  // The owner takes it back.
  await page.goto('/business/listings/saral-books/leads');
  await expect(page.getByRole('row').filter({ hasText: 'Gauri Menon' })).toContainText('Lalit Bose');
  await checkPage(page);
  await page.getByRole('link', { name: 'Gauri Menon' }).click();
  await page.getByLabel('Who has it').selectOption('');
  await page.getByRole('button', { name: 'Save who has it' }).click();
  await expect(page.getByRole('status')).toHaveText('Saved who has it.');
  await checkPage(page);
  await page.goto('/business/my-day');
  await expect(page.getByRole('region', { name: /Nobody has these/ })).toContainText('Gauri Menon');
  await checkPage(page);
  w.expectClean();
  wr.expectClean();
});
