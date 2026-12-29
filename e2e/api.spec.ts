/** The public API in a real browser and from a server: a key behind two-step sign-in, calls with it, conversions on the Visits report, and the developer page. */
import { expect, test } from '@playwright/test';
import { fromBase32, hotp, stepAt } from '../src/modules/identity/two-step-domain';
import { asNewVisitor, checkPage, ORIGIN, pick, signIn, watch } from './helpers';

// Each project has its own server, but a listing each keeps the runs apart anyway. The agency spec claims Meghdoot HR and Bharat Logistics.
const TARGET = {
  desktop: { slug: 'vetan-payroll', name: 'Vetan Payroll', domain: 'vetan.example' },
  phone: { slug: 'bahi-ledger', name: 'Bahi Ledger', domain: 'bahiledger.example' },
} as const;

/** The business's own server: no cookies, no form token. */
const call = (key: string, path: string, body?: unknown, idem = crypto.randomUUID()) =>
  fetch(`${ORIGIN}${path}`, {
    method: body ? 'POST' : 'GET',
    headers: { authorization: `Bearer ${key}`, ...(body ? { 'content-type': 'application/json', 'idempotency-key': idem } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });

test('an owner makes a key, calls the API with it, reports a trial and stops the key', async ({ page }, info) => {
  test.setTimeout(120_000);
  const w = watch(page);
  await asNewVisitor(page, info);
  const t = TARGET[info.project.name as keyof typeof TARGET];
  await signIn(page, `api@${t.domain}`, { as: 'business', name: 'Ishaan Bose', company: t.name });
  await page.goto(`/business/claim/${t.slug}`);
  await page.getByRole('button', { name: `Claim ${t.name}` }).click();

  // A website link, and one buyer's visit through it.
  await page.goto(`/business/listings/${t.slug}/links`);
  await page.locator('#f-purpose').selectOption('free_trial');
  await page.locator('#f-url').fill(`https://app.${t.domain}/signup`);
  await page.getByRole('button', { name: 'Add link' }).click();
  await expect(page.getByRole('status')).toContainText('Link added');
  const linkId = (await page.locator('tr', { hasText: `app.${t.domain}/signup` }).locator('code').first().innerText()).trim();
  const went = await page.request.get(`/go/${linkId}`, { maxRedirects: 0 });
  const clickId = new URL(went.headers()['location']!).searchParams.get('nv_click')!;
  expect(clickId).toMatch(/^c_[A-Z0-9]{8}$/);

  await page.goto(`/business/listings/${t.slug}`);
  await page.getByRole('link', { name: 'API keys' }).click();
  await expect(page.locator('h1')).toHaveText('API keys');
  await checkPage(page);
  const listingId = (await page.locator('#ids code').first().innerText()).trim();

  // A key needs a name and a scope, then two-step sign-in.
  await page.getByRole('button', { name: 'Make key' }).click();
  await expect(page).toHaveURL(/\/account\/two-step\?need=business$/);
  await pick(page, 'method', 'app');
  await page.getByRole('button', { name: 'Continue' }).click();
  const secret = fromBase32((await page.locator('main code').first().innerText()).replace(/\s/g, ''));
  await page.locator('#f-code').fill(await hotp(secret, stepAt(Date.now())));
  await page.getByRole('button', { name: 'Check the code' }).click();
  await page.locator('#f-saved').check();
  await page.getByRole('button', { name: 'Turn on two-step sign-in' }).click();
  await expect(page.getByRole('status')).toContainText('Two-step sign-in is on.');

  await page.goto('/business/api');
  await page.getByRole('button', { name: 'Make key' }).click();
  await expect(page.locator('#error-summary')).toBeVisible();
  await expect(page.locator('#e-name')).toContainText('Name the system');
  await expect(page.locator('#e-scopes')).toContainText('Choose at least one thing');
  await checkPage(page);
  await page.getByLabel('What will use it').fill('CRM');
  for (const scope of ['Read listings', 'Read reviews', 'Report conversions']) await page.getByLabel(scope, { exact: true }).check();
  await page.getByRole('button', { name: 'Make key' }).click();
  const key = (await page.locator('.alert code').innerText()).trim();
  expect(key).toMatch(/^nvsk_[A-Za-z0-9_-]{43}$/);
  await expect(page.locator('#keys tbody tr')).toHaveCount(1);
  await expect(page.locator('#keys tbody tr')).toContainText(`Ends in ${key.slice(-4)}`);
  await checkPage(page);
  // Shown once: the page itself never has it again, and sending the form again makes nothing.
  await page.goto('/business/api');
  await expect(page.getByText(key)).toHaveCount(0);
  await page.getByLabel('What will use it').fill('crm');
  await page.getByLabel('Read reviews', { exact: true }).check();
  await page.getByRole('button', { name: 'Make key' }).click();
  await expect(page.locator('#e-name')).toContainText('You have a key named crm.');
  await expect(page.locator('#keys tbody tr')).toHaveCount(1);

  // The key opens this business's listing, and being signed in opens nothing.
  const listing = await call(key, `/v1/listings/${listingId}`);
  expect(listing.status).toBe(200);
  expect(listing.headers.get('cache-control')).toBe('private, no-store');
  expect(((await listing.json()) as { name: string }).name).toBe(t.name);
  const cookieOnly = await page.request.get(`/v1/listings/${listingId}`);
  expect([cookieOnly.status(), ((await cookieOnly.json()) as { code: string }).code]).toEqual([401, 'missing_key']);
  expect((await call(key, '/v1/leads')).status).toBe(403);

  // The trial the visit led to, reported once however often it is sent.
  const trial = { click_id: clickId, event: 'trial_started', occurred_at: new Date().toISOString() };
  const idem = crypto.randomUUID();
  const first = await call(key, '/v1/conversions', trial, idem);
  expect(first.status).toBe(201);
  expect(((await first.json()) as { counted: boolean }).counted).toBe(true);
  const again = await call(key, '/v1/conversions', trial, idem);
  expect(again.headers.get('idempotent-replayed')).toBe('true');
  const personal = await call(key, '/v1/conversions', { ...trial, email: 'meera@customer.example' });
  expect([personal.status, ((await personal.json()) as { code: string }).code]).toEqual([422, 'personal_data_not_allowed']);

  await page.goto(`/business/listings/${t.slug}/visits`);
  const led = page.locator('#led');
  await expect(led.locator('.stat', { hasText: 'Trials started' })).toContainText('1');
  await checkPage(page);
  await led.getByLabel('Upload conversions (CSV)').setInputFiles({ name: 'conversions.csv', mimeType: 'text/csv', buffer: Buffer.from(`click_id,event,occurred_at,value_usd\n${clickId},paid,${new Date().toISOString()},200\nc_NOTOURS2,paid,${new Date().toISOString()},10\n`) });
  await led.getByRole('button', { name: 'Upload file' }).click();
  await expect(page.getByRole('status')).toContainText('1 conversion added. 1 row not added.');
  await expect(page.locator('#led .stat', { hasText: 'Paid' })).toContainText('Worth $200');
  await checkPage(page);

  // A new secret for the key; the old one keeps working for a day, and stopping ends both.
  await page.goto('/business/api');
  await page.getByRole('button', { name: 'Replace CRM' }).click();
  await expect(page.getByRole('status')).toContainText('The old one works for 24 more hours.');
  const second = (await page.locator('.alert code').innerText()).trim();
  expect(second).not.toBe(key);
  for (const k of [key, second]) expect((await call(k, `/v1/listings/${listingId}`)).status).toBe(200);
  await checkPage(page);
  await page.getByRole('button', { name: 'Stop CRM' }).click();
  await expect(page.getByRole('status')).toHaveText('Key stopped. Calls with it are refused now.');
  await expect(page.locator('#keys')).toHaveCount(0);
  for (const k of [key, second]) expect((await call(k, `/v1/listings/${listingId}`)).status).toBe(401);
  await checkPage(page);
  w.expectClean();
});

test('anyone can read the developer page', async ({ page }, info) => {
  const w = watch(page);
  await asNewVisitor(page, info);
  await page.goto('/developers');
  await expect(page.locator('h1')).toHaveText('NaiView API');
  await checkPage(page);
  await page.getByRole('navigation', { name: 'On this page' }).getByRole('link', { name: 'Errors' }).click();
  await expect(page).toHaveURL(/#errors$/);
  await expect(page.locator('#personal-data-not-allowed')).toContainText('422');
  await page.getByRole('link', { name: 'OpenAPI 3.1 file' }).click();
  await expect(page).toHaveURL(/\/developers\/openapi\.json$/);
  await page.goto('/developers');
  await checkPage(page);
  w.expectClean();
});
