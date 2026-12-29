/** Agencies (C05): an agency sets up, asks a business, an owner allows one task, the agency replies to a review, and the owner sees it in the log and ends access. Then the owner's Getting found page. */
import { expect, type Page, test } from '@playwright/test';
import { fromBase32, hotp, stepAt } from '../src/modules/identity/two-step-domain';
import { asNewVisitor, checkPage, mailCount, mailOf, pick, signIn, watch } from './helpers';

// Each size has its own server. No other spec claims these listings or uses these agencies.
const SIDE = {
  desktop: { slug: 'meghdoot-hr', product: 'Meghdoot HR', company: 'Meghdoot Cloud', owner: 'sunita@meghdoothr.example', ownerName: 'Sunita Bose', agency: 'Neelgagan Media', domain: 'neelgagan.example', person: 'Dev Malhotra' },
  phone: { slug: 'bharat-logistics', product: 'Bharat Logistics', company: 'Bharat Logistics', owner: 'ira@bharatlogistics.example', ownerName: 'Ira Banerjee', agency: 'Tarang Digital', domain: 'tarangdigital.example', person: 'Kunal Sethi' },
} as const;

async function turnOnTwoStep(page: Page) {
  await expect(page).toHaveURL(/\/account\/two-step\?need=business$/);
  await pick(page, 'method', 'app');
  await page.getByRole('button', { name: 'Continue' }).click();
  const secret = fromBase32((await page.locator('main code').first().innerText()).replace(/\s/g, ''));
  await page.locator('#f-code').fill(await hotp(secret, stepAt(Date.now())));
  await page.getByRole('button', { name: 'Check the code' }).click();
  await page.locator('#f-saved').check();
  await page.getByRole('button', { name: 'Turn on two-step sign-in' }).click();
  await expect(page.getByRole('status')).toContainText('Two-step sign-in is on.');
}

test('an agency asks, the owner allows replies only, then ends it', async ({ page, browser }, info) => {
  test.setTimeout(150_000);
  const s = SIDE[info.project.name as keyof typeof SIDE];
  const email = `${s.person.split(' ')[0]!.toLowerCase()}@${s.domain}`;
  const w = watch(page);
  await asNewVisitor(page, info);
  await signIn(page, s.owner, { as: 'business', name: s.ownerName, company: s.company });
  await page.goto(`/business/claim/${s.slug}`);
  await page.getByRole('button', { name: `Claim ${s.product}` }).click();
  await expect(page).toHaveURL(new RegExp(`/business/listings/${s.slug}$`));

  const agency = await (await browser.newContext({ viewport: page.viewportSize(), isMobile: info.project.name === 'phone' })).newPage();
  const a = watch(agency);
  await asNewVisitor(agency, info);
  await signIn(agency, email, { as: 'business', name: s.person, company: s.agency });
  await agency.goto('/business/agency');
  await expect(agency.getByRole('heading', { level: 1 })).toHaveText('Work for businesses on NaiView');
  await checkPage(agency);
  const setUp = async () => {
    await agency.getByLabel('Agency name').fill(s.agency);
    await agency.getByLabel('Website').fill(s.domain);
    await agency.getByRole('button', { name: 'Set up agency' }).click();
  };
  await setUp();
  // Everyone at an agency has two-step sign-in on before they can do anything.
  await turnOnTwoStep(agency);
  await agency.goto('/business/agency');
  await setUp();
  await expect(agency.getByRole('status')).toHaveText('Your agency is set up. Ask a business for access to start.');
  await expect(agency.getByRole('heading', { level: 1 })).toHaveText(s.agency);
  await checkPage(agency);

  await agency.getByRole('link', { name: 'Ask a business for access' }).click();
  await agency.getByRole('searchbox', { name: 'Find the business' }).fill(s.product);
  await agency.getByRole('button', { name: 'Search' }).click();
  await agency.getByRole('link', { name: `Ask ${s.company} about ${s.product}` }).click();
  await expect(agency.getByRole('heading', { level: 1 })).toHaveText(`Ask ${s.company} for access`);
  await agency.getByRole('button', { name: 'Send request' }).click();
  await expect(agency.locator('#error-summary')).toBeVisible();
  await checkPage(agency);
  await agency.getByLabel('Reply to reviews').check();
  await agency.getByLabel('Reports').check();
  await agency.getByLabel('Why they should say yes').fill('We run your customer emails and want to answer every review within a day.');
  let before = mailCount();
  await agency.getByRole('button', { name: 'Send request' }).click();
  await expect(agency.getByRole('status')).toHaveText('Request sent. The owners have an email about it.');
  await mailOf(s.owner, 'F23', before);
  await checkPage(agency);

  // The owner allows replies and leaves reports off. Saying yes needs two-step sign-in too.
  await page.goto('/business');
  await page.getByRole('link', { name: `Answer ${s.agency}` }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Agencies');
  await checkPage(page);
  const ask = page.getByRole('region', { name: `Request from ${s.agency}` });
  await ask.getByLabel('Reply to reviews').check();
  await ask.getByRole('button', { name: `Allow ${s.agency}` }).click();
  await turnOnTwoStep(page);
  await page.goto('/business/agencies');
  const again = page.getByRole('region', { name: `Request from ${s.agency}` });
  await again.getByLabel('Reply to reviews').check();
  before = mailCount();
  await again.getByRole('button', { name: `Allow ${s.agency}` }).click();
  await expect(page.getByRole('status')).toHaveText('Access is on. Every owner has an email about it.');
  await mailOf(email, 'F25', before);
  await expect(page.getByRole('region', { name: s.agency, exact: true })).toContainText('Reply to reviews.');
  await checkPage(page);

  // The agency sees only the task it was given, and its reply goes out under the business's name.
  await agency.goto('/business/agency');
  await agency.getByRole('link', { name: s.company }).click();
  await expect(agency.getByRole('link', { name: `Insights for ${s.product}` })).toHaveCount(0);
  await agency.getByRole('link', { name: `Reviews for ${s.product}` }).click();
  await checkPage(agency);
  const card = agency.locator('article.review').first();
  await card.getByRole('textbox', { name: 'Your public reply' }).fill('Thank you for the kind words. We passed them to the whole team.');
  await card.getByRole('button', { name: 'Post reply' }).click();
  await expect(agency.getByRole('status')).toContainText('Reply posted');
  const refused = await agency.goto(`/business/listings/${s.slug}/leads`);
  expect(refused!.status()).toBe(404);

  await page.reload();
  const log = page.getByRole('region', { name: 'What agencies did' });
  await expect(log).toContainText(`${s.agency} · ${s.person}`);
  await expect(log).toContainText(`Replied to a review for ${s.product}`);
  before = mailCount();
  await page.getByRole('button', { name: `End ${s.agency}’s access now` }).click();
  await expect(page.getByRole('status')).toHaveText('Access ended. They can’t open anything now.');
  await mailOf(email, 'F27', before);
  await checkPage(page);

  // Getting found: the NaiView pages that show the product, and which of them search engines may list.
  await page.goto(`/business/listings/${s.slug}`);
  await page.getByRole('link', { name: 'See where it shows' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Getting found');
  const pages = page.getByRole('region', { name: 'Pages that show it' });
  await expect(pages.getByRole('link', { name: 'Reviews', exact: true })).toHaveAttribute('href', `/products/${s.slug}/reviews`);
  await expect(pages.getByRole('row').filter({ has: page.getByRole('link', { name: 'Reviews', exact: true }) })).toContainText('Open');
  await checkPage(page);
  w.expectClean();

  const shut = await agency.goto(`/business/listings/${s.slug}/reviews`);
  expect(shut!.status()).toBe(404);
  await agency.goto('/business/agency');
  await agency.getByRole('link', { name: new RegExp(`^${s.company}, asked`) }).click();
  await expect(agency.getByRole('heading', { name: `You don’t work with ${s.company} now` })).toBeVisible();
  await checkPage(agency);
  a.expectClean();
});
