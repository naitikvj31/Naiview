/** Billing in USD (Z06): plans, failed payments, refunds to decide, and the rupee rate. Admins only (section 6). */
import type { FieldError } from '../../platform/forms';
import { formatDate, formatMoment, num, plural } from '../../platform/text';
import { Alert, Button, Card, Chip, CsrfField, errFor, KeyValue, LinkButton, Stat, TextArea, TextField } from '../../views/ui';
import { BILLING, type DeskBilling, type Invoice, money, numberSlug, PLAN_IDS, PLANS, priceOf, type RefundCase } from '../billing';

const REASON: Record<string, string> = { price: 'Too expensive', feature: 'Missing a feature', reviews: 'Not getting enough reviews', moving: 'Moving to another tool', short: 'Only needed it for a while', other: 'Something else' };
const REFUND_STATE: Record<string, { label: string; tone: 'blue' | 'warn' | 'ok' | 'bad' }> = {
  asked: { label: 'To decide', tone: 'blue' },
  waiting: { label: 'Needs a second person', tone: 'warn' },
  sent: { label: 'Sent to the payment company', tone: 'warn' },
  paid: { label: 'Refunded', tone: 'ok' },
  declined: { label: 'Declined', tone: 'bad' },
};
const WHY: Record<string, string> = { twice: 'Charged twice', after_cancel: 'Charged after cancelling', other: 'Something else' };

export const deskInvoicePath = (number: string) => `/billing/invoices/${numberSlug(number)}`;

const amount = (i: Pick<Invoice, 'netCents' | 'totalCents'>) => (i.totalCents === i.netCents ? `${money(i.totalCents)}, no Indian GST` : `${money(i.netCents)} + ${money(i.totalCents - i.netCents)} GST = ${money(i.totalCents)}`);

export function BillingDeskPage(props: { b: DeskBilling; names: Map<string, string>; open: boolean; rate: { day: string; rateE4: number } | null; today: string; flash?: string; rateError?: string; csrf: string }) {
  const { b, names } = props;
  const name = (id: string) => names.get(id) ?? 'A business';
  const counts = new Map<string, number>();
  for (const s of b.subs) counts.set(s.plan, (counts.get(s.plan) ?? 0) + 1);
  const failedCents = b.failed.reduce((n, s) => n + priceOf(s.plan, s.interval!), 0);
  const toDecide = b.refunds.filter((r) => r.status === 'asked' || r.status === 'waiting' || r.status === 'sent');
  return (
    <>
      <section class="stack stack-sm">
        <h1 class="h1">Billing in USD</h1>
        <p class="lead">Plans, invoices and refunds. Everything in US dollars.</p>
      </section>
      {props.flash ? (
        <Alert tone="ok" role="status">
          {props.flash}
        </Alert>
      ) : null}
      {!props.open ? <Alert tone="info">Paid plans can’t be bought yet: no payment company is set up, or NaiView’s invoice details aren’t. Every business is on Free.</Alert> : null}
      <div class="desk-stats">
        <Stat label="Monthly revenue" value={money(b.monthCents)} note="Paid plans, yearly ones spread over 12 months, before GST" />
        <Stat label="Paying businesses" value={b.subs.length} note={`${b.subs.filter((s) => s.nextPlan === 'free').length} cancelling at the period’s end`} />
        <Stat label="Failed payments" value={b.failed.length} note={`${money(failedCents)} being tried again, before GST`} />
        <Stat label="Refunds this month" value={money(b.refunded.cents)} note={plural(b.refunded.n, 'refund')} />
      </div>
      <Card class="stack">
        <h2 class="h2">Plans</h2>
        <div class="tbl-wrap">
          <table class="tbl tbl-cards">
            <thead>
              <tr>
                <th scope="col">Plan</th>
                <th scope="col">Price a month</th>
                <th scope="col">Businesses</th>
                <th scope="col">Monthly revenue</th>
              </tr>
            </thead>
            <tbody>
              {PLAN_IDS.filter((p) => p !== 'free').map((p) => {
                const subs = b.subs.filter((s) => s.plan === p);
                const cents = subs.reduce((n, s) => n + (s.interval === 'year' ? Math.round(priceOf(p, 'year') / 12) : priceOf(p, 'month')), 0);
                return (
                  <tr>
                    <th scope="row">{PLANS[p].name}</th>
                    <td data-label="Price a month">{money(PLANS[p].monthCents)}</td>
                    <td data-label="Businesses">{num(subs.length)}</td>
                    <td data-label="Monthly revenue">{money(cents)}</td>
                  </tr>
                );
              })}
              <tr>
                <th scope="row">Total</th>
                <td data-label="Price a month">—</td>
                <td data-label="Businesses">{num(b.subs.length)}</td>
                <td data-label="Monthly revenue">{money(b.monthCents)}</td>
              </tr>
            </tbody>
          </table>
        </div>
        <p class="small">Businesses on Free aren’t counted.</p>
      </Card>

      <Card class="stack">
        <h2 class="h2">Refunds</h2>
        {toDecide.length ? (
          <ul class="stack">
            {toDecide.map((r) => (
              <li class="row row-between">
                <span class="stack stack-xs">
                  <span class="row row-sm">
                    <span class="strong">{r.ref}</span> <Chip tone={REFUND_STATE[r.status]!.tone}>{REFUND_STATE[r.status]!.label}</Chip>
                  </span>
                  <span>
                    {name(r.vendorId)} · {money(r.amountCents)} · {WHY[r.reason]}
                  </span>
                  <span class="small">Asked {formatMoment(r.createdAt)}</span>
                </span>
                <LinkButton href={`/billing/refunds/${r.ref}`} size="sm" label={`Open ${r.ref}`}>
                  Open
                </LinkButton>
              </li>
            ))}
          </ul>
        ) : (
          <p class="p">No refund waits for a decision.</p>
        )}
        <p class="small">
          Anyone here decides a refund up to {money(BILLING.aloneCents)} for a payment in all. Above that, a second admin agrees before the money goes. The database refuses it otherwise.
        </p>
      </Card>

      <Card class="stack">
        <h2 class="h2">Failed payments</h2>
        {b.failed.length ? (
          <ul class="stack stack-sm">
            {b.failed.map((s) => (
              <li>
                <span class="strong">{name(s.vendorId)}</span> · {PLANS[s.plan].name} · failed {formatDate(s.failedAt!)} · moves to Free on {formatDate(s.graceEndsAt!)} · {plural(s.tries, 'try', 'tries')} since
              </li>
            ))}
          </ul>
        ) : (
          <p class="p">No renewal is failing.</p>
        )}
      </Card>

      <Card class="stack">
        <h2 class="h2">Recent invoices</h2>
        {b.invoices.length ? (
          <div class="tbl-wrap">
            <table class="tbl tbl-cards">
              <thead>
                <tr>
                  <th scope="col">Invoice</th>
                  <th scope="col">Business</th>
                  <th scope="col">Amount</th>
                  <th scope="col">Date</th>
                </tr>
              </thead>
              <tbody>
                {b.invoices.map((i) => (
                  <tr>
                    <th scope="row">
                      <a href={deskInvoicePath(i.number)}>{i.number}</a>
                    </th>
                    <td data-label="Business">
                      {i.doc.buyer.legalName} ({i.doc.buyer.country === 'IN' ? 'India' : i.doc.buyer.country})
                    </td>
                    <td data-label="Amount">{i.kind === 'credit_note' ? `Credit note: −${money(i.totalCents)}` : amount(i)}</td>
                    <td data-label="Date">{formatDate(i.issuedAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p class="p">No invoices yet.</p>
        )}
      </Card>

      {b.events.length ? (
        <Card class="stack">
          <h2 class="h2">Payment events to check</h2>
          <p class="small">The amount or the request didn’t match ours, so nothing changed. Check them with the payment company.</p>
          <ul class="stack stack-sm">
            {b.events.map((e) => (
              <li>
                {e.kind} · <code>{e.key}</code> · {formatMoment(e.at)}
              </li>
            ))}
          </ul>
        </Card>
      ) : null}

      <Card class="stack">
        <h2 class="h2">Rupee rate</h2>
        <p class="p">
          {props.rate ? `${props.rate.day}: ₹${(props.rate.rateE4 / 10_000).toFixed(4)} for a US dollar.` : 'No rate is set, so GST invoices leave the rupee value out.'} GST invoices show the rupee value at the RBI reference rate of their day, or of
          the last {BILLING.rateDays} days.
        </p>
        <form method="post" action="/billing/rates" class="stack stack-sm" novalidate>
          <CsrfField token={props.csrf} />
          <TextField id="day" label="Day" hint="YYYY-MM-DD, India time." value={props.today} maxlength={10} autocomplete="off" />
          <TextField id="rate" label="RBI reference rate" hint="Rupees for one US dollar, such as 84.2015." error={props.rateError} maxlength={9} inputmode="decimal" autocomplete="off" />
          <div>
            <Button kind="secondary">Save the rate</Button>
          </div>
        </form>
      </Card>

      {b.reasons.length ? (
        <Card class="stack">
          <h2 class="h2">Why businesses move down or stop</h2>
          <ul class="stack stack-sm">
            {b.reasons.map((r) => (
              <li>
                {PLANS[r.fromPlan].name} to {PLANS[r.toPlan].name}: {REASON[r.reason] ?? r.reason}
                {r.note ? ` · “${r.note}”` : ''} <span class="small">{formatDate(r.at)}</span>
              </li>
            ))}
          </ul>
          <p class="small">Kept for a year.</p>
        </Card>
      ) : null}

      <Card class="stack stack-sm">
        <h2 class="h2">Currency rules</h2>
        <ul class="checklist">
          <li>Every price, invoice and refund is in US dollars, in whole cents.</li>
          <li>Indian businesses with a GSTIN pay 18% GST: CGST and SGST in NaiView’s state, IGST in another. The GST invoice also shows the rupee value when a rate is set.</li>
          <li>Businesses outside India pay no Indian GST (export of services; confirm the paperwork with the accountant).</li>
          <li>A failed renewal is tried again {BILLING.retryDays.length} times over {BILLING.graceDays} days. Paid tools stay on until then.</li>
          <li>Refunds over {money(BILLING.aloneCents)} for a payment need a second admin.</li>
          <li>A plan never changes ratings, ranking, review checks or badges.</li>
        </ul>
      </Card>
    </>
  );
}

export function RefundDeskPage(props: { c: RefundCase; business: string; me: string; firstBy: string | null; secondBy: string | null; flash?: { text: string; ok: boolean }; errors: FieldError[]; amount: string; answer: string; csrf: string }) {
  const { r, p, invoice } = props.c;
  const left = p.totalCents - p.refundedCents;
  const mine = r.decidedBy === props.me;
  return (
    <>
      <section class="stack stack-sm">
        <p class="small">
          <a href="/billing">← Billing in USD</a>
        </p>
        <h1 class="h1">Refund {r.ref}</h1>
        <p class="lead">
          {props.business} · {WHY[r.reason]} <Chip tone={REFUND_STATE[r.status]!.tone}>{REFUND_STATE[r.status]!.label}</Chip>
        </p>
      </section>
      {props.flash ? (
        <Alert tone={props.flash.ok ? 'ok' : 'bad'} role={props.flash.ok ? 'status' : 'alert'}>
          {props.flash.text}
        </Alert>
      ) : null}
      <Card class="stack">
        <KeyValue
          rows={[
            ['Invoice', invoice ? <a href={deskInvoicePath(invoice.number)}>{invoice.number}</a> : 'None'],
            ['Paid', `${money(p.totalCents)} on ${formatDate(p.settledAt!)}${p.methodLabel ? `, ${p.methodLabel}` : ''}`],
            ['Already refunded', money(p.refundedCents - (r.status === 'sent' ? r.amountCents : 0))],
            ['Asked for', money(r.amountCents)],
            ['Their words', r.note ?? 'None'],
            ...(p.extra ? [['Note', 'This payment came in twice, so it must go back.'] as [string, string]] : []),
            ...(props.firstBy ? [['First approval', props.firstBy] as [string, string]] : []),
            ...(props.secondBy ? [['Second approval', props.secondBy] as [string, string]] : []),
            ...(r.answer ? [['Answer', r.answer] as [string, string]] : []),
            ...(r.failedAt ? [['Last try failed', formatMoment(r.failedAt)] as [string, string]] : []),
          ]}
        />
      </Card>
      {r.status === 'asked' ? (
        <Card class="stack">
          <h2 class="h2">Approve</h2>
          <form method="post" action={`/billing/refunds/${r.ref}/approve`} class="stack stack-sm" novalidate>
            <CsrfField token={props.csrf} />
            <TextField id="amount" label="Amount to refund" hint={`Up to ${money(left)}. Over ${money(BILLING.aloneCents)} for this payment in all, a second admin agrees first.`} value={props.amount || (left / 100).toFixed(2)} error={errFor(props.errors, 'amount')} inputmode="decimal" maxlength={12} autocomplete="off" />
            <div>
              <Button>Approve the refund</Button>
            </div>
          </form>
        </Card>
      ) : null}
      {r.status === 'waiting' ? (
        <Card class="stack">
          <h2 class="h2">Second approval</h2>
          {mine ? (
            <p class="p">You approved this one, so another admin must agree.</p>
          ) : (
            <form method="post" action={`/billing/refunds/${r.ref}/second`} class="row">
              <CsrfField token={props.csrf} />
              <Button>Agree and send {money(r.amountCents)}</Button>
            </form>
          )}
          <form method="post" action={`/billing/refunds/${r.ref}/back`} class="row">
            <CsrfField token={props.csrf} />
            <Button kind="secondary">Send back for another amount</Button>
          </form>
        </Card>
      ) : null}
      {(r.status === 'asked' || r.status === 'waiting') && !p.extra ? (
        <Card class="stack">
          <h2 class="h2">Decline</h2>
          <form method="post" action={`/billing/refunds/${r.ref}/decline`} class="stack stack-sm" novalidate>
            <CsrfField token={props.csrf} />
            <TextArea id="answer" label="Why, in words the business reads" hint="20 to 500 characters. It goes to them by email." value={props.answer} error={errFor(props.errors, 'answer')} maxlength={500} rows={3} />
            <div>
              <Button kind="danger">Decline the refund</Button>
            </div>
          </form>
        </Card>
      ) : null}
    </>
  );
}

export function DeskInvoiceTools(props: { number: string; canCorrect: boolean; error?: string; csrf: string }) {
  if (!props.canCorrect) return null;
  return (
    <Card class="stack stack-sm no-print">
      <h2 class="h2">Correct the details</h2>
      <p class="p">When the business has fixed its GSTIN, name or address, this issues a credit note for the whole invoice and a new one with the details as they are now. No money moves.</p>
      {props.error ? (
        <Alert tone="bad" role="alert">
          {props.error}
        </Alert>
      ) : null}
      <form method="post" action={`${deskInvoicePath(props.number)}/correct`} class="row">
        <CsrfField token={props.csrf} />
        <Button kind="secondary">Issue a credit note and a corrected invoice</Button>
      </form>
    </Card>
  );
}
