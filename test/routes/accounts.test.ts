/** Businesses and plans (A07): admins and sales see who is on which plan; nobody who decides reviews does. */
import { randomUUID } from 'node:crypto';
import { eq, isNotNull } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { billingDetails, ledger, subscriptions } from '../../src/modules/billing/tables';
import { listings } from '../../src/modules/catalog/tables';
import { vendors } from '../../src/modules/vendors/tables';
import { deskBrowser } from '../desk';
import { type Browser, makeEnv, type TestEnv } from '../helpers';

const DAY = 86_400_000;
let env: TestEnv;
let admin: Browser;
let sales: Browser;
let paying: { id: string; name: string };
let late: { id: string; name: string };
let free: { id: string; name: string };

beforeAll(async () => {
  env = await makeEnv();
  const now = env.clock.now;
  const owners = await env.deps.db.selectDistinct({ id: listings.vendorId }).from(listings).where(isNotNull(listings.vendorId));
  const named = await Promise.all(owners.slice(0, 3).map(async (o) => (await env.deps.db.select({ id: vendors.id, name: vendors.name }).from(vendors).where(eq(vendors.id, o.id!)))[0]!));
  [paying, late, free] = named as [typeof paying, typeof late, typeof free];
  await env.deps.db.insert(subscriptions).values([
    { vendorId: paying.id, plan: 'growth', status: 'active', interval: 'month', periodStart: new Date(now.getTime() - 10 * DAY), periodEnd: new Date(now.getTime() + 20 * DAY), anchorDay: 11, methodToken: 'sealed', methodLabel: 'Card ending 4242', createdAt: now, updatedAt: now },
    { vendorId: late.id, plan: 'starter', status: 'past_due', interval: 'month', periodStart: new Date(now.getTime() - 35 * DAY), periodEnd: new Date(now.getTime() - 5 * DAY), anchorDay: 16, failedAt: new Date(now.getTime() - 5 * DAY), graceEndsAt: new Date(now.getTime() + 2 * DAY), createdAt: now, updatedAt: now },
  ]);
  await env.deps.db.insert(billingDetails).values({ vendorId: paying.id, legalName: 'Paying Example Private Limited', address: '1 Example Road', country: 'IN', state: '27', gstin: null, emailEnc: await env.deps.keys.encrypt('billing@example.com'), updatedAt: now });
  await env.deps.db.insert(ledger).values({ vendorId: paying.id, kind: 'payment', paymentId: randomUUID(), netCents: 60_000, taxCents: 10_800, totalCents: 70_800, at: new Date(now.getTime() - 10 * DAY) });
  admin = await deskBrowser(env, 'tara.sen', 'Tara Sen', 'admin');
  sales = await deskBrowser(env, 'karan.mehta', 'Karan Mehta', 'sales');
});
afterAll(() => env.close());

describe('Businesses and plans', () => {
  it('is for admins and sales, never for people who decide reviews or answer support', async () => {
    for (const role of ['moderator', 'senior_moderator', 'trust_lead', 'support'] as const) {
      const b = await deskBrowser(env, `x.${role}`, `X ${role}`, role);
      expect((await b.get('/businesses')).status).toBe(403);
      expect((await b.get(`/businesses/${paying.id}`)).status).toBe(403);
      expect(await (await b.get('/')).text()).not.toContain('Businesses and plans');
    }
    expect(await (await admin.get('/')).text()).toContain('href="/businesses"');
    expect(await (await sales.get('/sales')).text()).toContain('href="/businesses"');
  });

  it('lists paying businesses, soonest renewal first, with what each pays and whether it is paid', async () => {
    const html = await (await admin.get('/businesses')).text();
    expect(html).toContain('Paying businesses');
    expect(html.indexOf(late.name)).toBeGreaterThan(-1);
    expect(html.indexOf(late.name)).toBeLessThan(html.indexOf(paying.name));
    expect(html).toContain('Growth');
    expect(html).toContain('$600.00');
    expect(html).toContain('Good');
    expect(html).toContain('Unpaid 5 days');
    expect(html).not.toContain(free.name);
    expect(html).not.toContain('4242');
  });

  it('finds a business on Free by its name, and treats % as text', async () => {
    const html = await (await sales.get(`/businesses?q=${encodeURIComponent(free.name.slice(0, 6))}`)).text();
    expect(html).toContain(free.name);
    expect(html).toContain('On Free');
    expect(await (await sales.get('/businesses?q=%25')).text()).toContain('No business matches.');
  });

  it('shows one business’s plan and use; invoices only to the people who see Billing in USD', async () => {
    const a = await (await admin.get(`/businesses/${paying.id}`)).text();
    expect(a).toContain('Paying Example Private Limited');
    expect(a).toContain('$600.00, before GST, refunds taken off');
    expect(a).toContain('Review invites this month');
    expect(a).toContain('Invoices');
    expect(a).not.toContain('4242');
    const s = await (await sales.get(`/businesses/${paying.id}`)).text();
    expect(s).toContain('Team places');
    expect(s).not.toContain('<h2 class="h2">Invoices</h2>');
    expect(s).toContain('Sales never sees who wrote a review');
    await env.deps.db.update(subscriptions).set({ nextPlan: 'growth', nextInterval: 'year' }).where(eq(subscriptions.vendorId, paying.id));
    expect(await (await admin.get('/businesses')).text()).toContain('Moving to yearly');
    expect(await (await admin.get(`/businesses/${paying.id}`)).text()).toContain('Growth, yearly');
    await env.deps.db.update(subscriptions).set({ nextPlan: null, nextInterval: null }).where(eq(subscriptions.vendorId, paying.id));
    const l = await (await admin.get(`/businesses/${late.id}`)).text();
    expect(l).toContain('Moves to Free');
    expect((await admin.get(`/businesses/${randomUUID()}`)).status).toBe(404);
    expect((await admin.get('/businesses/not-an-id')).status).toBe(404);
  });
});

describe('the admin home', () => {
  it('shows monthly revenue from the paid plans, and links Billing in USD and Businesses and plans', async () => {
    const html = await (await admin.get('/admin')).text();
    expect(html).toContain('Monthly revenue');
    // Growth monthly ($600) and Starter monthly ($200), which is still being tried again.
    expect(html).toContain('$800.00');
    expect(html).toContain('2 paying businesses, in USD before GST');
    expect(html).toContain('Who is on which plan, and whether it is paid');
  });
});
