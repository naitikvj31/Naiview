/** The newsletter (M01) and transparency reports (M03): one person writes or starts each, and someone else approves it. */
import type { FieldError } from '../../platform/forms';
import { formatMoment, num, plural } from '../../platform/text';
import { Alert, Button, Card, Chip, CsrfField, ErrorSummary, errFor, KeyValue, RadioList, TextArea, TextField } from '../../views/ui';
import { type DeskIssue, type IssueForm, issueWhat, NEWS, periodById, reportPath } from '../news';

type Words = { subject: string; text: string };
type Numbers = NonNullable<DeskIssue['numbers']>;

export interface IssueLine {
  i: DeskIssue;
  by: string;
  decider: string | null;
  mine: boolean;
  /** The email as readers get it. */
  email: Words | null;
  /** A report's counts: as they stand now while it waits, frozen once approved. */
  numbers?: Numbers | null;
}

type Done = { text: string; ok: boolean };

function State(props: { i: DeskIssue }) {
  const i = props.i;
  if (i.status === 'withdrawn') return <Chip tone="neutral">Withdrawn</Chip>;
  if (i.status === 'waiting') return <Chip tone="warn">Waiting for a second person</Chip>;
  return i.queuedAt ? <Chip tone="ok">Emailed {plural(i.sent, 'person', 'people')}</Chip> : <Chip tone="blue">Sending, {num(i.sent)} so far</Chip>;
}

const counts = (n: Numbers): [string, string][] => [
  ['Reviews checked', num(n.checked)],
  ['Removed', num(n.removed)],
  ['Fake reviews found', num(n.fake)],
  ['Legal orders received', num(n.orders)],
];

function Line(props: { line: IssueLine; csrf: string; base: string; siteUrl: string }) {
  const { i, by, decider, mine, email, numbers } = props.line;
  const period = i.period ? periodById(i.period) : null;
  return (
    <li class="stack stack-sm" id={i.ref}>
      <span class="row row-sm">
        <span class="strong">{i.ref}</span>
        <State i={i} />
      </span>
      <span>{issueWhat(i)}</span>
      {numbers && i.status !== 'withdrawn' ? (
        <>
          <KeyValue rows={counts(numbers)} />
          {i.status === 'waiting' ? <span class="small">Counted just now. Approving counts again and fixes the numbers for good.</span> : null}
        </>
      ) : null}
      {period && i.status === 'approved' ? (
        <a href={`${props.siteUrl}${reportPath(period.id)}`} target="_blank" rel="noopener">
          See the report for {period.label}
        </a>
      ) : null}
      {email ? (
        <details>
          <summary>See the email for {i.ref}</summary>
          <p class="small strong">Subject: {email.subject}</p>
          <pre class="mail-text">{email.text}</pre>
        </details>
      ) : null}
      <span class="small">
        {i.kind === 'newsletter' ? 'Written' : 'Started'} by {by}, {formatMoment(i.createdAt)}.
        {i.decidedAt && decider ? ` ${i.status === 'approved' ? 'Approved' : 'Withdrawn'} by ${decider}, ${formatMoment(i.decidedAt)}.` : ''}
      </span>
      {i.status === 'waiting' ? (
        <span class="row row-sm">
          {mine ? null : (
            <form method="post" action={`${props.base}/${i.ref}/approve`}>
              <CsrfField token={props.csrf} />
              <Button size="sm" label={`Approve ${i.ref}`}>
                Approve
              </Button>
            </form>
          )}
          <form method="post" action={`${props.base}/${i.ref}/withdraw`}>
            <CsrfField token={props.csrf} />
            <Button size="sm" kind="secondary" label={`Withdraw ${i.ref}`}>
              Withdraw
            </Button>
          </form>
        </span>
      ) : null}
    </li>
  );
}

function Lines(props: { items: IssueLine[]; csrf: string; base: string; siteUrl: string; none: string }) {
  return props.items.length ? (
    <ul class="stack">
      {props.items.map((l) => (
        <Line line={l} csrf={props.csrf} base={props.base} siteUrl={props.siteUrl} />
      ))}
    </ul>
  ) : (
    <p class="p">{props.none}</p>
  );
}

function Said(props: { done?: Done }) {
  return props.done ? (
    <Alert tone={props.done.ok ? 'ok' : 'warn'} role="status">
      {props.done.text}
    </Alert>
  ) : null;
}

export function NewsletterPage(props: {
  items: IssueLine[];
  readers: number;
  months: [string, string][];
  form: IssueForm;
  errors: FieldError[];
  preview: Words | null;
  csrf: string;
  siteUrl: string;
  done?: Done;
}) {
  const e = props.errors;
  return (
    <>
      <section class="stack stack-sm">
        <h1 class="h1">Newsletter</h1>
        <p class="lead">One email a month to members who turned on NaiView news. Someone else on the desk approves each issue before anything is sent.</p>
      </section>
      <Said done={props.done} />
      <ErrorSummary errors={e} />
      <Card class="stack" label="Issues">
        <h2 class="h2">Issues</h2>
        <Lines items={props.items} csrf={props.csrf} base="/newsletter" siteUrl={props.siteUrl} none="No issues yet." />
      </Card>
      <Card class="stack" label="Write an issue">
        <h2 class="h2">Write an issue</h2>
        <p class="small">
          Once approved, it goes to the {plural(props.readers, 'member')} with news on, {num(NEWS.perHour)} an hour. Every email has a one-click unsubscribe.
        </p>
        {props.months.length ? (
          <form method="post" action="/newsletter" class="stack">
            <CsrfField token={props.csrf} />
            <RadioList id="month" legend="Month" hint="One issue a month." options={props.months} value={props.form.month} error={errFor(e, 'month')} />
            <TextField id="lead" label="Lead line" hint={`One sentence, up to ${NEWS.leadChars} characters. Inboxes show it beside the subject.`} maxlength={NEWS.leadChars} value={props.form.lead} error={errFor(e, 'lead')} />
            <TextArea id="items" label="Items" hint={`1 to ${NEWS.maxItems}, one on each line, up to ${NEWS.itemChars} characters each.`} rows={5} maxlength={800} value={props.form.items} error={errFor(e, 'items')} />
            <TextField id="path" label="Read more opens" hint="A page on NaiView, like /trust/how-we-check." maxlength={NEWS.pathChars} value={props.form.path} error={errFor(e, 'path')} />
            <div class="row row-sm">
              <Button kind="secondary" name="go" value="preview">
                Preview the email
              </Button>
              <Button name="go" value="ask">
                Ask for approval
              </Button>
            </div>
          </form>
        ) : (
          <p class="p">Last month, this month and next month all have an issue.</p>
        )}
        {props.preview ? (
          <section class="stack stack-sm" id="preview">
            <h3 class="h3">Subject: {props.preview.subject}</h3>
            <pre class="mail-text">{props.preview.text}</pre>
            <a href={`${props.siteUrl}${props.form.path.trim()}`} target="_blank" rel="noopener">
              Open the Read more page
            </a>
          </section>
        ) : null}
      </Card>
    </>
  );
}

export function TransparencyDeskPage(props: { items: IssueLine[]; open: [string, string][]; readers: number; period: string; errors: FieldError[]; csrf: string; siteUrl: string; done?: Done }) {
  const e = props.errors;
  return (
    <>
      <section class="stack stack-sm">
        <h1 class="h1">Transparency reports</h1>
        <p class="lead">
          Every six months, the counts for the half-year that ended. Someone else on the desk approves each report: that fixes its numbers, puts its page up and emails it to the{' '}
          {plural(props.readers, 'member')} with NaiView news on.
        </p>
      </section>
      <Said done={props.done} />
      <ErrorSummary errors={e} />
      <Card class="stack" label="Reports">
        <h2 class="h2">Reports</h2>
        <Lines items={props.items} csrf={props.csrf} base="/transparency-reports" siteUrl={props.siteUrl} none="No reports yet." />
      </Card>
      <Card class="stack" label="Start a report">
        <h2 class="h2">Start a report</h2>
        {props.open.length ? (
          <form method="post" action="/transparency-reports" class="stack">
            <CsrfField token={props.csrf} />
            <RadioList id="period" legend="Half-year" options={props.open} value={props.period} error={errFor(e, 'period')} />
            <p class="small">Counted from the review decisions and legal requests on record, India time. Nothing in it names a review, a business or a person.</p>
            <div>
              <Button>Start the report</Button>
            </div>
          </form>
        ) : (
          <p class="p">Every half-year that has ended has a report.</p>
        )}
      </Card>
    </>
  );
}
