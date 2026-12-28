/** Legal notices (L02 to L04): a reviewer answers a business's claim, then sends a counter-notice after a copyright notice takes part of their review down. Both cases end, so the legal desk has nothing open after. */
import { expect, type Page, test } from '@playwright/test';
import { asNewVisitor, checkPage, DESK, joinDesk, mailCount, mailOf, signIn, watch } from './helpers';

const REVIEWER = 'payal@pixelmantra.example';
const CLAIMANT = 'legal@brightdesk.example';
const CLAIM = 'The review says our support never replied. Our records show three replies within a day.';
const ANSWER = 'I wrote to support four times in March and got no reply. The emails are attached.';
const COUNTER = 'I wrote these words myself, from a year of using the product with my team.';
const NOTE = 'Checked the notice and the review side by side before deciding.';
const ref = (id: string) => `R-${id.toUpperCase()}`;
const linkIn = (text: string, end: string) => {
  const u = new URL(new RegExp(`https?://\\S+/account/reviews/[0-9a-z]{8}/${end}\\?case=LR-\\d+`).exec(text)![0]);
  return u.pathname + u.search;
};

/** The review as visitors see it on its product page, whichever page it is on. */
async function publicCard(page: Page, product: string, id: string): Promise<string> {
  for (let n = 1; n <= 20; n++) {
    const html = await (await page.request.get(n === 1 ? product : `${product}?page=${n}`)).text();
    const at = html.indexOf(`id="r-${id}"`);
    if (at >= 0) return html.slice(at, html.indexOf('</article>', at));
  }
  throw new Error(`review ${id} is not on ${product}`);
}

test('a reviewer answers a business’s claim, and sends a counter-notice to a copyright notice', async ({ page, browser }, info) => {
  test.setTimeout(150_000);
  const phone = info.project.name === 'phone';
  const w = watch(page);
  await asNewVisitor(page, info);
  await signIn(page, REVIEWER, { name: 'Payal Sethi' });
  await page.goto('/account/reviews');
  const live = (
    await page.locator('table.tbl tbody tr').evaluateAll((rows) =>
      rows.map((tr) => ({
        id: tr.querySelector('a[href^="/reviews/sent/"]')?.getAttribute('href')?.split('/').pop() ?? '',
        product: tr.querySelector('a[href^="/products/"]')?.getAttribute('href') ?? '',
        live: tr.querySelector('.chip')?.textContent?.trim() === 'Live',
      })),
    )
  ).filter((r) => r.live && r.id && r.product);
  expect(live.length).toBeGreaterThanOrEqual(2);
  const [claimed, copied] = live as [(typeof live)[0], (typeof live)[0]];
  const original = await publicCard(page, copied.product, copied.id);

  // A business says the review is false: the legal desk asks its writer first (L02).
  const desk = await (await browser.newContext({ viewport: page.viewportSize(), isMobile: phone })).newPage();
  const d = watch(desk);
  await joinDesk(desk, 'Tejas Kale', 'tejas@naiview.com', '/legal-requests/new');
  await desk.getByLabel(/^Business says a review is false/).check();
  await desk.getByLabel('Who sent it').fill('The owner of a help desk company, by email');
  await desk.getByLabel('What it’s about').fill('1 review of their product');
  await desk.getByLabel('What they ask for').fill('Remove as false');
  await desk.getByLabel(/^Reviews it names/).fill(ref(claimed.id));
  await desk.getByRole('button', { name: 'Log request' }).click();
  await expect(desk.getByRole('heading', { level: 1 })).toHaveText(/^LR-\d{3}: Business says a review is false/);
  const claimCase = new URL(desk.url()).pathname;
  await desk.getByLabel('The business’s claim, summed up for the reviewer').fill(CLAIM);
  let before = mailCount();
  await desk.getByRole('button', { name: 'Ask the reviewer' }).click();
  await expect(desk.getByRole('status')).toContainText('Each reviewer has 7 days to answer');
  await expect(desk.getByText(/^No answer yet\. Due /)).toBeVisible();
  await checkPage(desk);
  const claimPath = linkIn((await mailOf(REVIEWER, 'L02', before)).text, 'claim');
  expect(claimPath).toMatch(new RegExp(`^/account/reviews/${claimed.id}/claim\\?case=LR-\\d+$`));

  // The writer answers, with one file only the legal desk opens.
  await page.goto(claimPath);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('A company says your review is false');
  await expect(page.getByText(CLAIM)).toBeVisible();
  await checkPage(page);
  await page.getByRole('button', { name: 'Send my answer' }).click();
  await expect(page.getByText('Write your side.').first()).toBeVisible();
  await checkPage(page);
  await page.getByLabel('Your side').fill(ANSWER);
  await page.getByLabel(/^A file that backs it up/).setInputFiles({ name: 'emails.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4\n% emails from March\n') });
  await page.getByRole('button', { name: 'Send my answer' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('We’ve got your answer');
  await checkPage(page);

  await desk.reload();
  await expect(desk.getByText(ANSWER)).toBeVisible();
  await expect(desk.getByRole('link', { name: `Download the file for ${ref(claimed.id)}` })).toBeVisible();
  await checkPage(desk);
  d.expectClean();

  // A copyright notice: one person decides, a second approves, and only the part it names comes down (L03).
  await desk.goto(`${DESK}/legal-requests/new`);
  await desk.getByLabel(/^Copyright notice:/).check();
  await desk.getByLabel('Who sent it').fill('Brightdesk Labs, by email');
  await desk.getByLabel('What it’s about').fill('1 review of a CRM');
  await desk.getByLabel('What they ask for').fill('Take down the copied text');
  await desk.getByLabel(/^Reviews it names/).fill(ref(copied.id));
  await desk.getByLabel('Does well').check();
  await desk.getByLabel('Claimant’s name').fill('Brightdesk Labs');
  await desk.getByLabel('Claimant’s email').fill(CLAIMANT);
  await desk.getByLabel('What they say, in their words').fill('This paragraph is copied word for word from our 2026 product brochure, page 4.');
  await desk.getByRole('button', { name: 'Log request' }).click();
  await expect(desk.getByRole('heading', { level: 1 })).toHaveText(/^LR-\d{3}: Copyright notice$/);
  await expect(desk.getByText('36 h left')).toBeVisible();
  await checkPage(desk);
  await desk.getByLabel('We confirmed it came through an official channel').check();
  await desk.getByLabel('Remove the part it names').check();
  await desk.getByLabel('Note on why').fill(NOTE);
  await desk.getByRole('button', { name: 'Save decision' }).click();
  await expect(desk.getByRole('status')).toContainText('Nothing changes until they do.');
  const path = new URL(desk.url()).pathname;
  d.expectClean();

  const second = await (await browser.newContext({ viewport: page.viewportSize(), isMobile: phone })).newPage();
  const s = watch(second);
  await joinDesk(second, 'Uma Rao', 'uma@naiview.com', path);
  await expect(second.getByText(/^Approving now replaces the “Does well” part of the review/)).toBeVisible();
  before = mailCount();
  await second.getByRole('button', { name: 'Approve: remove the part it names' }).click();
  await expect(second.getByRole('status')).toContainText('now reads “Removed after a copyright notice.”');
  await checkPage(second);
  s.expectClean();
  const counterPath = linkIn((await mailOf(REVIEWER, 'L03', before)).text, 'counter-notice');
  expect(counterPath).toMatch(new RegExp(`^/account/reviews/${copied.id}/counter-notice\\?case=LR-\\d+$`));
  const down = await publicCard(page, copied.product, copied.id);
  expect(down).toContain('<dd>Removed after a copyright notice.</dd>');
  expect(original).not.toContain('Removed after a copyright notice.');

  // The writer can still change their stars, not the part that is down.
  await page.goto(`/account/reviews/${copied.id}/edit`);
  await expect(page.getByLabel('Where does it let you down?')).toBeVisible();
  await expect(page.getByLabel('What does it do well for you?')).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'See the notice' })).toHaveAttribute('href', `/account/reviews/${copied.id}/counter-notice`);
  await checkPage(page);

  // The writer says the words are theirs; the claimant hears they have 14 days (L04).
  await page.goto(counterPath);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Send a counter-notice');
  await expect(page.getByText(/^Brightdesk Labs says the “Does well” part of your review copies their material/)).toBeVisible();
  await checkPage(page);
  await page.getByLabel('Why it’s yours, or why you may use it').fill(COUNTER);
  await page.getByRole('button', { name: 'Send counter-notice' }).click();
  await expect(page.getByText('Confirm that the material is yours, or that you may use it.').first()).toBeVisible();
  await checkPage(page);
  await page.getByLabel(/^I confirm the material is mine/).check();
  before = mailCount();
  await page.getByRole('button', { name: 'Send counter-notice' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('We’ve sent your counter-notice');
  await checkPage(page);
  const l04 = await mailOf(CLAIMANT, 'L04', before);
  expect(l04.subject).toMatch(/^The reviewer answered your copyright notice LR-\d{3}$/);
  expect(l04.text).not.toContain(COUNTER);
  w.expectClean();

  // The desk sees the counter-notice; the part can go back only after the claimant's 14 days.
  await desk.goto(`${DESK}${path}`);
  await expect(desk.getByText(COUNTER)).toBeVisible();
  await expect(desk.getByText(/^Court case: 1[45] days left$/).first()).toBeVisible();
  await expect(desk.getByRole('button', { name: 'Record a court case' })).toBeVisible();
  await expect(desk.getByRole('button', { name: 'Put it back' })).toHaveCount(0);
  await checkPage(desk);

  // The claimant shows a court case, so the part stays down. Both cases end, and the legal desk has nothing open.
  await desk.getByLabel('Court and case number').fill('Delhi High Court, CS(COMM) 41/2027');
  await desk.getByRole('button', { name: 'Record a court case' }).click();
  await expect(desk.getByRole('status')).toHaveText('Recorded. The part stays down while the court has the case.');
  await checkPage(desk);
  await page.goto(counterPath);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('A court has this case now');
  await checkPage(page);
  await desk.goto(`${DESK}${claimCase}`);
  await desk.getByLabel('We confirmed it came through an official channel').check();
  await desk.getByLabel('Keep and reply').check();
  await desk.getByLabel('Note on why').fill('The reviewer sent emails that back up the review. No court order.');
  await desk.getByRole('button', { name: 'Save decision' }).click();
  await expect(desk.getByRole('status')).toHaveText('Saved. It’s answered.');
  await expect(desk.getByText('Files were deleted when the request was answered.')).toBeVisible();
  await desk.goto(`${DESK}/legal-requests`);
  await expect(desk.getByText('No open requests.')).toBeVisible();
  await page.goto(claimPath);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('We’ve got your answer');
  w.expectClean();
  d.expectClean();
});
