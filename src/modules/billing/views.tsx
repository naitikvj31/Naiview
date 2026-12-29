/** Billing and invoices (M01), checkout (S02), the pages a change asks on first, and the printable invoice. */
import type { FieldError } from '../../platform/forms';
import { formatDate, num, plural } from '../../platform/text';
import { Alert, Button, Card, Checkbox, Chip, Crumbs, CsrfField, ErrorSummary, errFor, KeyValue, LinkButton, RadioList, SelectField, TextArea, TextField } from '../../views/ui';
import type { UpgradeQuote } from './actions';
import {
  type Amounts, BILLING, COUNTRIES, countryName, type DetailsForm, failText, LEAVE_REASONS, LIMIT_LABEL, type Limits, money, NOTE_MAX, numberSlug, per, PLANS, rank, REFUND_REASON, rateText, rupees, STATES, taxOf,
} from './domain';
import { GST_STATES } from '../../platform/gstin';
import type { Invoice } from './invoices';
import type { Refund } from './refunds';
import type { Payment, Sub } from './store';
import { type Interval, PLAN_IDS, type PlanId } from './tables';

export const baseOf = (vendorId: string) => `/business/billing/${vendorId}`;
export const invoicePath = (vendorId: string, number: string) => `${baseOf(vendorId)}/invoices/${numberSlug(number)}`;

const whole = (cents: number) => `$${num(Math.round(cents / 100))}`;
const priceLine = (plan: PlanId, interval: Interval) => `${whole(PLANS[plan].monthCents * (interval === 'year' ? 10 : 1))} ${per(interval)}`;
const billed = (i: Interval) => (i === 'year' ? 'yearly' : 'monthly');

/** Amount, GST and total, or the total alone when no GST is due. */
function amountRows(a: Amounts, last: string): [string, string][] {
  if (!taxOf(a)) return [[last, money(a.totalCents)]];
  return [['Amount', money(a.netCents)], ['GST (18%)', money(taxOf(a))], [last, money(a.totalCents)]];
}

export function NotOpen() {
  return (
    <Alert tone="info" title="Paid plans can’t be bought yet">
      <p>No payment company is set up yet, so every business is on Free, with the limits below. Nothing is charged.</p>
    </Alert>
  );
}

function Top(props: { v: { id: string; name: string }; title: string; sub: string; crumb?: string }) {
  return (
    <>
      <Crumbs items={[{ name: 'Your listings', href: '/business' }, ...(props.crumb ? [{ name: 'Billing', href: baseOf(props.v.id) }, { name: props.crumb }] : [{ name: 'Billing' }])]} />
      <div class="stack stack-sm">
        <h1 class="h1">{props.title}</h1>
        <p class="sub">{props.sub}</p>
      </div>
    </>
  );
}

function Notes(props: { flash?: string; refused?: string; errors?: FieldError[] }) {
  return (
    <>
      {props.flash ? (
        <Alert tone="ok" role="status">
          {props.flash}
        </Alert>
      ) : null}
      {props.refused ? (
        <Alert tone="bad" role="alert">
          {props.refused}
        </Alert>
      ) : null}
      <ErrorSummary errors={props.errors ?? []} />
    </>
  );
}

export function ChooserPage(props: { teams: { id: string; name: string }[] }) {
  return (
    <div class="wrap">
      <h1 class="h1">Billing and invoices</h1>
      <div class="cards">
        {props.teams.map((t) => (
          <Card>
            <span class="strong">{t.name}</span>
            <LinkButton href={baseOf(t.id)} size="sm">
              Open billing<span class="visually-hidden"> for {t.name}</span>
            </LinkButton>
          </Card>
        ))}
      </div>
    </div>
  );
}

export function DetailsFields(props: { form: DetailsForm; errors: FieldError[] }) {
  const f = props.form;
  const e = (k: string) => errFor(props.errors, k);
  return (
    <>
      <TextField id="legalName" label="Legal name" hint="As on your GST certificate or company papers." value={f.legalName} error={e('legalName')} maxlength={100} autocomplete="organization" />
      <TextField id="address" label="Address" hint="One line, as it goes on the invoice." value={f.address} error={e('address')} maxlength={200} autocomplete="street-address" />
      <SelectField id="country" label="Country" options={COUNTRIES} value={f.country || 'IN'} error={e('country')} />
      <SelectField id="state" label="State" hint="In India only. It decides which GST applies." options={STATES} value={f.state} placeholder="Choose…" optional error={e('state')} />
      <TextField id="gstin" label="GSTIN" hint="15 characters. Leave it empty if you have none: no GST is added then." value={f.gstin} error={e('gstin')} maxlength={20} autocomplete="off" optional />
      <TextField id="email" label="Invoice email" hint="Invoices and receipts go here too." value={f.email} error={e('email')} type="email" maxlength={254} autocomplete="email" />
    </>
  );
}

export interface BillingProps {
  v: { id: string; name: string };
  open: boolean;
  sub: Sub | null;
  limits: Record<PlanId, Limits>;
  /** What the next renewal costs, with tax, when there is one. */
  renewal: Amounts | null;
  /** The renewal that failed, while the business is in its 7 days. */
  failed: Payment | null;
  /** A charge still waiting for the payment company's answer. */
  taking: boolean;
  tries: Date[];
  hasDetails: boolean;
  form: DetailsForm;
  invoices: Invoice[];
  /** Payments within 60 days with something left to refund, by their invoice number. */
  refundable: { payment: Payment; number: string }[];
  refunds: Refund[];
  interval: Interval;
  csrf: string;
  flash?: string;
  refused?: string;
  errors?: FieldError[];
}

const REFUND_STATE: Record<Refund['status'], { label: string; tone: 'ok' | 'warn' | 'bad' | 'neutral' | 'blue' }> = {
  asked: { label: 'Asked', tone: 'blue' },
  waiting: { label: 'Being checked', tone: 'blue' },
  sent: { label: 'On its way', tone: 'warn' },
  paid: { label: 'Refunded', tone: 'ok' },
  declined: { label: 'Declined', tone: 'bad' },
};

function PlanList(props: BillingProps) {
  const { sub, v, interval } = props;
  const status = sub?.status ?? 'free';
  const other: Interval = interval === 'year' ? 'month' : 'year';
  return (
    <Card label="Change plan">
      <div class="row row-between">
        <h2 class="h2">{status === 'free' ? 'Choose a plan' : 'Change plan'}</h2>
        <a href={`${baseOf(v.id)}?interval=${other}#plans`} class="small">
          {other === 'year' ? 'Show yearly prices: 12 months for the price of 10' : 'Show monthly prices'}
        </a>
      </div>
      <ul class="stack" id="plans">
        {PLAN_IDS.map((p) => {
          const lim = props.limits[p];
          const mine = sub && sub.plan === p && (p === 'free' || sub.interval === interval);
          let action = null;
          if (mine) action = <Chip tone="teal">Your plan</Chip>;
          else if (p === 'free') {
            if (status === 'active' && sub?.nextPlan !== 'free') action = <LinkButton href={`${baseOf(v.id)}/change?plan=free`} kind="secondary" size="sm">Cancel plan</LinkButton>;
          } else if (!props.open) action = <Chip tone="neutral">Not open yet</Chip>;
          else if (status === 'free') action = <LinkButton href={`${baseOf(v.id)}/checkout?plan=${p}&interval=${interval}`} size="sm">Choose {PLANS[p].name}</LinkButton>;
          else if (status === 'active' && sub && rank(p) > rank(sub.plan) && interval === sub.interval) action = <LinkButton href={`${baseOf(v.id)}/upgrade?plan=${p}`} size="sm">Upgrade to {PLANS[p].name}</LinkButton>;
          else if (status === 'active' && !(sub?.nextPlan === p && sub.nextInterval === interval)) {
            action = (
              <LinkButton href={`${baseOf(v.id)}/change?plan=${p}&interval=${interval}`} kind="secondary" size="sm">
                Move to {PLANS[p].name}
                {sub?.plan === p ? `, billed ${billed(interval)}` : ''}
              </LinkButton>
            );
          }
          return (
            <li class="row row-between">
              <span class="stack stack-xs">
                <span class="strong">
                  {PLANS[p].name} · {p === 'free' ? '$0' : priceLine(p, interval)}
                </span>
                <span class="small">{LIMIT_LABEL.map(([k, label]) => `${label}: ${num(lim[k])}`).join(' · ')}</span>
              </span>
              {action}
            </li>
          );
        })}
      </ul>
      <p class="small">Prices in US dollars, before GST. A plan adds tools and limits. It never changes a rating, a rank, a badge or how reviews are checked.</p>
    </Card>
  );
}

export function BillingPage(props: BillingProps) {
  const { v, sub, failed } = props;
  const status = sub?.status ?? 'free';
  const base = baseOf(v.id);
  const plan = sub?.plan ?? 'free';
  return (
    <div class="wrap">
      <Top v={v} title="Billing and invoices" sub={`Plan, payment method, GST details, invoices and refunds for ${v.name}. Prices in US dollars.`} />
      <Notes flash={props.flash} refused={props.refused} errors={props.errors} />
      {!props.open ? <NotOpen /> : null}
      {status === 'past_due' && sub ? (
        <Alert tone="bad" role="alert" title={`We couldn’t take ${money(failed?.totalCents ?? props.renewal?.totalCents ?? 0)} on ${formatDate(sub.failedAt!)}`}>
          <p>
            {failText(failed?.failReason ?? null)}.{' '}
            {props.tries.length ? `We try again on ${props.tries.map((d) => formatDate(d)).join(', ').replace(/, ([^,]*)$/, ' and $1')}. ` : ''}
            Your plan keeps working until {formatDate(sub.graceEndsAt!)}; after that it moves to Free. Your reviews, earned badges and data stay.
          </p>
          {props.open && !props.taking ? (
            <form method="post" action={`${base}/pay`} class="row">
              <CsrfField token={props.csrf} />
              <Button>Pay {money(failed?.totalCents ?? props.renewal?.totalCents ?? 0)} now</Button>
              <span class="small">Opens the payment company’s page, where you can use another card or UPI.</span>
            </form>
          ) : null}
        </Alert>
      ) : null}
      {props.taking ? <Alert tone="info">A payment is being taken. This page shows the answer when the payment company sends it.</Alert> : null}
      <div class="two-col">
        <div class="main">
          <Card label="Your plan">
            <p class="small">Your plan</p>
            <h2 class="h2">
              {PLANS[plan].name}
              {sub?.interval ? ` · ${priceLine(plan, sub.interval)}` : ''}{' '}
              {status === 'active' ? <Chip tone="ok">Paid</Chip> : status === 'past_due' ? <Chip tone="bad">Payment failed</Chip> : null}
            </h2>
            {status === 'free' ? (
              <p class="p">Free has no end date and nothing to pay. Your page, reviews, replies and badges are the same on every plan.</p>
            ) : (
              <KeyValue
                rows={[
                  ...(sub?.nextPlan
                    ? [[sub.nextPlan === 'free' ? 'Ends on' : 'Changes on', `${formatDate(sub.periodEnd!)}: ${sub.nextPlan === 'free' ? 'moves to Free' : `moves to ${PLANS[sub.nextPlan].name}, billed ${billed(sub.nextInterval!)}`}`] as [string, string]]
                    : status === 'active' && props.renewal
                      ? [['Renews on', `${formatDate(sub!.periodEnd!)}, ${money(props.renewal.totalCents)}${taxOf(props.renewal) ? ` with ${money(taxOf(props.renewal))} GST` : ''}`] as [string, string]]
                      : []),
                  ['Billed', sub?.interval ? billed(sub.interval) : ''],
                  ['Main payment method', sub?.methodLabel ? `${sub.methodLabel}${sub.methodExpires ? `, until ${sub.methodExpires.slice(5)}/${sub.methodExpires.slice(2, 4)}` : ''}` : 'None saved'],
                ]}
              />
            )}
            {sub?.nextPlan && status === 'active' ? (
              <form method="post" action={`${base}/undo`} class="row">
                <CsrfField token={props.csrf} />
                <Button kind="secondary">Undo the change</Button>
                <span class="small">You keep {PLANS[plan].name} after {formatDate(sub.periodEnd!)}.</span>
              </form>
            ) : null}
          </Card>

          <PlanList {...props} />

          {status === 'active' && props.open ? (
            <Card label="Payment method">
              <h2 class="h2">Payment method</h2>
              <p class="p">{sub?.methodLabel ? `${sub.methodLabel} pays for each renewal.` : 'No way to pay is saved.'}</p>
              <form method="post" action={`${base}/method`} class="stack stack-sm">
                <CsrfField token={props.csrf} />
                <div>
                  <Button kind="secondary">Change payment method</Button>
                </div>
              </form>
              <p class="small">Card and UPI details go straight to the payment company’s page. NaiView never sees or stores the number, the security code or your UPI ID. Changing it asks you to confirm it’s you.</p>
            </Card>
          ) : null}

          <Card label="Billing details for GST invoices">
            <h2 class="h2">Billing details for GST invoices</h2>
            {!props.hasDetails ? <p class="p">Add these before you choose a plan. Each invoice keeps the details it was issued with.</p> : null}
            <form method="post" action={`${base}/details`} class="stack" novalidate>
              <CsrfField token={props.csrf} />
              <DetailsFields form={props.form} errors={props.errors ?? []} />
              <div>
                <Button kind="secondary">Save details</Button>
              </div>
              <p class="small">
                To fix the details on an invoice already issued, save the right ones here, then <a href="/support/new">ask support</a>: we issue a credit note and a corrected invoice.
              </p>
            </form>
          </Card>

          <Card label="Invoices">
            <h2 class="h2">Invoices</h2>
            {props.invoices.length ? (
              <ul class="stack stack-sm">
                {props.invoices.map((i) => (
                  <li class="row row-between">
                    <span>
                      <a href={invoicePath(v.id, i.number)} class="strong">
                        {i.number}
                      </a>{' '}
                      · {formatDate(i.issuedAt)} · {i.doc.line}
                    </span>
                    <span>
                      {i.kind === 'credit_note' ? `−${money(i.totalCents)}` : money(i.totalCents)} <Chip tone={i.kind === 'credit_note' ? 'neutral' : 'ok'}>{i.kind === 'credit_note' ? 'Credit note' : 'Paid'}</Chip>
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <p class="p">No invoices yet. Each payment gets one, and each refund a credit note.</p>
            )}
            <p class="small">GST invoices show CGST and SGST, or IGST, and the rupee value at the RBI rate when it is set.</p>
          </Card>

          <Card label="Refunds">
            <h2 class="h2">Ask for a refund</h2>
            {props.refunds.length ? (
              <ul class="stack stack-sm">
                {props.refunds.map((r) => (
                  <li class="stack stack-xs">
                    <span>
                      <span class="strong">{r.ref}</span> · {money(r.amountCents)} · {REFUND_REASON[r.reason]} <Chip tone={REFUND_STATE[r.status].tone}>{REFUND_STATE[r.status].label}</Chip>
                    </span>
                    {r.answer ? <span class="small">{r.answer}</span> : null}
                  </li>
                ))}
              </ul>
            ) : null}
            {props.refundable.length ? (
              <form method="post" action={`${base}/refund`} class="stack" novalidate>
                <CsrfField token={props.csrf} />
                <SelectField id="payment" label="Invoice" options={props.refundable.map((x) => [x.payment.id, `${x.number} · ${formatDate(x.payment.settledAt!)} · ${money(x.payment.totalCents - x.payment.refundedCents)}`])} placeholder="Choose…" error={errFor(props.errors, 'payment')} />
                <RadioList id="reason" legend="Why" options={Object.entries(REFUND_REASON)} error={errFor(props.errors, 'reason')} />
                <TextArea id="note" label="Tell us more" hint="Up to 500 characters. Needed for Something else, 20 at least." maxlength={500} rows={3} optional error={errFor(props.errors, 'note')} />
                <div>
                  <Button kind="secondary">Ask for a refund</Button>
                </div>
              </form>
            ) : (
              <p class="p">
                A payment can be refunded here for {BILLING.refundDays} days. For an older one, <a href="/support/new">contact support</a>.
              </p>
            )}
          </Card>
        </div>
        <aside class="side stack" aria-label="How billing works">
          <Card>
            <h2 class="h3">How billing works</h2>
            <ul class="stack stack-sm small">
              <li>Prices in US dollars. Indian businesses with a GSTIN add 18% GST.</li>
              <li>Upgrades start now, and you pay only for the days left.</li>
              <li>Moving down or cancelling starts when the period ends, in two clicks, with no call.</li>
              <li>A failed renewal is tried {BILLING.retryDays.length} more times, and the plan keeps working for {BILLING.graceDays} days.</li>
              <li>Refunds within {BILLING.refundDays} days, to the way you paid. Over {whole(BILLING.aloneCents)}, two people at NaiView approve.</li>
              <li>A plan never changes ratings, ranking, review checks or badges.</li>
            </ul>
          </Card>
        </aside>
      </div>
    </div>
  );
}

export function CheckoutPage(props: { v: { id: string; name: string }; plan: PlanId; interval: Interval; amounts: Amounts | null; renews: Date; email: string | null; form: DetailsForm; errors: FieldError[]; refused?: string; csrf: string }) {
  const { v, plan, interval, amounts } = props;
  const base = baseOf(v.id);
  const name = PLANS[plan].name;
  return (
    <div class="wrap">
      <Top v={v} title={`Start your ${name} plan`} sub="Paid tools switch on as soon as the payment company confirms the payment." crumb="Checkout" />
      <Notes refused={props.refused} errors={props.errors} />
      <div class="two-col">
        <div class="main">
          {!amounts ? (
            <Card label="Billing details">
              <h2 class="h2">1. Billing details</h2>
              <p class="p">The invoice needs them, and they decide whether GST is added.</p>
              <form method="post" action={`${base}/details`} class="stack" novalidate>
                <CsrfField token={props.csrf} />
                <input type="hidden" name="next" value={`checkout:${plan}:${interval}`} />
                <DetailsFields form={props.form} errors={props.errors} />
                <div>
                  <Button>Save and continue</Button>
                </div>
              </form>
            </Card>
          ) : (
            <Card label="Pay">
              <h2 class="h2">2. Pay</h2>
              <form method="post" action={`${base}/checkout`} class="stack" novalidate>
                <CsrfField token={props.csrf} />
                <input type="hidden" name="plan" value={plan} />
                <input type="hidden" name="interval" value={interval} />
                <Checkbox id="agree" label={<>I agree to the <a href="/terms">terms for businesses</a>. Paying never changes ratings, removals or approval speed.</>} error={errFor(props.errors, 'agree')} />
                <div>
                  <Button>
                    Pay {money(amounts.totalCents)} and start {name}
                  </Button>
                </div>
                <p class="small">You pay on the payment company’s page, by card or UPI. NaiView never sees or stores those details. {props.email ? `Invoices go to ${props.email}.` : ''}</p>
              </form>
            </Card>
          )}
        </div>
        <aside class="side stack" aria-label="Order summary">
          <Card>
            <h2 class="h3">Order summary</h2>
            <KeyValue
              rows={[
                ['Plan', `${name}, ${billed(interval)}`],
                ...(amounts ? amountRows(amounts, 'Total today') : [['Price', priceLine(plan, interval)] as [string, string]]),
                ['Renews on', formatDate(props.renews)],
              ]}
            />
            <p class="small">Charged in US dollars. Indian businesses with a GSTIN get a GST invoice that also shows the rupee value for filing. Businesses outside India pay no Indian GST.</p>
            <p class="small">
              Not ready to pay? <a href={base}>Stay on Free</a>: you keep your page, reviews and replies.
            </p>
          </Card>
        </aside>
      </div>
    </div>
  );
}

export function UpgradePage(props: { v: { id: string; name: string }; q: UpgradeQuote; method: string | null; refused?: string; csrf: string }) {
  const { v, q } = props;
  return (
    <div class="wrap">
      <Top v={v} title={`Upgrade to ${PLANS[q.to].name}`} sub={`It starts now. Today you pay only for the ${plural(q.part.daysLeft, 'day')} left of ${q.part.days} before your plan renews.`} crumb="Upgrade" />
      <Notes refused={props.refused} />
      <Card label="Today’s charge">
        <KeyValue rows={[['From', PLANS[q.from].name], ['To', PLANS[q.to].name], ['Days left', `${q.part.daysLeft} of ${q.part.days}`], ...amountRows(q.today, 'Charged today'), [`From ${formatDate(q.until)}`, `${money(q.next.totalCents)} ${per(q.interval)}`], ['Paid with', props.method ?? 'None saved']]} />
        {props.method ? (
          <form method="post" action={`${baseOf(v.id)}/upgrade`} class="row">
            <CsrfField token={props.csrf} />
            <input type="hidden" name="plan" value={q.to} />
            <input type="hidden" name="agreed" value={String(q.today.totalCents)} />
            <Button>
              Pay {money(q.today.totalCents)} and upgrade
            </Button>
            <a href={baseOf(v.id)}>Keep {PLANS[q.from].name}</a>
          </form>
        ) : (
          <p class="p">Save a way to pay on the billing page first.</p>
        )}
      </Card>
    </div>
  );
}

/** `at`: when it starts; null when the period is already over and it ends at once. */
export function ChangePage(props: { v: { id: string; name: string }; sub: Sub; to: PlanId; interval: Interval | null; at: Date | null; from: Limits; next: Limits; reason: string; note: string; errors: FieldError[]; refused?: string; csrf: string }) {
  const { v, sub, to } = props;
  const stop = to === 'free';
  const on = props.at ? formatDate(props.at) : 'today';
  const changes = LIMIT_LABEL.filter(([k]) => props.from[k] !== props.next[k]).map(([k, label]) => `${label}: ${num(props.from[k])} to ${num(props.next[k])}`);
  const title = stop ? 'Cancel your plan' : to === sub.plan ? `Pay ${billed(props.interval!)}` : `Move to ${PLANS[to].name}`;
  return (
    <div class="wrap">
      <Top v={v} title={title} sub={props.at ? `It starts on ${on}. Until then you keep everything in ${PLANS[sub.plan].name}, and you can undo it.` : 'The renewal wasn’t paid, so it ends now. Nothing is owed.'} crumb={stop ? 'Cancel' : 'Change plan'} />
      <Notes refused={props.refused} errors={props.errors} />
      <Card label="What changes">
        <h2 class="h2">{props.at ? `What changes on ${on}` : 'What changes now'}</h2>
        <ul class="stack stack-sm">
          {changes.map((c) => (
            <li>{c}</li>
          ))}
          {!stop && props.interval ? <li>Price: {priceLine(to, props.interval)}, plus GST for an Indian GSTIN</li> : null}
          {stop ? <li>Nothing more is charged.</li> : null}
          <li>Your page, reviews, replies, badges and data stay.</li>
        </ul>
        <form method="post" action={`${baseOf(v.id)}/change`} class="stack" novalidate>
          <CsrfField token={props.csrf} />
          <input type="hidden" name="plan" value={to} />
          {props.interval ? <input type="hidden" name="interval" value={props.interval} /> : null}
          <SelectField id="reason" label="Why are you changing?" hint="It helps us improve. It never blocks the change." options={LEAVE_REASONS} value={props.reason} placeholder="Choose…" optional />
          <TextArea id="note" label="Tell us more" hint={`Up to ${NOTE_MAX} characters.`} value={props.note} maxlength={NOTE_MAX} rows={3} optional error={errFor(props.errors, 'note')} />
          <div class="row">
            <Button kind={stop ? 'danger' : 'primary'}>{stop ? (props.at ? `Cancel on ${on}` : 'Cancel now') : `Confirm the change on ${on}`}</Button>
            <a href={baseOf(v.id)}>Keep {PLANS[sub.plan].name}</a>
          </div>
        </form>
      </Card>
    </div>
  );
}

/** The tax invoice or credit note as issued, for the screen and for paper. Its dates are India's: tax law counts them. */
export function InvoicePage(props: { v: { id: string; name: string }; i: Invoice; day: (d: Date) => string; replacedBy: string | null; back: string; backLabel: string }) {
  const { i } = props;
  const d = i.doc;
  const cn = i.kind === 'credit_note';
  const india = d.buyer.country === 'IN';
  const tax: [string, string][] = i.igstCents ? [['IGST (18%)', money(i.igstCents)]] : i.cgstCents ? [['CGST (9%)', money(i.cgstCents)], ['SGST (9%)', money(i.sgstCents)]] : [];
  return (
    <div class="wrap stack">
      <div class="no-print stack stack-sm">
        <a href={props.back} class="small">
          ← {props.backLabel}
        </a>
        <div class="row">
          <button type="button" class="btn" data-print hidden>
            Print
          </button>
          <span class="small">Or use your browser’s Print to save it as a PDF.</span>
        </div>
      </div>
      {props.replacedBy ? (
        <Alert tone="info" role="status">
          This invoice was corrected. Use {props.replacedBy}.
        </Alert>
      ) : null}
      <Card label={cn ? 'Credit note' : 'Tax invoice'}>
        <h1 class="h1">{cn ? 'Credit note' : taxOf(i) ? 'Tax invoice' : 'Invoice'}</h1>
        <KeyValue
          rows={[
            [cn ? 'Credit note' : 'Invoice', i.number],
            ['Date', props.day(i.issuedAt)],
            ...(d.against ? [['Against invoice', d.against] as [string, string], ['Why', d.why ?? ''] as [string, string]] : []),
          ]}
        />
        <div class="two-col">
          <div class="stack stack-sm">
            <h2 class="h3">From</h2>
            <p class="p">
              {d.seller.legalName}
              <br />
              {d.seller.address}
              <br />
              GSTIN {d.seller.gstin}
            </p>
          </div>
          <div class="stack stack-sm">
            <h2 class="h3">To</h2>
            <p class="p">
              {d.buyer.legalName}
              <br />
              {d.buyer.address}
              <br />
              {india ? `${d.buyer.state ? `${GST_STATES[d.buyer.state] ?? ''} (${d.buyer.state}), ` : ''}India` : countryName(d.buyer.country)}
              {d.buyer.gstin ? (
                <>
                  <br />
                  GSTIN {d.buyer.gstin}
                </>
              ) : null}
            </p>
          </div>
        </div>
        <KeyValue
          rows={[
            ['Description', d.line],
            ...(d.from && d.to ? [['Period', `${props.day(new Date(d.from))} to ${props.day(new Date(new Date(d.to).getTime() - 1))}`] as [string, string]] : []),
            ...(d.seller.sac ? [['SAC', d.seller.sac] as [string, string]] : []),
            [tax.length ? 'Taxable value' : 'Amount', money(i.netCents)],
            ...tax,
            ['Total', `${cn ? '−' : ''}${money(i.totalCents)}`],
            ...(i.totalPaise && i.rateE4 ? [['Total in rupees', `${rupees(i.totalPaise)} at ${rateText(i.rateE4)} for a US dollar, the RBI reference rate of ${i.rateDay}`] as [string, string]] : []),
            ...(india && tax.length ? [['Place of supply', `${GST_STATES[d.buyer.state ?? ''] ?? 'India'} (${d.buyer.state ?? ''})`] as [string, string]] : []),
          ]}
        />
        <p class="small">
          Amounts in US dollars.
          {!india && d.seller.lut ? ` Supply meant for export under letter of undertaking ${d.seller.lut}, without payment of IGST.` : ''}
          {india && !d.buyer.gstin ? ' No GSTIN was given, so no GST was charged.' : ''}
        </p>
      </Card>
    </div>
  );
}

export function RefundAskedPage(props: { v: { id: string; name: string }; ref: string }) {
  return (
    <div class="wrap">
      <Top v={props.v} title="Refund asked for" sub={`Your request is ${props.ref}. A person at NaiView looks at it, and we email you the answer.`} crumb="Refund" />
      <LinkButton href={baseOf(props.v.id)}>Back to billing</LinkButton>
    </div>
  );
}

/** The test payment company's own page. It takes no details and moves no money. */
export function TestPayPage(props: { id: string; amount: string; description: string; csrf: string }) {
  return (
    <div class="wrap stack">
      <Alert tone="warn" title="Test payments">
        <p>This stands in for the payment company in development. No money moves, and it asks for no card or UPI details.</p>
      </Alert>
      <Card label="Payment">
        <h1 class="h1">{props.description}</h1>
        <p class="p">{props.amount}</p>
        <form method="post" action={`/test-payments/${props.id}`} class="row">
          <CsrfField token={props.csrf} />
          <Button name="outcome" value="pay">
            Pay with a test card
          </Button>
          <Button name="outcome" value="pay_once" kind="secondary">
            Pay with a card that fails later
          </Button>
          <Button name="outcome" value="decline" kind="secondary">
            Decline
          </Button>
        </form>
      </Card>
    </div>
  );
}
