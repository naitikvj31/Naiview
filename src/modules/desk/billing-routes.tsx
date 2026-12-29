/** Billing in USD (Z06) and refund decisions (section 41). Admins only: people who decide reviews never see who pays. */
import { Hono } from 'hono';
import { type FieldError, str } from '../../platform/forms';
import type { AppEnv, Ctx } from '../../platform/http/context';
import { csrfToken } from '../../platform/http/middleware';
import { charCount, tidyText } from '../../platform/text';
import { localDay, TEAM_ZONE } from '../../platform/zone';
import { renderDesk } from '../../views/desk';
import { notFound } from '../../views/errors';
import {
  approveRefund, canCorrect, correctInvoice, currentInvoice, type Decision, declineRefund, deskBilling, invoiceByNumber, invoiceDay, InvoicePage, latestRate, numberFromSlug, readCents, readRate, refundCase, secondRefund, selling, sendBackRefund, setRate,
} from '../billing';
import { namesOf, requireStaff } from '../staff';
import { vendorNames } from '../vendors';
import { BillingDeskPage, DeskInvoiceTools, deskInvoicePath, RefundDeskPage } from './billing-views';
import { BILLING_DESK, shell } from './shell';

const REF = ':ref{RF-[0-9A-Z]{6}}';
const NUMBER = ':number{(NV|CN)-[0-9]{2}-[0-9]{2}-[0-9]{4,7}}';

const DONE: Record<string, { text: string; ok: boolean }> = {
  sent: { text: 'Approved. The refund went to the payment company; the business gets an email when it arrives.', ok: true },
  waiting: { text: 'Approved. It’s over the limit for one person, so another admin agrees before the money goes.', ok: true },
  same: { text: 'You approved this one, so another admin must agree.', ok: false },
  gone: { text: 'Someone already decided this one.', ok: false },
  closed: { text: 'No payment company is set up, so no refund can be sent.', ok: false },
  declined: { text: 'Declined. The business got an email with your reason.', ok: true },
  back: { text: 'Sent back. Approve it again with another amount.', ok: true },
};

const FLASH: Record<string, string> = { rate: 'Rate saved. Invoices issued from now on use it.', corrected: 'Done. The credit note and the corrected invoice are issued, and the business got an email.' };

export function billingDeskRoutes() {
  const r = new Hono<AppEnv>();
  const only = requireStaff(BILLING_DESK);
  const me = (c: Ctx) => c.var.staff!.memberId;

  async function page(c: Ctx, o: { rateError?: string } = {}, status: 200 | 422 = 200) {
    const deps = c.var.deps;
    const [b, rate] = await Promise.all([deskBilling(deps.db, deps.now()), latestRate(deps.db)]);
    const names = await vendorNames(deps.db, [...b.subs.map((s) => s.vendorId), ...b.refunds.map((x) => x.vendorId)]);
    return renderDesk(
      c,
      'Billing in USD',
      <BillingDeskPage b={b} names={names} open={!!selling(deps)} rate={rate} today={localDay(deps.now(), TEAM_ZONE)} flash={FLASH[c.req.query('done') ?? '']} rateError={o.rateError} csrf={csrfToken(c)} />,
      { shell: await shell(c, '/billing'), status },
    );
  }

  r.get('/billing', only, (c) => page(c));

  r.post('/billing/rates', only, async (c) => {
    const body = await c.req.parseBody();
    const day = str(body, 'day', 10);
    const rate = readRate(str(body, 'rate', 12));
    const today = localDay(c.var.deps.now(), TEAM_ZONE);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || Number.isNaN(Date.parse(day)) || day > today) return page(c, { rateError: 'Enter a day up to today, as YYYY-MM-DD.' }, 422);
    if (rate === null) return page(c, { rateError: 'Enter the rate in rupees, such as 84.2015.' }, 422);
    await setRate(c.var.deps, me(c), day, rate);
    return c.redirect('/billing?done=rate', 303);
  });

  async function refundPage(c: Ctx, o: { errors?: FieldError[]; amount?: string; answer?: string } = {}, status: 200 | 422 = 200) {
    const deps = c.var.deps;
    const found = await refundCase(deps.db, c.req.param('ref') ?? '');
    if (!found) return notFound(c);
    const [names, business] = await Promise.all([namesOf(deps, [found.r.decidedBy, found.r.secondBy].filter((x): x is string => !!x)), vendorNames(deps.db, [found.r.vendorId])]);
    const who = (id: string | null) => (id ? (id === me(c) ? 'You' : (names.get(id) ?? 'A former colleague')) : null);
    return renderDesk(
      c,
      `Refund ${found.r.ref}`,
      <RefundDeskPage
        c={found}
        business={business.get(found.r.vendorId) ?? 'A business'}
        me={me(c)}
        firstBy={who(found.r.decidedBy)}
        secondBy={who(found.r.secondBy)}
        flash={DONE[c.req.query('done') ?? '']}
        errors={o.errors ?? []}
        amount={o.amount ?? ''}
        answer={o.answer ?? ''}
        csrf={csrfToken(c)}
      />,
      { shell: await shell(c, '/billing'), status },
    );
  }

  const after = (c: Ctx, d: Decision) => (typeof d === 'object' ? refundPage(c, { errors: [{ field: 'amount', message: d.error }] }, 422) : c.redirect(`/billing/refunds/${c.req.param('ref')}?done=${d}`, 303));

  r.get(`/billing/refunds/${REF}`, only, (c) => refundPage(c));

  r.post(`/billing/refunds/${REF}/approve`, only, async (c) => {
    const raw = str(await c.req.parseBody(), 'amount', 20);
    const cents = readCents(raw);
    if (cents === null) return refundPage(c, { errors: [{ field: 'amount', message: 'Enter the amount in US dollars, such as 120.50.' }], amount: raw }, 422);
    return after(c, await approveRefund(c.var.deps, me(c), c.req.param('ref'), cents));
  });

  r.post(`/billing/refunds/${REF}/second`, only, async (c) => after(c, await secondRefund(c.var.deps, me(c), c.req.param('ref'))));
  r.post(`/billing/refunds/${REF}/back`, only, async (c) => after(c, await sendBackRefund(c.var.deps, me(c), c.req.param('ref'))));

  r.post(`/billing/refunds/${REF}/decline`, only, async (c) => {
    const answer = tidyText(str(await c.req.parseBody(), 'answer', 2000));
    if (charCount(answer) < 20 || charCount(answer) > 500) return refundPage(c, { errors: [{ field: 'answer', message: 'Write 20 to 500 characters: the business reads them.' }], answer }, 422);
    const d = await declineRefund(c.var.deps, me(c), c.req.param('ref'), answer);
    return typeof d === 'object' ? refundPage(c, { errors: [{ field: 'answer', message: d.error }], answer }, 422) : c.redirect(`/billing/refunds/${c.req.param('ref')}?done=${d}`, 303);
  });

  async function invoicePage(c: Ctx, error?: string) {
    const deps = c.var.deps;
    const number = numberFromSlug(c.req.param('number') ?? '');
    const inv = number ? await invoiceByNumber(deps.db, number) : null;
    if (!inv) return notFound(c);
    const now = inv.kind === 'invoice' ? await currentInvoice(deps.db, inv.paymentId) : null;
    const names = await vendorNames(deps.db, [inv.vendorId]);
    const v = { id: inv.vendorId, name: names.get(inv.vendorId) ?? 'A business' };
    return renderDesk(
      c,
      `${inv.kind === 'credit_note' ? 'Credit note' : 'Invoice'} ${inv.number}`,
      <>
        <DeskInvoiceTools number={inv.number} canCorrect={!!selling(deps) && (await canCorrect(deps.db, inv))} error={error} csrf={csrfToken(c)} />
        <InvoicePage v={v} i={inv} day={invoiceDay} replacedBy={now && now.id !== inv.id ? now.number : null} back="/billing" backLabel="Billing in USD" />
      </>,
      { shell: await shell(c, '/billing'), status: error ? 422 : 200 },
    );
  }

  r.get(`/billing/invoices/${NUMBER}`, only, (c) => invoicePage(c));

  r.post(`/billing/invoices/${NUMBER}/correct`, only, async (c) => {
    const number = numberFromSlug(c.req.param('number'));
    if (!number) return notFound(c);
    const res = await correctInvoice(c.var.deps, me(c), number);
    if (res.kind === 'refused') return invoicePage(c, res.message);
    return c.redirect(`${deskInvoicePath(res.number)}?done=corrected`, 303);
  });

  return r;
}
