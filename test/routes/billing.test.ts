/** Plans and billing (section 74): the payment company's page, signed events, upgrades for the days left, booked changes, the 7 days after a failed renewal, refunds and erasure. */
import { readdirSync, readFileSync } from 'node:fs';
import { and, eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createEventBus, runHousekeeping } from '../../src/app';
import { bookChange, upgrade } from '../../src/modules/billing/actions';
import { limitsOf, runBilling } from '../../src/modules/billing';
import { payKey } from '../../src/modules/billing/settle';
import { billingDetails, changeReasons, invoices, ledger, payments, refunds, subscriptions } from '../../src/modules/billing/tables';
import { listings } from '../../src/modules/catalog/tables';
import { users } from '../../src/modules/identity/tables';
import { fromBase32, hotp, stepAt } from '../../src/modules/identity/two-step-domain';
import { reviews } from '../../src/modules/reviews/tables';
import { gstinCheck } from '../../src/platform/gstin';
import { type PaymentEvent, TestPayments } from '../../src/platform/payments';
import { verifyAuditChain } from '../../src/platform/store';
import { deskBrowser } from '../desk';
import { Browser, DESK, makeEnv, ORIGIN, type TestEnv } from '../helpers';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const SELLER = `27ABCDE1234F1Z${gstinCheck('27ABCDE1234F1Z')}`;
const KARNATAKA = `29ABCDE1234F1Z${gstinCheck('29ABCDE1234F1Z')}`;

let env: TestEnv;
let pay: TestPayments;
let owner: Browser;
let vendorId: string;
let BASE: string;
let secret: Uint8Array<ArrayBuffer>;
let listingId: string;

const deliver = () => createEventBus().drainAll(env.deps);
const code = () => hotp(secret, stepAt(env.clock.now.getTime()));
/** A second step from the last 12 hours, as every change that charges money asks. */
const step = async () => {
  env.clock.advance(31_000);
  expect((await owner.post('/account/two-step/check', { do: 'recent', next: BASE, code: await code() })).headers.get('location')).toBe(BASE);
};
const sub = async () => (await env.deps.db.select().from(subscriptions).where(eq(subscriptions.vendorId, vendorId)))[0]!;
const page = async (path = BASE) => (await owner.get(path)).text();
const mail = (kind: string) => env.mailer.lastTo('riya@patangcrm.example', kind);
/** As the payment company posts it: no cookie, no CSRF token, only the signature. */
const hook = (s: { headers: Record<string, string>; body: string }) => env.app.request(`${ORIGIN}/payments/events/test`, { method: 'POST', headers: s.headers, body: s.body });
const riyaId = async () => (await env.deps.db.select({ id: users.id }).from(users).where(eq(users.emailHash, await env.deps.keys.hash('email', 'riya@patangcrm.example'))))[0]!.id;

beforeAll(async () => {
  env = await makeEnv({ SELLER_LEGAL_NAME: 'NaiView Example Private Limited', SELLER_ADDRESS: '1 Example Road, India', SELLER_GSTIN: SELLER, SELLER_SAC: '998314' });
  pay = new TestPayments(ORIGIN, () => env.clock.now);
  env.deps.payments = pay;
  const [l] = await env.deps.db.select().from(listings).where(eq(listings.slug, 'patang-crm'));
  vendorId = l!.vendorId!;
  listingId = l!.id;
  BASE = `/business/billing/${vendorId}`;
  owner = new Browser(env);
  await owner.signIn('riya@patangcrm.example', 'business', 'Riya Kapoor');
  await owner.post('/account/two-step/start', { method: 'app' });
  const html = await (await owner.get('/account/two-step/app')).text();
  secret = fromBase32(/<code>([A-Z2-7 ]{39})<\/code>/.exec(html)![1]!.replace(/ /g, ''));
  await owner.post('/account/two-step/app', { code: await code() });
  await owner.post('/account/two-step/on', { saved: 'yes' });
});
afterAll(() => env.close());

describe('without a payment company', () => {
  it('says so plainly, sells nothing, and keeps everyone on Free with today’s limits', async () => {
    env.deps.payments = undefined;
    try {
      expect((await owner.get('/business/billing')).headers.get('location')).toBe(BASE);
      const html = await page();
      expect(html).toContain('Paid plans can’t be bought yet');
      expect(html).not.toContain('Choose Growth');
      expect((await owner.get(`${BASE}/checkout?plan=growth&interval=month`)).status).toBe(409);
      await step();
      const res = await owner.post(`${BASE}/checkout`, { plan: 'growth', interval: 'month', agree: 'yes' });
      expect(res.status).toBe(409);
      expect(await limitsOf(env.deps, vendorId)).toEqual({ plan: 'free', seats: 10, invitesPerMonth: 50, automations: 10, runsPerMonth: 100 });
      const pricing = await (await new Browser(env).get('/for-businesses')).text();
      expect(pricing).toContain('Paid plans are not open yet: no payment company is set up');
    } finally {
      env.deps.payments = pay;
    }
  });
});

describe('buying a plan', () => {
  it('is only for the people who handle billing', async () => {
    const stranger = new Browser(env);
    await stranger.signIn('meera@somewhere.example', 'business', 'Meera Das');
    expect((await stranger.get(BASE)).status).toBe(404);
    expect((await stranger.post(`${BASE}/undo`, {})).status).toBe(404);
    expect((await new Browser(env).get(BASE)).status).toBe(303);
    expect(await (await owner.get('/business')).text()).toContain('href="/business/billing"');
    const team = await (await owner.get(`/business/team/${vendorId}`)).text();
    expect(team).toContain('is on the Free plan: 10 team places.');
    expect(team).toContain(`href="${BASE}"`);
  });

  it('checks the GSTIN against the state', async () => {
    await step();
    const res = await owner.post(`${BASE}/details`, { legalName: 'Patang Labs Private Limited', address: '2 Example Lane, India', country: 'IN', state: '27', gstin: KARNATAKA, email: 'accounts@patangcrm.example' });
    expect(res.status).toBe(422);
    expect(await res.text()).toContain('This GSTIN is for Karnataka, and you chose Maharashtra.');
    const ok = await owner.post(`${BASE}/details`, { legalName: 'Patang Labs Private Limited', address: '2 Example Lane, India', country: 'IN', state: '29', gstin: KARNATAKA.toLowerCase(), email: 'accounts@patangcrm.example' });
    expect(ok.headers.get('location')).toBe(`${BASE}?done=saved`);
  });

  it('opens the payment company’s page, and turns the plan on only when its signed answer comes', async () => {
    const checkout = await page(`${BASE}/checkout?plan=growth&interval=month`);
    expect(checkout).toContain('Pay $708.00 and start Growth');
    expect(checkout).toContain('$108.00');
    expect((await owner.post(`${BASE}/checkout`, { plan: 'growth', interval: 'month' })).status).toBe(422);
    const res = await owner.post(`${BASE}/checkout`, { plan: 'growth', interval: 'month', agree: 'yes' });
    const to = res.headers.get('location')!;
    expect(to).toMatch(/^http:\/\/localhost\/test-payments\/[A-Za-z0-9_-]{20}$/);
    expect((await sub()).plan).toBe('free');
    const path = new URL(to).pathname;
    expect(await (await owner.get(path)).text()).toContain('$708.00');
    const back = (await owner.post(path, { outcome: 'pay' })).headers.get('location')!;
    expect(back).toMatch(new RegExp(`^${BASE}\\?paid=`));
    expect(await page(back)).toContain('Payment received.');
    const s = await sub();
    expect(s).toMatchObject({ plan: 'growth', status: 'active', interval: 'month', anchorDay: 21, methodLabel: 'Card ending 4242' });
    expect(s.periodEnd!.toISOString().slice(0, 10)).toBe('2027-01-21');
    const [inv] = await env.deps.db.select().from(invoices).where(eq(invoices.vendorId, vendorId));
    expect(inv).toMatchObject({ number: 'NV/26-27/0001', netCents: 60_000, igstCents: 10_800, cgstCents: 0, totalCents: 70_800 });
    expect(await env.deps.db.select().from(ledger)).toHaveLength(1);
    await deliver();
    expect(mail('I01')?.text).toContain('NV/26-27/0001');
    expect(env.mailer.lastTo('accounts@patangcrm.example', 'I01')).toBeTruthy();
    const html = await page(`${BASE}/invoices/NV-26-27-0001`);
    expect(html).toContain('Tax invoice');
    expect(html).toContain('IGST (18%)');
    expect(html).toContain(SELLER);
    expect(html).toContain(KARNATAKA);
    expect((await limitsOf(env.deps, vendorId)).plan).toBe('growth');
  });

  it('counts a signed event once, however often and in whatever order it comes', async () => {
    const [p] = await env.deps.db.select().from(payments).where(and(eq(payments.vendorId, vendorId), eq(payments.status, 'paid')));
    const post = async (e: PaymentEvent) => {
      const s = await pay.signed(e);
      return hook(s);
    };
    const paid: PaymentEvent = { id: 'evt_again', key: payKey(p!.id), at: env.clock.now, kind: 'paid', paymentRef: 'test_x', amountCents: 70_800, currency: 'USD', method: null };
    expect(await (await post(paid)).json()).toEqual({ ok: true, result: 'ignored' });
    expect(await (await post(paid)).json()).toEqual({ ok: true, result: 'seen' });
    expect(await (await post({ id: 'evt_late_fail', key: payKey(p!.id), at: env.clock.now, kind: 'failed', reason: 'declined' })).json()).toEqual({ ok: true, result: 'ignored' });
    const s = await pay.signed(paid);
    expect((await hook({ headers: { ...s.headers, 'x-test-signature': s.headers['x-test-signature']!.replace(/.$/, (ch) => (ch === '0' ? '1' : '0')) }, body: s.body })).status).toBe(400);
    env.clock.advance(-10 * 60_000);
    const old = await pay.signed({ ...paid, id: 'evt_old' });
    env.clock.advance(10 * 60_000);
    expect((await hook(old)).status).toBe(400);
    expect(await env.deps.db.select().from(ledger)).toHaveLength(1);
    expect((await sub()).status).toBe('active');
  });
});

describe('changing plan', () => {
  it('upgrades and cancels at the same moment into one state that holds', async () => {
    const who = { id: await riyaId(), kind: 'user' as const };
    env.clock.advance(2 * DAY + HOUR);
    const [up, stop] = await Promise.all([upgrade(env.deps, who, vendorId, 'scale', 44_154), bookChange(env.deps, who, vendorId, 'free', null, { reason: '', note: '' })]);
    const s = await sub();
    expect(s.nextPlan).toBe('free');
    if (up.kind === 'done') expect(s.plan).toBe('scale');
    else expect([up.kind, s.plan]).toEqual(['refused', 'growth']);
    expect(stop.kind).toBe('booked');
    expect(await verifyAuditChain(env.deps.db)).toBeNull();
    // Back to Growth with nothing booked, for the upgrade below.
    await env.deps.db.update(subscriptions).set({ plan: 'growth', nextPlan: null, nextInterval: null }).where(eq(subscriptions.vendorId, vendorId));
    await env.deps.db.delete(changeReasons);
  });

  it('upgrades now for the days left, at the amount the owner saw', async () => {
    const quote = await page(`${BASE}/upgrade?plan=scale`);
    expect(quote).toContain('29 of 31');
    for (const amount of ['$374.19', '$67.35', '$441.54']) expect(quote).toContain(amount);
    await step();
    const wrong = await owner.post(`${BASE}/upgrade`, { plan: 'scale', agreed: '44153' });
    expect(wrong.status).toBe(409);
    expect(await wrong.text()).toContain('The amount is $441.54 now');
    const before = (await env.deps.db.select().from(invoices)).length;
    expect((await owner.post(`${BASE}/upgrade`, { plan: 'scale', agreed: '44154' })).headers.get('location')).toBe(`${BASE}?done=upgraded`);
    const s = await sub();
    expect(s.plan).toBe('scale');
    expect(s.periodEnd!.toISOString().slice(0, 10)).toBe('2027-01-21');
    const all = await env.deps.db.select().from(invoices).where(eq(invoices.vendorId, vendorId));
    expect(all.length).toBe(before + 1);
    expect(all.find((i) => i.totalCents === 44_154)?.doc.line).toBe('NaiView Scale plan, monthly: upgrade from Growth, 29 days');
    await deliver();
    expect(mail('I07')?.subject).toBe('Patang Labs is on NaiView Scale now');
  });

  it('moves down or cancels at the period’s end in two clicks, and undoes it', async () => {
    const ask = await page(`${BASE}/change?plan=free`);
    expect(ask).toContain('What changes on');
    expect(ask).toContain('Your page, reviews, replies, badges and data stay.');
    expect((await owner.post(`${BASE}/change`, { plan: 'free', reason: 'price', note: 'We need fewer seats for now.' })).headers.get('location')).toBe(`${BASE}?done=booked`);
    expect((await sub()).nextPlan).toBe('free');
    expect(await env.deps.db.select().from(changeReasons)).toHaveLength(1);
    await deliver();
    expect(mail('I08')?.text).toContain('moves from Scale to Free');
    expect(await page()).toContain('Undo the change');
    expect((await owner.post(`${BASE}/undo`, {})).headers.get('location')).toBe(`${BASE}?done=undone`);
    expect((await sub()).nextPlan).toBeNull();
    expect((await owner.post(`${BASE}/change`, { plan: 'growth', interval: 'year' })).headers.get('location')).toBe(`${BASE}?done=booked`);
    expect(await sub()).toMatchObject({ nextPlan: 'growth', nextInterval: 'year' });
    await owner.post(`${BASE}/undo`, {});
  });
});

describe('a renewal that fails', () => {
  it('is announced first, then tried again over 7 days while paid tools keep working, then moves to Free with reviews kept', async () => {
    const reviewsBefore = (await env.deps.db.select({ id: reviews.id }).from(reviews).where(eq(reviews.listingId, listingId))).length;
    const s = await sub();
    await env.deps.db.update(subscriptions).set({ methodToken: await env.deps.keys.encrypt('tok_declines') }).where(eq(subscriptions.vendorId, vendorId));
    env.clock.now = new Date(s.periodEnd!.getTime() - 47 * HOUR);
    await runBilling(env.deps);
    await deliver();
    expect(mail('I04')?.subject).toContain('NaiView will charge $1,180.00 on 21 Jan 2027');
    env.clock.now = new Date(s.periodEnd!.getTime() + HOUR);
    await runBilling(env.deps);
    expect(await sub()).toMatchObject({ status: 'past_due', plan: 'scale', tries: 0 });
    await deliver();
    expect(mail('I05')?.text).toContain('The bank declined it');
    const html = await page();
    expect(html).toContain('We couldn’t take $1,180.00');
    expect(html).toContain('Pay $1,180.00 now');
    expect((await limitsOf(env.deps, vendorId)).plan).toBe('scale');
    for (const days of [1, 3, 6]) {
      env.clock.now = new Date(s.periodEnd!.getTime() + HOUR + days * DAY + 60_000);
      await runBilling(env.deps);
    }
    expect((await sub()).tries).toBe(3);
    expect(await env.deps.db.select().from(payments).where(and(eq(payments.vendorId, vendorId), eq(payments.kind, 'renewal'), eq(payments.status, 'failed')))).toHaveLength(4);
    env.clock.now = new Date(s.periodEnd!.getTime() + HOUR + 7 * DAY + 60_000);
    await runBilling(env.deps);
    expect((await sub()).status).toBe('free');
    await deliver();
    expect(mail('I06')?.subject).toBe('Patang Labs is on Free: the payment didn’t arrive');
    expect((await limitsOf(env.deps, vendorId)).plan).toBe('free');
    expect((await env.deps.db.select({ id: reviews.id }).from(reviews).where(eq(reviews.listingId, listingId))).length).toBe(reviewsBefore);
  });
});

describe('refunds', () => {
  it('can be asked for within 60 days; over $500 two admins agree, and the database holds it', async () => {
    const [first] = await env.deps.db.select().from(payments).where(and(eq(payments.vendorId, vendorId), eq(payments.kind, 'first')));
    expect((await owner.post(`${BASE}/refund`, { payment: first!.id, reason: 'other', note: 'Too short' })).status).toBe(422);
    expect((await owner.post(`${BASE}/refund`, { payment: first!.id, reason: 'after_cancel', note: '' })).headers.get('location')).toBe(`${BASE}?done=refund`);
    const [r] = await env.deps.db.select().from(refunds).where(eq(refunds.paymentId, first!.id));
    expect(r).toMatchObject({ status: 'asked', amountCents: 70_800 });
    const tara = await deskBrowser(env, 'tara.sen', 'Tara Sen', 'admin');
    const omar = await deskBrowser(env, 'omar.iqbal', 'Omar Iqbal', 'admin');
    const mod = await deskBrowser(env, 'lina.moderator', 'Lina Moderator', 'moderator');
    expect((await mod.get('/billing')).status).toBe(403);
    expect(await (await tara.get('/billing')).text()).toContain(r!.ref);
    expect((await tara.post(`/billing/refunds/${r!.ref}/approve`, { amount: '708.00' })).headers.get('location')).toBe(`/billing/refunds/${r!.ref}?done=waiting`);
    expect((await tara.post(`/billing/refunds/${r!.ref}/second`, {})).headers.get('location')).toBe(`/billing/refunds/${r!.ref}?done=same`);
    // The database refuses one person's yes on its own, whatever the code above it does.
    await expect(env.deps.db.update(refunds).set({ status: 'sent' }).where(eq(refunds.id, r!.id))).rejects.toThrow();
    expect(await (await omar.get('/approvals')).text()).toContain(r!.ref);
    expect((await omar.post(`/billing/refunds/${r!.ref}/second`, {})).headers.get('location')).toBe(`/billing/refunds/${r!.ref}?done=sent`);
    const [done] = await env.deps.db.select().from(refunds).where(eq(refunds.id, r!.id));
    expect(done!.status).toBe('paid');
    const [cn] = await env.deps.db.select().from(invoices).where(eq(invoices.kind, 'credit_note'));
    expect(cn).toMatchObject({ number: 'CN/26-27/0001', totalCents: 70_800, igstCents: 10_800 });
    expect((await env.deps.db.select().from(ledger).where(eq(ledger.kind, 'refund')))[0]!.totalCents).toBe(-70_800);
    await deliver();
    expect(mail('I11')?.text).toContain('CN/26-27/0001');
    expect((await tara.get(`${DESK}/billing`)).status).toBe(200);
    // My work's search opens an invoice, a credit note or a refund by its number, for admins only.
    expect((await tara.post('/go', { q: 'cn/26-27/0001' })).headers.get('location')).toBe('/billing/invoices/CN-26-27-0001');
    expect((await tara.post('/go', { q: r!.ref.toLowerCase() })).headers.get('location')).toBe(`/billing/refunds/${r!.ref}`);
    expect(await (await tara.post('/go', { q: 'NV/26-27/9999' })).text()).toContain('No invoice or credit note has that number.');
    expect((await mod.post('/go', { q: 'CN/26-27/0001' })).status).toBe(422);
    expect(await verifyAuditChain(env.deps.db)).toBeNull();
  });

  it('can’t change or delete an issued invoice or a ledger line', async () => {
    await expect(env.deps.db.update(invoices).set({ totalCents: 1 })).rejects.toThrow();
    await expect(env.deps.db.delete(ledger)).rejects.toThrow();
    await expect(env.deps.db.execute(sql`truncate billing.invoices`)).rejects.toThrow();
  });
});

describe('erasing the account', () => {
  it('stops what nobody could stop any more, and keeps the tax invoices without the person', async () => {
    const [riya] = await env.deps.db.select().from(users).where(eq(users.id, await riyaId()));
    // On a paid plan again, so there is something to stop.
    await step();
    const open = (await owner.post(`${BASE}/checkout`, { plan: 'starter', interval: 'month', agree: 'yes' })).headers.get('location')!;
    await owner.post(new URL(open).pathname, { outcome: 'pay' });
    expect(await sub()).toMatchObject({ plan: 'starter', status: 'active' });
    const kept = (await env.deps.db.select().from(invoices)).length;
    await env.deps.db.update(users).set({ deleteAt: new Date(env.clock.now.getTime() - 60_000), deleteKeepReviews: true }).where(eq(users.id, riya!.id));
    await runHousekeeping(env.deps);
    expect((await env.deps.db.select().from(users).where(eq(users.id, riya!.id)))[0]?.deleteAt ?? null).toBeNull();
    expect(await env.deps.db.select().from(billingDetails).where(eq(billingDetails.vendorId, vendorId))).toHaveLength(0);
    expect((await env.deps.db.select().from(invoices)).length).toBe(kept);
    expect((await env.deps.db.select().from(refunds).where(eq(refunds.askedBy, riya!.id))).length).toBe(0);
    expect(await sub()).toMatchObject({ status: 'free', plan: 'free', methodToken: null });
    expect(kept).toBeGreaterThan(0);
    const notice = await (await new Browser(env).get('/privacy')).text();
    expect(notice).toContain('Tax invoices and credit notes, with the business name, address and GSTIN on them: 8 years');
    expect(notice).toContain('we never see them');
  });
});

describe('the trust firewall', () => {
  it('keeps plans out of ratings, ranking, moderation and badges', () => {
    // Section 26: these modules may never read a plan, so no code there can weigh one.
    for (const mod of ['reviews', 'trust', 'discovery', 'catalog', 'promises', 'safety', 'staff']) {
      for (const f of readdirSync(`src/modules/${mod}`)) {
        expect(readFileSync(`src/modules/${mod}/${f}`, 'utf8'), `${mod}/${f}`).not.toMatch(/from '\.\.\/billing'/);
      }
    }
    const allowed = readFileSync('scripts/check-boundaries.ts', 'utf8');
    for (const mod of ['reviews', 'trust', 'discovery', 'catalog', 'promises', 'safety']) {
      const line = new RegExp(`^  ${mod}: \\[([^\\]]*)\\]`, 'm').exec(allowed);
      expect(line?.[1] ?? '', mod).not.toContain("'billing'");
    }
  });
});
