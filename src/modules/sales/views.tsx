/** What a business sees when it opens its proposal (N03). */
import type { FieldError } from '../../platform/forms';
import { formatDate, formatUsd, num, plural } from '../../platform/text';
import { StatusPage } from '../../views/errors';
import { Alert, Button, Card, Checkbox, CsrfField, ErrorSummary, errFor, KeyValue, RadioList } from '../../views/ui';
import { CYCLES, DECLINE_REASONS, labelIn, NEVER_BUYS, SALES_PLANS, SAME_FOR_ALL } from './domain';
import type { PublicProposal } from './proposals';

export function ProposalPage(props: { v: PublicProposal; token: string; errors: FieldError[]; reason: string; csrf: string }) {
  const { p, company, seller } = props.v;
  const per = p.cycle === 'yearly' ? 'a year' : 'a month';
  const action = `/proposals/${props.token}`;
  return (
    <div class="wrap wrap-narrow stack stack-lg">
      <div class="stack stack-sm">
        <h1 class="h1">
          {SALES_PLANS[p.plan].name} plan for {company}
        </h1>
        <p class="sub">
          From {seller}, NaiView sales. Proposal {p.ref}, valid until {formatDate(p.expiresAt!)}.
        </p>
      </div>
      <ErrorSummary errors={props.errors} />
      <Card class="stack" label="The plan">
        <h2 class="h2">The plan</h2>
        <KeyValue
          rows={[
            ['Plan', SALES_PLANS[p.plan].name],
            ['Billing', labelIn(CYCLES, p.cycle)],
            ['Covers', plural(p.products, 'product')],
            ...(p.discount ? ([['List price', `${formatUsd(p.listCents)} ${per}`], ['Discount', `${num(p.discount)}%`]] as [string, string][]) : []),
            ['You pay', <strong>{`${formatUsd(p.priceCents)} ${per}`}</strong>],
          ]}
        />
        <p class="small">In US dollars, before tax. {p.cycle === 'yearly' ? 'A year costs the price of 10 months. ' : ''}With an Indian GSTIN, 18% GST is added.</p>
        <Alert tone="teal">
          {NEVER_BUYS} {SAME_FOR_ALL}
        </Alert>
      </Card>
      <Card class="stack" label="Accept">
        <h2 class="h2">Accept it</h2>
        <p class="p">You pay nothing here. NaiView will be in touch to set up payment.</p>
        <form method="post" action={action} class="stack" novalidate>
          <CsrfField token={props.csrf} />
          <input type="hidden" name="answer" value="accept" />
          <Checkbox id="agree" label={`I can accept this for ${company}`} error={errFor(props.errors, 'agree')} />
          <div>
            <Button>Accept the proposal</Button>
          </div>
        </form>
      </Card>
      <Card class="stack" label="Decline">
        <h2 class="h2">Not for you?</h2>
        <form method="post" action={action} class="stack" novalidate>
          <CsrfField token={props.csrf} />
          <input type="hidden" name="answer" value="decline" />
          <RadioList id="reason" legend="Why not?" options={DECLINE_REASONS.map(([k, l]): [string, string] => [k, l])} value={props.reason} error={errFor(props.errors, 'reason')} />
          <Checkbox id="stop" label="Don’t contact me again" hint="Sales deletes your details and keeps only a coded form of them, so nobody adds you again." />
          <div>
            <Button kind="secondary">Decline the proposal</Button>
          </div>
        </form>
      </Card>
    </div>
  );
}

export function ProposalAnsweredPage(props: { yes: boolean }) {
  return props.yes ? (
    <StatusPage icon="check" tone="teal" title="Proposal accepted">
      <p class="sub">NaiView will be in touch to set up payment.</p>
    </StatusPage>
  ) : (
    <StatusPage icon="check" tone="teal" title="Proposal declined">
      <p class="sub">Thanks for telling us. Your NaiView page and reviews stay as they are.</p>
    </StatusPage>
  );
}

export function ProposalEndedPage() {
  return (
    <StatusPage icon="clock" tone="warn" title="This proposal has ended">
      <p class="sub">Its time ran out, or we took it back. Your NaiView page and reviews stay as they are.</p>
    </StatusPage>
  );
}
