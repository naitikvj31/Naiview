/** Businesses and plans (A07): who is on which plan, when it renews and whether it is paid. In US dollars, before GST. */
import { formatDate, num, plural } from '../../platform/text';
import { Alert, Button, Card, Chip, KeyValue, LinkButton, type Tone, TextField } from '../../views/ui';
import { type Invoice, money, type PlanLine, PLANS } from '../billing';
import type { BusinessBrief } from '../vendors';
import { deskInvoicePath } from './billing-views';

const DAY = 86_400_000;

export interface AccountRow {
  business: BusinessBrief;
  /** No line: the business is on Free. */
  line: PlanLine | null;
  products: number;
}

/** A booked change: a lower plan, or the same one billed the other way. */
const nextName = (l: PlanLine) => (l.nextPlan === l.plan ? (l.nextInterval === 'year' ? 'yearly' : 'monthly') : PLANS[l.nextPlan!].name);

const planName = (l: PlanLine | null) => (l && l.plan !== 'free' ? `${PLANS[l.plan].name}${l.interval === 'year' ? ', yearly' : ''}` : 'Free');

function health(l: PlanLine | null, now: Date): { text: string; tone: Tone } {
  if (!l || l.plan === 'free') return { text: 'On Free', tone: 'neutral' };
  if (l.status === 'past_due') return { text: `Unpaid ${plural(Math.max(1, Math.floor((now.getTime() - l.failedAt!.getTime()) / DAY)), 'day')}`, tone: 'bad' };
  if (l.nextPlan === 'free') return { text: 'Cancelling', tone: 'warn' };
  if (l.nextPlan) return { text: `Moving to ${nextName(l)}`, tone: 'blue' };
  return { text: 'Good', tone: 'ok' };
}

function renews(l: PlanLine | null): string {
  if (!l || l.plan === 'free' || !l.periodEnd) return '—';
  if (l.status === 'past_due') return `Free from ${formatDate(l.graceEndsAt!)}`;
  if (l.nextPlan === 'free') return `Ends ${formatDate(l.periodEnd)}`;
  return formatDate(l.periodEnd);
}

const accountPath = (id: string) => `/businesses/${id}`;

export function AccountsPage(props: { q: string; rows: AccountRow[]; open: boolean; now: Date }) {
  const { rows } = props;
  return (
    <>
      <div class="desk-head">
        <div>
          <h1 class="h1">Businesses and plans</h1>
          <p class="sub">Who is on which plan, when it renews and whether it is paid. In US dollars, before GST.</p>
        </div>
      </div>
      <form method="get" action="/businesses" role="search" class="row desk-search">
        <TextField id="q" label="Search businesses" value={props.q} maxlength={100} class="grow" autocomplete="off" hint="Name or website, Free ones too" />
        <Button kind="secondary">Search</Button>
      </form>
      {!props.open && !props.q ? <Alert tone="info">Paid plans can’t be bought yet, so every business is on Free. Search to find one.</Alert> : null}
      <Card class="stack">
        <h2 class="h2">{props.q ? `Businesses matching “${props.q}”` : 'Paying businesses'}</h2>
        {rows.length ? (
          <div class="tbl-wrap">
            <table class="tbl tbl-cards">
              <thead>
                <tr>
                  <th scope="col">Business</th>
                  <th scope="col">Plan</th>
                  <th scope="col" class="num">
                    Monthly
                  </th>
                  <th scope="col" class="num">
                    Products
                  </th>
                  <th scope="col">Renews</th>
                  <th scope="col">Health</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => {
                  const h = health(r.line, props.now);
                  return (
                    <tr>
                      <th scope="row">
                        <a href={accountPath(r.business.id)}>{r.business.name}</a> <span class="small">{r.business.domain}</span>
                      </th>
                      <td data-label="Plan">{planName(r.line)}</td>
                      <td data-label="Monthly" class="num">
                        {money(r.line?.monthCents ?? 0)}
                      </td>
                      <td data-label="Products" class="num">
                        {num(r.products)}
                      </td>
                      <td data-label="Renews">{renews(r.line)}</td>
                      <td data-label="Health">
                        <Chip tone={h.tone}>{h.text}</Chip>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <p class="p">{props.q ? 'No business matches.' : 'No business pays for a plan yet.'}</p>
        )}
        <p class="small">{props.q ? 'Showing the first 50, by name.' : 'Soonest renewal first. Showing the first 200.'}</p>
      </Card>
    </>
  );
}

export interface AccountView {
  business: BusinessBrief;
  country: string;
  line: PlanLine | null;
  details: { legalName: string; gstin: string | null } | null;
  paidCents: number;
  products: number;
  seats: { used: number; limit: number };
  invites: { used: number; limit: number };
  /** Only for the people who see Billing in USD. */
  invoices: Invoice[] | null;
  /** Sales sees this page, never reviews. */
  selling: boolean;
}

export function AccountPage(props: { a: AccountView; now: Date }) {
  const { a } = props;
  const h = health(a.line, props.now);
  const l = a.line && a.line.plan !== 'free' ? a.line : null;
  const due: [string, string][] = !l
    ? []
    : l.status === 'past_due'
      ? [['Moves to Free', formatDate(l.graceEndsAt!)]]
      : l.nextPlan === 'free'
        ? [['Ends', formatDate(l.periodEnd!)]]
        : [['Renews', formatDate(l.periodEnd!)], ...(l.nextPlan ? ([['Then', l.nextPlan === l.plan ? `${PLANS[l.plan].name}, ${nextName(l)}` : nextName(l)]] as [string, string][]) : [])];
  return (
    <>
      <p class="small">
        <a href="/businesses">Businesses and plans</a>
      </p>
      <div class="desk-head">
        <div>
          <h1 class="h1">{a.business.name}</h1>
          <p class="sub">
            {a.business.domain} · {a.country}
          </p>
        </div>
      </div>
      <Card class="stack" label="Plan">
        <h2 class="h2">Plan</h2>
        <KeyValue
          rows={[
            ['Plan', planName(a.line)],
            ['Health', <Chip tone={h.tone}>{h.text}</Chip>],
            ...(l ? ([['Price a month', money(l.monthCents)]] as [string, string][]) : []),
            ...due,
            ['Paid this year', `${money(a.paidCents)}, before GST, refunds taken off`],
            ...(a.details ? ([['Invoices to', a.details.legalName], ['GSTIN', a.details.gstin ?? 'None']] as [string, string][]) : []),
          ]}
        />
      </Card>
      <Card class="stack" label="Use">
        <h2 class="h2">Use</h2>
        <KeyValue
          rows={[
            ['Products', num(a.products)],
            ['Team places', `${num(a.seats.used)} of ${num(a.seats.limit)}, people and open invites together`],
            ['Review invites this month', `${num(a.invites.used)} of ${num(a.invites.limit)}`],
          ]}
        />
      </Card>
      {a.invoices ? (
        <Card class="stack" label="Invoices">
          <h2 class="h2">Invoices</h2>
          {a.invoices.length ? (
            <ul class="stack stack-sm">
              {a.invoices.map((i) => (
                <li>
                  <a href={deskInvoicePath(i.number)}>{i.number}</a> · {money(i.totalCents)} · {formatDate(i.issuedAt)}
                </li>
              ))}
            </ul>
          ) : (
            <p class="p">No invoice yet.</p>
          )}
          <div>
            <LinkButton href="/billing" kind="secondary" size="sm">
              Refunds and failed payments
            </LinkButton>
          </div>
        </Card>
      ) : null}
      {a.selling ? <p class="small">Sales never sees who wrote a review, the review queue or removal requests. A plan changes tools and limits, never ratings, ranking or moderation.</p> : null}
    </>
  );
}
