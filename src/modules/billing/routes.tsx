/** Billing pages for a business (M01, S02), the payment company's events, and the test company's own page. */
import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import type { Deps } from '../../platform/deps';
import { type FieldError, str } from '../../platform/forms';
import { type AppEnv, clientIp, type Ctx, ipPrefix } from '../../platform/http/context';
import { csrfToken } from '../../platform/http/middleware';
import { TestPayments, type TestOutcome } from '../../platform/payments';
import { hitLimit } from '../../platform/store';
import { charCount, tidyText } from '../../platform/text';
import { notFound } from '../../views/errors';
import { render } from '../../views/render';
import { businessSecondStep, requireViewer } from '../identity';
import { asForm, bookChange, NOT_OPEN, paymentById, startBuying, startNewMethod, startPayingNow, undoChange, upgrade, upgradeQuote } from './actions';
import { amountsFor, BILLING, checkRefundAsk, type DetailsForm, isInterval, isPaid, isPlan, limitsFor, money, nextEnd, NOTE_MAX, numberFromSlug, PLANS, priceOf, retryAt } from './domain';
import { currentInvoice, invoiceByNumber, invoiceDay, invoicesOf } from './invoices';
import { askRefund, refundable, refundsOf } from './refunds';
import { applyEvent } from './settle';
import { buyerOf, detailsOf, limitsFrom, paymentsOf, selling, subOf, type Who } from './store';
import { type Interval, PLAN_IDS, type PlanId } from './tables';
import { saveDetails } from './actions';
import { baseOf, BillingPage, type BillingProps, ChangePage, CheckoutPage, ChooserPage, InvoicePage, TestPayPage, UpgradePage } from './views';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const ID = ':vendorId{[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}}';
const META = { robots: 'noindex, nofollow' as const, area: 'business' as const };
/** The team roles that handle billing: the owner, and whoever the owner gave the Billing role. */
const HANDLES = ['owner', 'billing'];

/** A business's team lives in another module, so app.tsx passes this in. */
export interface BillingAccess {
  /** The person's place on the business's team, or null when they aren't on it. */
  place(deps: Deps, vendorId: string, userId: string): Promise<{ vendor: { id: string; name: string }; role: string } | null>;
  /** Businesses whose billing the person handles. */
  mine(deps: Deps, userId: string): Promise<{ id: string; name: string }[]>;
}

type Place = { vendor: { id: string; name: string }; role: string };

const DONE: Record<string, string> = {
  saved: 'Billing details saved. New invoices use them.',
  booked: 'Booked. Nothing changes until the period ends, and you can undo it until then.',
  ended: 'Your plan has ended. You’re on Free now, and nothing more is charged.',
  undone: 'Undone. Your plan carries on as it is.',
  upgraded: 'Upgraded. The new limits apply now, and the invoice is below.',
  waiting: 'The payment company hasn’t answered yet. This page shows the change once it does.',
  declined: 'The payment didn’t go through, so nothing changed. Change the payment method, then try again.',
  refund: 'Refund asked for. A person at NaiView looks at it, and we email you the answer.',
};

const BLANK: DetailsForm = { legalName: '', address: '', country: 'IN', state: '', gstin: '', email: '' };
const detailsFrom = (b: Record<string, unknown>): DetailsForm => ({ legalName: str(b, 'legalName', 300), address: str(b, 'address', 500), country: str(b, 'country', 2), state: str(b, 'state', 2), gstin: str(b, 'gstin', 30), email: str(b, 'email', 300) });

export function billingRoutes(access: BillingAccess) {
  const r = new Hono<AppEnv>();
  const biz = requireViewer('business');
  const who = (c: Ctx): Who => ({ id: c.var.viewer!.id, kind: 'user' });

  async function load(c: Ctx): Promise<Place | null> {
    const id = c.req.param('vendorId') ?? '';
    if (!UUID.test(id)) return null;
    const p = await access.place(c.var.deps, id, c.var.viewer!.id);
    return p && HANDLES.includes(p.role) ? p : null;
  }

  /** Anything that charges money, changes how it is paid or what invoices say: a second step from the last 12 hours. */
  const risky = (c: Ctx, back: string) => businessSecondStep(c, new Date(0), back);

  async function main(c: Ctx, p: Place, o: { flash?: string; refused?: string; errors?: FieldError[]; form?: DetailsForm } = {}, status: 200 | 409 | 422 = 200) {
    const deps = c.var.deps;
    const id = p.vendor.id;
    const now = deps.now();
    const [sub, d, invoices, pays, refunds] = await Promise.all([subOf(deps.db, id), detailsOf(deps.db, id), invoicesOf(deps.db, id), paymentsOf(deps.db, id), refundsOf(deps.db, id)]);
    const sell = selling(deps);
    const limits = Object.fromEntries(PLAN_IDS.map((x) => [x, limitsFor(x, limitsFrom(deps), now)])) as BillingProps['limits'];
    const nextPlan: PlanId = sub?.nextPlan && sub.nextPlan !== 'free' ? sub.nextPlan : (sub?.plan ?? 'free');
    const renewal = sub && sub.status !== 'free' && d && sell ? amountsFor(priceOf(nextPlan, sub.nextInterval ?? sub.interval!), buyerOf(d), sell.seller.gstin) : null;
    const tries = sub?.status === 'past_due' ? BILLING.retryDays.map((_, n) => retryAt(sub.failedAt!, n)!).filter((t, n) => n >= sub.tries && t > now && t < sub.graceEndsAt!) : [];
    const current = new Map<string, string>();
    for (const i of [...invoices].reverse()) if (i.kind === 'invoice') current.set(i.paymentId, i.number);
    const interval = c.req.query('interval');
    const props: BillingProps = {
      v: p.vendor,
      open: !!sell,
      sub,
      limits,
      renewal,
      failed: sub?.status === 'past_due' ? (pays.find((x) => x.kind === 'renewal' && x.status === 'failed') ?? null) : null,
      taking: pays.some((x) => x.status === 'pending'),
      tries,
      hasDetails: !!d,
      form: o.form ?? (d ? await asForm(deps, d) : BLANK),
      invoices,
      refundable: pays.filter((x) => refundable(x, now) && current.has(x.id) && !refunds.some((f) => f.paymentId === x.id && ['asked', 'waiting', 'sent'].includes(f.status))).map((x) => ({ payment: x, number: current.get(x.id)! })),
      refunds,
      interval: isInterval(interval ?? '') ? (interval as Interval) : (sub?.interval ?? 'month'),
      csrf: csrfToken(c),
      ...o,
    };
    return render(c, { ...META, title: `Billing and invoices for ${p.vendor.name} | NaiView` }, <BillingPage {...props} />, status);
  }

  async function checkoutPage(c: Ctx, p: Place, plan: PlanId, interval: Interval, o: { errors?: FieldError[]; refused?: string; form?: DetailsForm } = {}, status: 200 | 409 | 422 = 200) {
    const deps = c.var.deps;
    const d = await detailsOf(deps.db, p.vendor.id);
    const sell = selling(deps)!;
    const now = deps.now();
    return render(
      c,
      { ...META, title: `Start your ${PLANS[plan].name} plan | NaiView` },
      <CheckoutPage
        v={p.vendor}
        plan={plan}
        interval={interval}
        amounts={d ? amountsFor(priceOf(plan, interval), buyerOf(d), sell.seller.gstin) : null}
        renews={nextEnd(now, now.getUTCDate(), interval)}
        email={d ? await deps.keys.decrypt(d.emailEnc) : null}
        form={o.form ?? BLANK}
        errors={o.errors ?? []}
        refused={o.refused}
        csrf={csrfToken(c)}
      />,
      status,
    );
  }

  /** Where a payment page sends the payer back to: what became of it. */
  async function returned(c: Ctx, p: Place): Promise<string | undefined> {
    const paid = c.req.query('paid');
    if (!paid || !UUID.test(paid)) return undefined;
    const pay = await paymentById(c.var.deps.db, p.vendor.id, paid);
    if (!pay) return undefined;
    if (pay.status === 'paid') return pay.kind === 'method' ? 'Saved. Renewals use the new payment method.' : 'Payment received. Thank you: the invoice is below.';
    if (pay.status === 'open' || pay.status === 'pending') return 'We’re waiting for the payment company to confirm the payment. It can take a few minutes.';
    return 'The payment didn’t go through, so nothing changed.';
  }

  r.get('/business/billing', biz, async (c) => {
    const teams = await access.mine(c.var.deps, c.var.viewer!.id);
    if (teams.length === 0) return c.redirect('/business', 303);
    if (teams.length === 1) return c.redirect(baseOf(teams[0]!.id), 303);
    return render(c, { ...META, title: 'Billing and invoices | NaiView' }, <ChooserPage teams={teams} />);
  });

  r.get(`/business/billing/${ID}`, biz, async (c) => {
    const p = await load(c);
    if (!p) return notFound(c);
    return main(c, p, { flash: (await returned(c, p)) ?? DONE[c.req.query('done') ?? ''] });
  });

  r.post(`/business/billing/${ID}/details`, biz, async (c) => {
    const p = await load(c);
    if (!p) return notFound(c);
    const body = await c.req.parseBody();
    const next = /^checkout:(starter|growth|scale):(month|year)$/.exec(str(body, 'next', 40));
    const back = next ? `${baseOf(p.vendor.id)}/checkout?plan=${next[1]}&interval=${next[2]}` : baseOf(p.vendor.id);
    const step = await risky(c, back);
    if (step) return step;
    const form = detailsFrom(body);
    const res = await saveDetails(c.var.deps, who(c), p.vendor.id, form);
    if (res.kind === 'invalid') return next && selling(c.var.deps) ? checkoutPage(c, p, next[1] as PlanId, next[2] as Interval, { errors: res.errors, form }, 422) : main(c, p, { errors: res.errors, form }, 422);
    if (res.kind === 'refused') return main(c, p, { refused: res.message, form }, 409);
    return c.redirect(next ? back : `${back}?done=saved`, 303);
  });

  r.get(`/business/billing/${ID}/checkout`, biz, async (c) => {
    const p = await load(c);
    if (!p) return notFound(c);
    const plan = c.req.query('plan') ?? '';
    const interval = c.req.query('interval') ?? 'month';
    if (!isPaid(plan) || !isInterval(interval)) return notFound(c);
    if (!selling(c.var.deps)) return main(c, p, { refused: NOT_OPEN }, 409);
    const sub = await subOf(c.var.deps.db, p.vendor.id);
    if (sub && sub.status !== 'free') return c.redirect(baseOf(p.vendor.id), 303);
    return checkoutPage(c, p, plan, interval);
  });

  r.post(`/business/billing/${ID}/checkout`, biz, async (c) => {
    const p = await load(c);
    if (!p) return notFound(c);
    const body = await c.req.parseBody();
    const plan = str(body, 'plan', 10);
    const interval = str(body, 'interval', 10);
    if (!isPaid(plan) || !isInterval(interval)) return notFound(c);
    const step = await risky(c, `${baseOf(p.vendor.id)}/checkout?plan=${plan}&interval=${interval}`);
    if (step) return step;
    if (!selling(c.var.deps)) return main(c, p, { refused: NOT_OPEN }, 409);
    if (str(body, 'agree', 5) !== 'on' && str(body, 'agree', 5) !== 'yes') return checkoutPage(c, p, plan, interval, { errors: [{ field: 'agree', message: 'Tick the box to agree to the terms.' }] }, 422);
    const res = await startBuying(c.var.deps, who(c), p.vendor.id, plan, interval);
    return payPage(c, p, res, () => checkoutPage(c, p, plan, interval, { refused: res.kind === 'refused' ? res.message : undefined }, 409));
  });

  /** Sends the payer to the payment company's page. */
  async function payPage(c: Ctx, p: Place, res: Awaited<ReturnType<typeof startBuying>>, otherwise: () => Promise<Response> | Response) {
    if (res.kind === 'details') return c.redirect(baseOf(p.vendor.id), 303);
    if (res.kind === 'refused') return otherwise();
    const pay = await paymentById(c.var.deps.db, p.vendor.id, res.paymentId);
    return pay?.checkoutUrl ? c.redirect(pay.checkoutUrl, 303) : otherwise();
  }

  r.post(`/business/billing/${ID}/pay`, biz, async (c) => {
    const p = await load(c);
    if (!p) return notFound(c);
    const step = await risky(c, baseOf(p.vendor.id));
    if (step) return step;
    const res = await startPayingNow(c.var.deps, who(c), p.vendor.id);
    return payPage(c, p, res, () => main(c, p, { refused: res.kind === 'refused' ? res.message : undefined }, 409));
  });

  r.post(`/business/billing/${ID}/method`, biz, async (c) => {
    const p = await load(c);
    if (!p) return notFound(c);
    const step = await risky(c, baseOf(p.vendor.id));
    if (step) return step;
    const res = await startNewMethod(c.var.deps, who(c), p.vendor.id);
    return payPage(c, p, res, () => main(c, p, { refused: res.kind === 'refused' ? res.message : undefined }, 409));
  });

  async function upgradePage(c: Ctx, p: Place, to: PlanId, refused?: string) {
    const deps = c.var.deps;
    const sub = await subOf(deps.db, p.vendor.id);
    if (!sub) return main(c, p, { refused: 'Choose a plan first.' }, 409);
    const q = await upgradeQuote(deps, sub, to);
    if ('kind' in q) return main(c, p, { refused: q.message }, 409);
    return render(c, { ...META, title: `Upgrade to ${PLANS[to].name}: today’s charge | NaiView` }, <UpgradePage v={p.vendor} q={q} method={sub.methodLabel} refused={refused} csrf={csrfToken(c)} />, refused ? 409 : 200);
  }

  r.get(`/business/billing/${ID}/upgrade`, biz, async (c) => {
    const p = await load(c);
    const to = c.req.query('plan') ?? '';
    if (!p || !isPaid(to)) return notFound(c);
    return upgradePage(c, p, to);
  });

  r.post(`/business/billing/${ID}/upgrade`, biz, async (c) => {
    const p = await load(c);
    if (!p) return notFound(c);
    const body = await c.req.parseBody();
    const to = str(body, 'plan', 10);
    const agreed = Number(str(body, 'agreed', 12));
    if (!isPaid(to) || !Number.isSafeInteger(agreed)) return notFound(c);
    const step = await risky(c, `${baseOf(p.vendor.id)}/upgrade?plan=${to}`);
    if (step) return step;
    const res = await upgrade(c.var.deps, who(c), p.vendor.id, to, agreed);
    if (res.kind === 'price') return upgradePage(c, p, to, res.message);
    if (res.kind === 'refused') return main(c, p, { refused: res.message }, 409);
    return c.redirect(`${baseOf(p.vendor.id)}?done=${res.kind === 'done' ? 'upgraded' : res.kind === 'failed' ? 'declined' : 'waiting'}`, 303);
  });

  /** Moving down, the other billing period, or cancelling: what changes, a reason that is never needed, and confirm. */
  async function changePage(c: Ctx, p: Place, to: PlanId, interval: Interval | null, o: { reason?: string; note?: string; errors?: FieldError[]; refused?: string } = {}, status: 200 | 409 | 422 = 200) {
    const deps = c.var.deps;
    const sub = await subOf(deps.db, p.vendor.id);
    if (!sub || sub.status === 'free') return main(c, p, { refused: 'You’re on Free. There’s nothing to change.' }, 409);
    if (sub.status === 'past_due' && to !== 'free') return main(c, p, { refused: 'Pay the failed renewal first, or cancel.' }, 409);
    const now = deps.now();
    const at = sub.status === 'active' && sub.periodEnd! > now ? sub.periodEnd! : null;
    const from = limitsFor(sub.plan, limitsFrom(deps), now);
    const next = limitsFor(to, limitsFrom(deps), at ?? now);
    return render(
      c,
      { ...META, title: `${to === 'free' ? 'Cancel your paid plan' : `Move to the ${PLANS[to].name} plan`} | NaiView` },
      <ChangePage v={p.vendor} sub={sub} to={to} interval={interval} at={at} from={from} next={next} reason={o.reason ?? ''} note={o.note ?? ''} errors={o.errors ?? []} refused={o.refused} csrf={csrfToken(c)} />,
      status,
    );
  }

  r.get(`/business/billing/${ID}/change`, biz, async (c) => {
    const p = await load(c);
    const to = c.req.query('plan') ?? '';
    const interval = c.req.query('interval') ?? null;
    if (!p || !isPlan(to) || (to !== 'free' && !isInterval(interval ?? ''))) return notFound(c);
    return changePage(c, p, to, to === 'free' ? null : (interval as Interval));
  });

  r.post(`/business/billing/${ID}/change`, biz, async (c) => {
    const p = await load(c);
    if (!p) return notFound(c);
    const body = await c.req.parseBody();
    const to = str(body, 'plan', 10);
    const raw = str(body, 'interval', 10);
    if (!isPlan(to) || (to !== 'free' && !isInterval(raw))) return notFound(c);
    const interval = to === 'free' ? null : (raw as Interval);
    const reason = str(body, 'reason', 20);
    const note = tidyText(str(body, 'note', NOTE_MAX * 4));
    if (charCount(note) > NOTE_MAX) return changePage(c, p, to, interval, { reason, note, errors: [{ field: 'note', message: `Keep it to ${NOTE_MAX} characters.` }] }, 422);
    const res = await bookChange(c.var.deps, who(c), p.vendor.id, to, interval, { reason, note });
    if (res.kind === 'refused') return main(c, p, { refused: res.message }, 409);
    if (res.kind === 'invalid') return changePage(c, p, to, interval, { reason, note, errors: res.errors }, 422);
    return c.redirect(`${baseOf(p.vendor.id)}?done=${res.kind}`, 303);
  });

  r.post(`/business/billing/${ID}/undo`, biz, async (c) => {
    const p = await load(c);
    if (!p) return notFound(c);
    const res = await undoChange(c.var.deps, who(c), p.vendor.id);
    if (res.kind === 'refused') return main(c, p, { refused: res.message }, 409);
    return c.redirect(`${baseOf(p.vendor.id)}?done=undone`, 303);
  });

  r.get(`/business/billing/${ID}/invoices/:number{(NV|CN)-[0-9]{2}-[0-9]{2}-[0-9]{4,7}}`, biz, async (c) => {
    const p = await load(c);
    const number = numberFromSlug(c.req.param('number'));
    const inv = p && number ? await invoiceByNumber(c.var.deps.db, number) : null;
    if (!p || !inv || inv.vendorId !== p.vendor.id) return notFound(c);
    const now = inv.kind === 'invoice' ? await currentInvoice(c.var.deps.db, inv.paymentId) : null;
    return render(
      c,
      { ...META, title: `${inv.kind === 'credit_note' ? 'Credit note' : 'Invoice'} ${inv.number} | NaiView` },
      <InvoicePage v={p.vendor} i={inv} day={invoiceDay} replacedBy={now && now.id !== inv.id ? now.number : null} back={baseOf(p.vendor.id)} backLabel="Billing and invoices" />,
    );
  });

  r.post(`/business/billing/${ID}/refund`, biz, async (c) => {
    const p = await load(c);
    if (!p) return notFound(c);
    const body = await c.req.parseBody();
    const paymentId = str(body, 'payment', 40);
    const checked = checkRefundAsk({ reason: str(body, 'reason', 20), note: str(body, 'note', 2000) });
    const errors: FieldError[] = [...(UUID.test(paymentId) ? [] : [{ field: 'payment', message: 'Choose the invoice.' }]), ...(checked.ok ? [] : checked.errors)];
    if (errors.length || !checked.ok) return main(c, p, { errors }, 422);
    const res = await askRefund(c.var.deps, c.var.viewer!.id, p.vendor.id, paymentId, checked.reason, checked.note);
    if (res.kind === 'refused') return main(c, p, { refused: res.message }, 409);
    return c.redirect(`${baseOf(p.vendor.id)}?done=refund`, 303);
  });

  // ---- The payment company --------------------------------------------------------------------------------

  /** Signed events. No cookie is read and no CSRF token is sent: the signature is the only way in. */
  r.post('/payments/events/:provider{[a-z]{2,20}}', bodyLimit({ maxSize: 64 * 1024, onError: (c) => c.json({ error: { message: 'Too big.' } }, 413) }), async (c) => {
    const deps = c.var.deps;
    c.header('Cache-Control', 'no-store');
    const provider = deps.payments;
    if (!provider || provider.id !== c.req.param('provider')) return c.json({ error: { message: 'No such payment company.' } }, 404);
    if (!(await hitLimit(deps.db, `payment-events:${ipPrefix(clientIp(c))}`, 600, 60, deps.now())).ok) return c.json({ error: { message: 'Too many events. Send them again later.' } }, 429);
    const e = await provider.readEvent((n) => c.req.header(n), await c.req.text(), deps.now());
    if (!e) return c.json({ error: { message: 'The signature is missing, wrong or too old.' } }, 400);
    // Without our invoice details nothing can be invoiced: the company sends it again later.
    if (!selling(deps)) return c.json({ error: { message: 'Not taking events yet.' } }, 503);
    return c.json({ ok: true, result: await applyEvent(deps, e) });
  });

  /** The test company's page. It exists only when the test company is the one set up, which production refuses. */
  const testOf = (deps: Deps) => (deps.payments instanceof TestPayments ? deps.payments : null);

  r.get('/test-payments/:id{[A-Za-z0-9_-]{20}}', (c) => {
    const t = testOf(c.var.deps);
    const ask = t?.asks.get(c.req.param('id'));
    if (!ask) return notFound(c);
    return render(c, { robots: 'noindex, nofollow', title: 'Test payment page: no money moves | NaiView' }, <TestPayPage id={c.req.param('id')} amount={ask.amountCents ? money(ask.amountCents) : 'Saves a way to pay. Nothing is charged.'} description={ask.description} csrf={csrfToken(c)} />);
  });

  r.post('/test-payments/:id{[A-Za-z0-9_-]{20}}', async (c) => {
    const deps = c.var.deps;
    const t = testOf(deps);
    const ask = t?.asks.get(c.req.param('id'));
    if (!t || !ask) return notFound(c);
    const outcome = str(await c.req.parseBody(), 'outcome', 10) as TestOutcome;
    if (!['pay', 'pay_once', 'decline'].includes(outcome)) return notFound(c);
    const e = t.finish(c.req.param('id'), outcome);
    if (e && selling(deps)) await applyEvent(deps, e);
    return c.redirect(new URL(ask.returnUrl).pathname + new URL(ask.returnUrl).search, 303);
  });

  return r;
}
