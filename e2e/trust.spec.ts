/** Reports on live reviews and the Trust lead's catalog screens, from every side (A05 to A08, B16, B17, C13 to C19, G19). */
import { expect, type Page, test } from '@playwright/test';
import { asNewVisitor, checkPage, DESK, joinDesk, signIn, watch, writeReview } from './helpers';

const PDF = {
  name: 'patang-invoice.pdf',
  mimeType: 'application/pdf',
  buffer: Buffer.from('%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 300 200]>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF'),
};
const TITLE = 'Follow-ups land on WhatsApp now';

async function openCase(desk: Page, ref: string, filter: RegExp) {
  await desk.goto(`${DESK}/reports`);
  await desk.getByRole('link', { name: filter }).click();
  await desk.getByRole('row').filter({ hasText: ref }).getByRole('link', { name: /^Open/ }).click();
  await expect(desk.getByRole('heading', { level: 1 })).toHaveText(`Review ${ref}`);
}

async function sendDecision(desk: Page, mail: string) {
  await desk.getByRole('button', { name: 'Continue' }).click();
  await expect(desk.locator('.mail-text', { hasText: mail })).toHaveCount(1);
  await checkPage(desk);
  await desk.getByRole('button', { name: 'Send and finish' }).click();
}

test('a review reported twice: the business asks, the reviewer answers, a senior keeps it; a reader reports it, a moderator hides then removes it', async ({ page, browser }, info) => {
  test.setTimeout(150_000);
  const context = () => browser.newContext({ viewport: page.viewportSize(), isMobile: info.project.name === 'phone' });
  const [mod, senior, owner, reader] = [await (await context()).newPage(), await (await context()).newPage(), await (await context()).newPage(), await (await context()).newPage()];
  const watched = [page, mod, senior, owner, reader].map(watch);
  for (const p of [page, owner, reader]) await asNewVisitor(p, info);

  // The review goes live.
  await signIn(page, `ravi.${info.project.name}@kirantraders.example`, { name: 'Ravi Kumar' });
  await writeReview(page, 'patang-crm', TITLE);
  await page.getByRole('button', { name: /^Send review/ }).click();
  const ref = (await page.locator('.ref').textContent())!.trim();
  const id = ref.slice(2).toLowerCase();
  await joinDesk(mod, 'Tara Shah', 'tara@naiview.com');
  await mod.goto(`${DESK}/reviews`);
  await mod.getByRole('row').filter({ hasText: ref }).getByRole('button', { name: 'Take' }).click();
  await mod.getByLabel(/^Publish/).check();
  await mod.getByRole('button', { name: 'Continue' }).click();
  await expect(mod).toHaveURL(/\/reviews\?done=publish/);

  // The business asks for it to come down.
  await signIn(owner, 'riya@patangcrm.example', { as: 'business' });
  await owner.goto('/business/listings/patang-crm/reviews?show=all');
  await owner.locator('article.review', { hasText: TITLE }).getByRole('link', { name: /^Report this review by / }).click();
  await owner.getByRole('radio', { name: 'The writer was never our customer' }).check();
  await owner.getByRole('textbox', { name: 'What should the person checking look at?' }).fill('We have no customer with this name in three years of billing records.');
  await owner.getByRole('button', { name: 'Send report' }).click();
  await expect(owner.getByRole('heading', { level: 1 })).toHaveText('Report sent');
  await expect(owner.getByText('The review stays up while a person at NaiView checks it.')).toBeVisible();
  await checkPage(owner);

  // A moderator never sees it; the reviewer answers with a note and an invoice.
  await mod.goto(`${DESK}/reports`);
  await expect(mod.getByRole('row').filter({ hasText: ref })).toHaveCount(0);
  await page.goto(`/account/reviews/${id}/respond`);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Someone asked us to remove your review');
  await expect(page.getByText('Your review is still up.')).toBeVisible();
  await checkPage(page);
  await page.getByRole('textbox', { name: /^Anything we should know/ }).fill('We have paid for Patang CRM since March. The invoice is attached.');
  await page.locator('#f-proof').setInputFiles(PDF);
  await page.getByRole('button', { name: 'Send my answer' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('We’ve got your answer');
  await checkPage(page);

  // A senior reads the answer, opens the file, and keeps the review.
  await joinDesk(senior, 'Vikram Bose', 'vikram@naiview.com');
  await openCase(senior, ref, /^From businesses/);
  await expect(senior.getByText('We have paid for Patang CRM since March.')).toBeVisible();
  const file = (await senior.locator(`a[href="/reports/${id}/proof"]`).getAttribute('href'))!;
  expect(await senior.evaluate(async (at) => (await fetch(at)).status, file)).toBe(200);
  await checkPage(senior);
  await expect(senior.getByLabel('Why (both sides read this)')).toBeHidden();
  await senior.getByLabel(/^Keep it up/).check();
  await senior.getByLabel('Why (both sides read this)').fill('The invoice shows the writer pays for Patang CRM, so the review stays up.');
  await sendDecision(senior, 'The invoice shows the writer pays for Patang CRM');
  await expect(senior).toHaveURL(/\/reports\?done=keep/);
  await expect(senior.getByRole('status')).toContainText(ref);
  expect(await senior.evaluate(async (at) => (await fetch(at)).status, file)).toBe(404);

  // A reader reports the same review for personal details: it comes first, and is hidden at once.
  await reader.goto('/products/patang-crm/reviews?sort=recent');
  await reader.locator('article.review', { hasText: TITLE }).getByRole('link', { name: /^Report this review by / }).click();
  await signIn(reader, `meena.${info.project.name}@vidyacoaching.example`, { name: 'Meena Joshi' });
  await reader.getByRole('radio', { name: 'It shares someone’s personal details' }).check();
  await reader.getByRole('textbox', { name: 'What should the person checking look at?' }).fill('It gives the support lead’s personal mobile number in the second paragraph.');
  await reader.getByRole('button', { name: 'Send report' }).click();
  await expect(reader.getByText('We check reports like this first, and may hide the review while we do.')).toBeVisible();

  await openCase(mod, ref, /^Urgent/);
  await checkPage(mod);
  await mod.getByLabel(/^Hide for now/).check();
  await mod.getByLabel('What it shows (sent to the reviewer)').fill('a phone number');
  await sendDecision(mod, 'a phone number');
  await expect(mod).toHaveURL(/\/reports\?done=hide/);
  await expect(mod.getByRole('row').filter({ hasText: ref })).toContainText('Hidden for now');
  await page.goto('/products/patang-crm/reviews?sort=recent');
  await expect(page.locator('article.review', { hasText: TITLE })).toHaveCount(0);

  // Then removed for good, with a note on the page that says why.
  await openCase(mod, ref, /^All/);
  await mod.getByLabel(/^Remove/).check();
  await mod.locator('#f-removeReason').selectOption('personal_info');
  await mod.getByLabel('Why (both sides read this)').fill('The review gives a person’s mobile number, which our guidelines don’t allow.');
  await sendDecision(mod, 'mobile number');
  await expect(mod).toHaveURL(/\/reports\?done=remove/);
  // The plain address: browsers keep a page for a minute, and this one was opened above.
  await page.goto('/products/patang-crm/reviews');
  await expect(page.locator('.removed-note').first()).toContainText('because it shared someone’s contact details');
  await checkPage(page);

  for (const w of watched) w.expectClean();
});

test('the Trust lead suspends a listing, puts it back, and keeps a category’s needs', async ({ page, browser }, info) => {
  test.setTimeout(120_000);
  const lead = await (await browser.newContext({ viewport: page.viewportSize(), isMobile: info.project.name === 'phone' })).newPage();
  const [w, wl] = [watch(page), watch(lead)];
  await asNewVisitor(page, info);
  await joinDesk(lead, 'Neha Pillai', 'neha@naiview.com');

  await lead.goto(`${DESK}/listings`);
  await checkPage(lead);
  await lead.getByRole('textbox', { name: 'Find a listing' }).fill('chakra');
  await lead.getByRole('button', { name: 'Search' }).click();
  await lead.getByRole('row').filter({ hasText: 'Chakra CRM' }).getByRole('link', { name: /^Open/ }).click();
  await expect(lead.getByRole('heading', { level: 1 })).toHaveText('Chakra CRM');
  await checkPage(lead);
  await expect(lead.getByLabel('Why (sent to the owner)')).toBeHidden();
  await lead.getByLabel(/^Suspended/).check();
  await lead.getByLabel('Why (sent to the owner)').fill('reviews of it were bought for the third time this year');
  await lead.getByRole('button', { name: 'Save' }).click();
  await expect(lead.getByRole('status')).toHaveText('Chakra CRM is suspended. Its owners have an email.');
  await expect(lead.locator('.history')).toContainText('Suspended by Neha Pillai: reviews of it were bought for the third time this year');
  await checkPage(lead);

  await page.goto('/products/chakra-crm/reviews');
  await expect(page.getByText('This listing is under review')).toBeVisible();
  await expect(page.locator('a[href="/products/chakra-crm/write"]')).toHaveCount(0);
  await checkPage(page);

  await lead.getByLabel(/^Live/).check();
  await lead.getByLabel('Note for the team').fill('Checked again: the bought reviews are gone.');
  await lead.getByRole('button', { name: 'Save' }).click();
  await expect(lead.getByRole('status')).toHaveText('Chakra CRM is live again.');
  await page.reload();
  await expect(page.getByText('This listing is under review')).toHaveCount(0);

  // Needs: add one, rename it, move it, delete it. Its address never changes.
  await expect(lead.locator('a[href="/needs"]').first()).toBeAttached();
  await lead.goto(`${DESK}/needs?category=crm`);
  await checkPage(lead);
  await lead.getByRole('textbox', { name: 'Need', exact: true }).fill('Works with Zoho Books');
  await lead.getByRole('textbox', { name: 'After “software for”' }).fill('teams that use Zoho Books');
  await lead.getByRole('button', { name: 'Add need' }).click();
  await expect(lead.getByRole('status')).toHaveText('Need added.');
  const row = lead.getByRole('row').filter({ hasText: '/categories/crm/best-for/works-with-zoho-books' });
  await expect(row).toContainText('Works with Zoho Books');
  await row.getByRole('link', { name: /^Edit/ }).click();
  await lead.getByRole('textbox', { name: 'Need', exact: true }).fill('Zoho Books sync');
  await lead.getByRole('button', { name: 'Save' }).click();
  await expect(lead.getByRole('status')).toHaveText('Saved. The address stays the same.');
  await expect(row).toContainText('Zoho Books sync');
  await row.getByRole('button', { name: 'Move Zoho Books sync up' }).click();
  await expect(lead.getByRole('status')).toHaveText('Moved up.');
  await checkPage(lead);
  await row.getByRole('button', { name: 'Delete Zoho Books sync' }).click();
  await expect(lead.getByRole('status')).toHaveText('Need deleted.');
  await expect(row).toHaveCount(0);

  w.expectClean();
  wl.expectClean();
});
