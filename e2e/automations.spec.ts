/** Automations in a real browser: a recipe, the form's guardrails, a webhook and an order key behind two-step sign-in, an order from the business's own system, and the run log. */
import { expect, test } from '@playwright/test';
import { fromBase32, hotp, stepAt } from '../src/modules/identity/two-step-domain';
import { asNewVisitor, checkPage, ORIGIN, pick, signIn, watch } from './helpers';

// Desktop and phone runs share one server, so each claims a different listing.
const TARGET = {
  desktop: { slug: 'ganit-books', name: 'Ganit Books', domain: 'ganitbooks.example' },
  phone: { slug: 'khata-cloud', name: 'Khata Cloud', domain: 'khatacloud.example' },
} as const;

test('an owner sets up automations and connects a system', async ({ page }, info) => {
  test.setTimeout(120_000);
  const w = watch(page);
  await asNewVisitor(page, info);
  const t = TARGET[info.project.name as keyof typeof TARGET];
  const base = `/business/listings/${t.slug}/automations`;
  await signIn(page, `automations@${t.domain}`, { as: 'business', name: 'Tara Nair', company: t.name });
  await page.goto(`/business/claim/${t.slug}`);
  await page.getByRole('button', { name: `Claim ${t.name}` }).click();
  await page.getByRole('link', { name: 'See automations' }).click();
  await expect(page.locator('h1')).toHaveText('Automations');
  await expect(page.getByRole('heading', { name: 'No automations yet' })).toBeVisible();
  await checkPage(page);

  // A recipe is ready but for the confirmations only the business can give.
  await page.getByRole('link', { name: 'New automation' }).click();
  await checkPage(page);
  await page.getByRole('link', { name: 'Use recipe: Ask for a review after delivery' }).click();
  await expect(page.getByLabel('How long')).toHaveValue('3');
  await page.getByLabel('Item ordered').fill('Happy customers');
  await page.getByRole('button', { name: 'Save and turn on' }).click();
  await expect(page.locator('#error-summary')).toContainText('Fix 4 things');
  await expect(page.locator('#e-product')).toContainText('guess how a customer feels');
  await checkPage(page);
  await page.getByLabel('Item ordered').fill('');
  await page.getByLabel('Our system sends every delivered order').check();
  await page.getByLabel('These customers agreed to get our emails.').check();
  await page.getByLabel('We don’t offer money').check();
  await page.getByRole('button', { name: 'Save and turn on' }).click();
  await expect(page.getByRole('status')).toHaveText('Saved and turned on.');
  await checkPage(page);

  // A new address needs two-step sign-in.
  await page.getByRole('link', { name: 'Webhook and order key' }).click();
  await checkPage(page);
  await page.getByRole('button', { name: 'Make an order key' }).click();
  await expect(page).toHaveURL(/\/account\/two-step\?need=business$/);
  await pick(page, 'method', 'app');
  await page.getByRole('button', { name: 'Continue' }).click();
  const secret = fromBase32((await page.locator('main code').first().innerText()).replace(/\s/g, ''));
  await page.locator('#f-code').fill(await hotp(secret, stepAt(Date.now())));
  await page.getByRole('button', { name: 'Check the code' }).click();
  await page.locator('#f-saved').check();
  await page.getByRole('button', { name: 'Turn on two-step sign-in' }).click();
  await expect(page.getByRole('status')).toContainText('Two-step sign-in is on.');

  await page.goto(`${base}/webhooks`);
  await page.getByLabel('Address').fill('https://127.0.0.1/hook');
  await page.getByRole('button', { name: 'Add webhook' }).click();
  await expect(page.locator('#e-url')).toContainText('Use a host name, not an IP address.');
  await page.getByLabel('Address').fill(`https://hooks.${t.domain}/naiview`);
  await page.getByRole('button', { name: 'Add webhook' }).click();
  await expect(page.locator('#webhook code')).toHaveText(/^nvwh_/);
  await checkPage(page);
  await page.getByRole('button', { name: 'Send a test' }).click();
  await expect(page.getByRole('status')).toContainText('Test sent. Your system answered 200.');
  await expect(page.locator('#webhook code')).toHaveCount(0);

  await page.getByRole('button', { name: 'Make an order key' }).click();
  const key = await page.locator('#orders .alert code').innerText();
  expect(key).toMatch(/^nvin_/);
  await checkPage(page);

  // The business's own server, not the browser: no cookies, no form token.
  const order = { event: 'order.delivered', order_id: 'A-1001', consent: true, customer: { first_name: 'Meera', email: 'meera@customer.example' } };
  const send = (k: string) => fetch(`${ORIGIN}/hooks/orders`, { method: 'POST', headers: { authorization: `Bearer ${k}`, 'content-type': 'application/json' }, body: JSON.stringify(order) });
  expect((await send(`${key}x`)).status).toBe(401);
  expect((await send(key)).status).toBe(202);

  await page.goto(`${base}/log`);
  await expect(page.locator('tbody tr')).toHaveCount(1);
  await expect(page.locator('tbody tr')).toContainText('Waiting');
  await checkPage(page);
  await page.locator('tbody a').click();
  await expect(page.getByText('A-1001')).toBeVisible();
  await expect(page.getByText('meera@customer.example')).toHaveCount(0);
  await checkPage(page);

  await page.goto(base);
  await page.getByRole('button', { name: 'Turn off Ask for a review after delivery' }).click();
  await expect(page.getByRole('status')).toContainText('Anything waiting was cancelled.');
  await page.goto(`${base}/log?state=skipped`);
  await expect(page.locator('tbody tr')).toContainText('turned off before this ran');

  await page.goto(`${base}/webhooks`);
  await page.getByRole('link', { name: /^How webhooks work/ }).click();
  await expect(page.locator('h1')).toHaveText('Connect your system with webhooks');
  await checkPage(page);
  w.expectClean();
});

test('the form works without JavaScript', async ({ browser }, info) => {
  const context = await browser.newContext({ javaScriptEnabled: false, baseURL: ORIGIN });
  const page = await context.newPage();
  await asNewVisitor(page, info);
  const t = info.project.name === 'desktop' ? { slug: 'dhaaga-studio', name: 'Dhaaga Studio', domain: 'dhaagastudio.example' } : { slug: 'sahayak-desk', name: 'Sahayak Desk', domain: 'sahayakdesk.example' };
  await signIn(page, `automations@${t.domain}`, { as: 'business', name: 'Dev Shah', company: t.name });
  await page.goto(`/business/claim/${t.slug}`);
  await page.getByRole('button', { name: `Claim ${t.name}` }).click();
  const base = `/business/listings/${t.slug}/automations`;
  await page.goto(`${base}/new?when=weekly`);
  await page.getByLabel('Name', { exact: true }).fill('Monday numbers');
  await page.getByLabel('Email people on your team').check();
  await page.getByLabel('Dev Shah, Owner').check();
  await page.getByRole('button', { name: 'Save and turn on' }).click();
  await expect(page.getByRole('status')).toHaveText('Saved and turned on.');
  await page.getByRole('link', { name: 'Edit Monday numbers' }).click();
  await page.getByRole('button', { name: 'Delete automation' }).click();
  await expect(page.getByRole('status')).toContainText('Deleted.');
  await context.close();
});
