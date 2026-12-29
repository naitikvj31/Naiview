/** A business, start to finish: claim a listing with a work email, add and stop a website link, and stay out of other companies' pages. */
import { expect, test } from '@playwright/test';
import { asNewVisitor, checkPage, ORIGIN, signIn, watch } from './helpers';

// Desktop and phone runs share one server, so each claims a different listing.
const TARGET = {
  desktop: { slug: 'taara-crm', name: 'Taara CRM', domain: 'taaracrm.example', email: 'neha@taaracrm.example' },
  phone: { slug: 'chakra-crm', name: 'Chakra CRM', domain: 'chakracrm.example', email: 'farhan@chakracrm.example' },
} as const;

test('claim a listing, add a link, stop it', async ({ page }, info) => {
  const w = watch(page);
  await asNewVisitor(page, info);
  const t = TARGET[info.project.name as keyof typeof TARGET];

  await page.goto('/business');
  await checkPage(page);
  await page.goto(`/business/claim?q=${encodeURIComponent(t.name.split(' ')[0]!)}`);
  await checkPage(page);
  await page.locator(`a[href="/business/claim/${t.slug}"]`).click();
  await expect(page).toHaveURL(/\/signin/);
  await signIn(page, t.email, { as: 'business', name: 'Neha Verma', company: t.name });
  await expect(page).toHaveURL(new RegExp(`/business/claim/${t.slug}$`));
  await expect(page.locator('.alert-ok')).toContainText(t.domain);
  await checkPage(page);
  await page.getByRole('button', { name: `Claim ${t.name}` }).click();

  await expect(page).toHaveURL(new RegExp(`/business/listings/${t.slug}$`));
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(t.name);
  await expect(page.getByText('Verified business')).toBeVisible();
  await checkPage(page);

  await page.getByRole('link', { name: 'Manage website links' }).click();
  await expect(page).toHaveURL(new RegExp(`/business/listings/${t.slug}/links$`));
  await checkPage(page);

  // A link to another domain, with a utm tag, is refused with reasons next to the field.
  await page.locator('#f-url').fill('https://bit.ly/abc?utm_source=x');
  await page.getByRole('button', { name: 'Add link' }).click();
  await expect(page.locator('#e-url')).toBeVisible();
  await expect(page.locator('#f-url')).toHaveAttribute('aria-invalid', 'true');
  await checkPage(page);

  await page.locator('#f-purpose').selectOption('free_trial');
  await page.locator('#f-url').fill(`https://app.${t.domain}/signup`);
  await page.locator('#f-campaign').fill('winter-trial');
  await page.getByRole('button', { name: 'Add link' }).click();
  await expect(page).toHaveURL(/done=added/);
  await expect(page.getByRole('status')).toContainText('Link added');
  const row = page.locator('tr', { hasText: `app.${t.domain}/signup` });
  await expect(row).toContainText('Live');

  // Refreshing after adding never adds it twice (the page was reached by a redirect).
  await page.reload();
  await expect(page.locator('tr', { hasText: `app.${t.domain}/signup` })).toHaveCount(1);
  // On a phone each link is a card of its own, no wider than the screen.
  await checkPage(page);

  // The new link works for buyers straight away.
  const linkId = (await row.locator('code').first().textContent())?.trim();
  expect(linkId).toMatch(/^lnk_[A-Z0-9]{5,10}$/);
  const res = await page.request.get(`/go/${linkId}`, { maxRedirects: 0 });
  expect(res.status()).toBe(302);
  expect(new URL(res.headers()['location']!).searchParams.get('utm_campaign')).toBe('winter-trial');

  await row.getByRole('button', { name: 'Stop' }).click();
  await expect(page.getByRole('status')).toContainText('Link stopped');
  await expect(page.locator('tr', { hasText: `app.${t.domain}/signup` })).toContainText('Stopped');
  expect((await page.request.get(`/go/${linkId}`, { maxRedirects: 0 })).status()).toBe(410);

  // Replies (screen S09). A refused reply keeps what was typed; a good one shows on the public page.
  await page.goto(`/business/listings/${t.slug}`);
  await page.getByRole('link', { name: 'Reply to reviews' }).click();
  await expect(page).toHaveURL(new RegExp(`/business/listings/${t.slug}/reviews$`));
  await expect(page.getByRole('link', { name: /^Needs reply \(\d+\)$/ })).toHaveAttribute('aria-current', 'page');
  await checkPage(page);
  const card = page.locator('article.review').first();
  const reviewId = await card.getAttribute('id');
  const box = card.getByRole('textbox', { name: 'Your public reply' });
  await box.fill('We will take legal action over this review.');
  await card.getByRole('button', { name: 'Post reply' }).click();
  const again = page.locator(`#${reviewId}`);
  await expect(again.locator('.err')).toContainText('can’t threaten');
  await expect(again.getByRole('textbox')).toHaveValue('We will take legal action over this review.');
  await expect(again.getByRole('textbox')).toHaveAttribute('aria-invalid', 'true');
  await checkPage(page);

  const reply = `Thank you for the honest review. We fixed the slow reports this week. — Neha, ${t.name}`;
  await again.getByRole('textbox').fill(reply);
  await again.getByRole('button', { name: 'Post reply' }).click();
  await expect(page).toHaveURL(/done=posted/);
  await expect(page.getByRole('status')).toContainText('Reply posted');
  await page.getByRole('link', { name: /^All \(\d+\)$/ }).click();
  await expect(page.locator(`#${reviewId} .reply`)).toContainText('We fixed the slow reports this week.');

  await page.locator(`#${reviewId}`).getByRole('link', { name: 'Edit reply' }).click();
  await page.locator(`#${reviewId}`).getByRole('textbox', { name: 'Edit your public reply' }).fill(reply.replace('this week', 'on Monday'));
  await page.locator(`#${reviewId}`).getByRole('button', { name: 'Save reply' }).click();
  await expect(page.getByRole('status')).toContainText('Reply saved');

  await page.goto(`/products/${t.slug}/reviews?sort=recent`);
  const pub = page.locator(`#${reviewId} .reply`);
  await expect(pub).toContainText('We fixed the slow reports on Monday.');
  await expect(pub).toContainText(/Reply from .+ · (the same day|\d+ days? later) · Edited/);
  await checkPage(page);

  // A rule-breaking review goes to the Trust desk from the inbox (section 26), with the business's own reasons.
  await page.goto(`/business/listings/${t.slug}/reviews?show=all`);
  const target = page.locator('article.review').nth(1);
  await target.getByRole('link', { name: /^Report this review by / }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Report a review to the Trust desk');
  await checkPage(page);
  await page.getByRole('radio', { name: 'The writer was never our customer' }).check();
  await page.getByRole('textbox', { name: 'What should the person checking look at?' }).fill('We checked our billing records for the last three years and found no customer with this name.');
  await page.getByRole('button', { name: 'Send report' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Report sent');
  await page.getByRole('link', { name: 'Back to your reviews' }).click();
  await expect(page).toHaveURL(new RegExp(`/business/listings/${t.slug}/reviews\\?show=all#r-`));

  // Promises: make one, see it on the public page, take the badge, withdraw it.
  await page.goto(`/business/listings/${t.slug}`);
  await page.getByRole('link', { name: 'Make a promise' }).click();
  await expect(page).toHaveURL(new RegExp(`/business/listings/${t.slug}/promises$`));
  await checkPage(page);
  await page.getByRole('button', { name: 'Promise this (Usable in Hindi)' }).click();
  await expect(page.getByRole('status')).toContainText('Promise made');
  await expect(page.getByText('1 of 3 promises made')).toBeVisible();
  await expect(page.locator('#code-hindi')).toHaveValue(new RegExp(`/badge/${t.slug}/hindi\\.svg`));
  const badge = await page.request.get(`/badge/${t.slug}/hindi.svg`);
  expect(badge.headers()['content-type']).toContain('image/svg+xml');
  await checkPage(page);
  await page.goto(`/products/${t.slug}/reviews`);
  await expect(page.locator('.job-rows li', { hasText: 'Usable in Hindi' }).locator('.chip')).toHaveText(/Promise kept|Partly kept|Promise not kept|Waiting for answers/);
  await page.goto(`/business/listings/${t.slug}/promises`);
  await page.getByRole('button', { name: 'Withdraw (Usable in Hindi)' }).click();
  await expect(page.getByRole('status')).toContainText('Promise withdrawn');
  await expect(page.getByText('0 of 3 promises made')).toBeVisible();

  // Rating badge (S07): the code links to the reviews, and the image loads on any website.
  await page.goto(`/business/listings/${t.slug}/badge`);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Show your rating on your website');
  await expect(page.locator('#code-rating')).toHaveValue(new RegExp(`/products/${t.slug}/reviews" rel="nofollow"><img src="[^"]+/badge/${t.slug}\\.svg"`));
  await expect(page.getByRole('img', { name: /rating badge$/ })).toHaveJSProperty('complete', true);
  const rating = await page.request.get(`/badge/${t.slug}.svg`);
  expect(rating.headers()['cross-origin-resource-policy']).toBe('cross-origin');
  await checkPage(page);

  // Details buyers see (screen 20): a new plan, a feature and a colour, refused once, then saved and shown to buyers.
  await page.goto(`/business/listings/${t.slug}`);
  await page.getByRole('link', { name: 'Edit details' }).click();
  await expect(page).toHaveURL(new RegExp(`/business/listings/${t.slug}/details$`));
  await checkPage(page);
  await page.getByRole('button', { name: 'Add a plan' }).click();
  const added = page.locator('fieldset.plan').nth(2);
  await added.getByRole('textbox', { name: 'Plan name' }).fill('Scale');
  await added.getByRole('textbox', { name: 'Price, USD' }).fill('19,5x');
  await added.getByRole('textbox', { name: 'Per' }).fill('per user / month');
  await page.getByRole('button', { name: 'Save changes' }).click();
  await expect(page.locator('#error-summary')).toContainText('Scale plan, price: use a number, like 12 or 12.50.');
  await expect(added.getByRole('textbox', { name: 'Price, USD' })).toHaveAttribute('aria-invalid', 'true');
  await checkPage(page);
  await added.getByRole('textbox', { name: 'Price, USD' }).fill('19.50');
  const features = page.getByRole('textbox', { name: `What ${t.name} does` });
  await features.fill(`${await features.inputValue()}\nHindi invoices`);
  // The radio is hidden; people press the colour's tile.
  await page.locator('label.swatch', { hasText: 'Violet' }).click();
  await expect(page.getByRole('radio', { name: 'Violet' })).toBeChecked();
  await page.getByRole('button', { name: 'Save changes' }).click();
  await expect(page).toHaveURL(/details\?done=saved$/);
  await expect(page.getByRole('status')).toContainText('Saved. Your public page shows it within a minute.');
  await expect(page.locator('fieldset.plan')).toHaveCount(3);
  await page.goto(`/products/${t.slug}/pricing`);
  await expect(page.getByText('$19.50').first()).toBeVisible();
  // This browser opened the reviews page a minute ago and may keep that copy for 60 seconds, as the page says; a fresh visitor sees the change.
  expect(await (await page.request.get(`/products/${t.slug}/reviews`)).text()).toContain('Hindi invoices');

  // Another company's pages answer "not found", not "forbidden", so they don't even confirm it exists.
  for (const path of ['/business/listings/patang-crm', '/business/listings/patang-crm/links', '/business/listings/patang-crm/reviews', '/business/listings/patang-crm/promises', '/business/listings/patang-crm/details']) {
    const r = await page.goto(path);
    expect(r!.status(), path).toBe(404);
  }
  const forged = await page.request.post('/business/listings/patang-crm/links/lnk_PATNG1/stop', { form: { _csrf: 'x' }, headers: { origin: ORIGIN } });
  expect([403, 404]).toContain(forged.status());
  expect((await page.request.get('/go/lnk_PATNG1', { maxRedirects: 0 })).status()).toBe(302);
  w.expectClean();
});

test('a personal email cannot claim', async ({ page }, info) => {
  await asNewVisitor(page, info);
  await page.goto('/business/claim/neev-crm');
  await signIn(page, `owner.${info.project.name}@gmail.com`, { as: 'business', name: 'Sam Rao', company: 'Neev Apps' });
  const r = await page.goto('/business/claim/neev-crm');
  expect(r!.status()).toBe(403);
  await expect(page.locator('.alert-warn')).toContainText('Use your work email');
  await expect(page.getByRole('button', { name: /Claim Neev CRM/ })).toHaveCount(0);
});
