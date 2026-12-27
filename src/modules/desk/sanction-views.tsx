/** Business sanctions (G14, G15, G17, G18): the cases, the form that opens one, and one case with its approval. */
import type { FieldError } from '../../platform/forms';
import { formatDate, formatMoment, plural } from '../../platform/text';
import { Alert, Button, Card, Chip, CsrfField, ErrorSummary, errFor, KeyValue, LinkButton, RadioList, SelectField, TextArea, TextField, type Tone } from '../../views/ui';
import { SANCTION, type SanctionForm, type SanctionRow, STEP_NAME, type Step, STRIKE_REASONS } from '../vendors';

export interface SanctionItem {
  s: SanctionRow;
  product: string;
  company: string;
  slug: string;
}

const STATUS: Record<string, [string, Tone]> = {
  waiting: ['Waiting for a trust lead', 'warn'],
  active: ['In force', 'bad'],
  ended: ['Ended', 'neutral'],
  sent_back: ['Sent back', 'neutral'],
};

const STEP_OPTIONS: [Step, string][] = [
  ['warning', 'Warning. Nothing on the page changes. Starts at once.'],
  ['strike', 'Strike. The reviews you list below come down. Starts at once.'],
  ['closed', 'Close review collection for a year. Invites, review links and QR codes stop. A trust lead approves it.'],
  ['alert', 'Consumer alert on this product’s page for 90 days. A trust lead approves it.'],
];

const REASON_OPTIONS: [(typeof STRIKE_REASONS)[number], string][] = [
  ['incentive_hidden', 'The writer got something for it'],
  ['fake', 'The writer didn’t use the product'],
  ['conflict', 'The writer works for the business or a competitor'],
];

/** What the case did or will do, in one line. */
function effect(s: SanctionRow): string {
  const until = s.until ? formatDate(s.until) : null;
  if (s.step === 'warning') return `On record until ${until}. Nothing on the page changed.`;
  if (s.step === 'strike') return `${s.removed ? `${plural(s.removed, 'review')} removed. ` : ''}On record until ${until}.`;
  if (s.step === 'closed') return until ? `Review collection closed until ${until}.` : 'Closes review collection for a year once approved.';
  return until ? `Consumer alert on the product page until ${until}.` : 'Shows a consumer alert on the product page for 90 days once approved.';
}

function Row(props: { item: SanctionItem }) {
  const { s } = props.item;
  const [label, tone] = STATUS[s.status] ?? ['', 'neutral'];
  return (
    <li class="row row-between">
      <span class="stack stack-xs grow">
        <span class="row row-sm">
          <a class="strong" href={`/sanctions/${s.caseId}`}>
            {s.caseId}
          </a>
          <Chip tone={tone}>{label}</Chip>
        </span>
        <span class="small">
          {STEP_NAME[s.step as Step]} for {props.item.company}, about {props.item.product}. {effect(s)}
        </span>
      </span>
      <span class="small muted">{formatMoment(s.openedAt)}</span>
    </li>
  );
}

export function SanctionsPage(props: { items: SanctionItem[] }) {
  const open = props.items.filter((i) => i.s.status === 'waiting' || i.s.status === 'active');
  const past = props.items.filter((i) => i.s.status === 'ended' || i.s.status === 'sent_back');
  return (
    <>
      <div class="desk-head">
        <div>
          <h1 class="h1">Business sanctions</h1>
          <p class="sub">For a business that games its reviews. Owners and admins get an email for each step, and the business sees what’s in force on its dashboard.</p>
        </div>
        <LinkButton href="/sanctions/new" icon="plus">
          Open a sanction
        </LinkButton>
      </div>
      <Card label="Open now">
        <h2 class="h2">Open now</h2>
        {open.length ? (
          <ul class="stack">
            {open.map((i) => (
              <Row item={i} />
            ))}
          </ul>
        ) : (
          <p class="p muted">None.</p>
        )}
      </Card>
      <Card label="Ended or sent back">
        <h2 class="h2">Ended or sent back</h2>
        {past.length ? (
          <ul class="stack">
            {past.map((i) => (
              <Row item={i} />
            ))}
          </ul>
        ) : (
          <p class="p muted">None yet.</p>
        )}
      </Card>
    </>
  );
}

export function NewSanctionPage(props: { csrf: string; form: SanctionForm; errors: FieldError[] }) {
  const f = props.form;
  return (
    <>
      <div class="desk-head">
        <div>
          <h1 class="h1">Open a sanction</h1>
          <p class="sub">The finding goes into the email to the owners and admins as “we found that …”, so write it to them, plainly.</p>
        </div>
      </div>
      <Card label="The case" id="case">
        <h2 class="h2">The case</h2>
        <ErrorSummary errors={props.errors} />
        <form method="post" action="/sanctions" class="stack" novalidate>
          <CsrfField token={props.csrf} />
          <TextField id="product" label="Product" hint="Its page address, like /products/patang-crm. The sanction is on the business that runs it." value={f.product} maxlength={200} autocomplete="off" error={errFor(props.errors, 'product')} />
          <RadioList id="step" legend="Step" hint="Closing collection or an alert needs a warning or strike in force first." options={STEP_OPTIONS} value={f.step} error={errFor(props.errors, 'step')} />
          <TextArea
            id="finding"
            label="What we found"
            hint={`${SANCTION.findingMin} to ${SANCTION.findingMax} characters, like: your December invites went only to customers who rated you 4 or 5.`}
            value={f.finding}
            rows={3}
            maxlength={SANCTION.findingMax}
            minChars={SANCTION.findingMin}
            error={errFor(props.errors, 'finding')}
          />
          <TextArea id="reviews" label="Reviews to remove" hint="For a strike only. Review IDs like R-AB12CD34, one per line, from this business’s products." value={f.reviews} rows={3} maxlength={600} optional error={errFor(props.errors, 'reviews')} />
          <SelectField id="reason" label="Why they come down" hint="The public note on the page says it." options={REASON_OPTIONS} value={f.reason} optional error={errFor(props.errors, 'reason')} />
          <Button type="submit">Open the sanction</Button>
        </form>
      </Card>
    </>
  );
}

export function SanctionPage(props: { item: SanctionItem; who: (id: string | null) => string; mine: boolean; canApprove: boolean; canSendBack: boolean; csrf: string; siteUrl: string; done?: string }) {
  const { s } = props.item;
  const [label, tone] = STATUS[s.status] ?? ['', 'neutral'];
  const rows: [string, string][] = [
    ['Step', STEP_NAME[s.step as Step]],
    ['Business', props.item.company],
    ['Product', props.item.product],
    ['We found that', s.finding],
    ['What it does', effect(s)],
    ['Opened', `${props.who(s.openedBy)}, ${formatMoment(s.openedAt)}`],
    ...(s.approvedAt ? [['Approved', `${props.who(s.approvedBy)}, ${formatMoment(s.approvedAt)}`] as [string, string]] : []),
    ...(s.endedAt ? [[s.status === 'sent_back' ? 'Sent back' : 'Ended', formatMoment(s.endedAt)] as [string, string]] : []),
  ];
  return (
    <>
      <div class="desk-head">
        <div>
          <h1 class="h1">Case {s.caseId}</h1>
          <p class="sub">
            <Chip tone={tone}>{label}</Chip>
          </p>
        </div>
        {props.item.slug ? (
          <LinkButton href={`${props.siteUrl}/products/${props.item.slug}/reviews`} kind="secondary">
            {props.item.product} page
          </LinkButton>
        ) : null}
      </div>
      {props.done ? (
        <Alert tone="ok" role="status">
          {props.done}
        </Alert>
      ) : null}
      <Card label="The case">
        <h2 class="h2">The case</h2>
        <KeyValue rows={rows} />
      </Card>
      {s.status === 'waiting' ? (
        <Card label="Waiting for a second person">
          <h2 class="h2">Waiting for a second person</h2>
          <p class="p">{props.mine ? 'You opened it, so a trust lead other than you approves it. Nothing changes until they do.' : props.canApprove ? 'Approving starts it now and emails the owners and admins.' : 'A trust lead approves it. Nothing changes until they do.'}</p>
          {props.canApprove || props.canSendBack ? (
            <div class="row">
              {props.canApprove ? (
                <form method="post" action={`/sanctions/${s.caseId}/approve`}>
                  <CsrfField token={props.csrf} />
                  <Button>Approve: {STEP_NAME[s.step as Step].toLowerCase()}</Button>
                </form>
              ) : null}
              {props.canSendBack ? (
                <form method="post" action={`/sanctions/${s.caseId}/send-back`}>
                  <CsrfField token={props.csrf} />
                  <Button kind="secondary">{props.mine ? 'Take it back' : 'Send back'}</Button>
                </form>
              ) : null}
            </div>
          ) : null}
        </Card>
      ) : null}
    </>
  );
}
