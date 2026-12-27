/** Policy notices: announce a change to the terms, the privacy notice or the subprocessors. A second person approves. */
import type { FieldError } from '../../platform/forms';
import { formatMoment, num, plural } from '../../platform/text';
import { Alert, Button, Card, Chip, CsrfField, ErrorSummary, errFor, KeyValue, RadioList, TextArea, TextField } from '../../views/ui';
import { type DeskNotice, NOTICE, noticeWhat, type PolicyForm, type SubprocessorForm } from '../notices';

export interface NoticeLine {
  n: DeskNotice;
  by: string;
  decider: string | null;
  mine: boolean;
}

const KIND = { terms: 'Terms of use', privacy: 'Privacy notice', subprocessor: 'Subprocessor' } as const;

function State(props: { n: DeskNotice }) {
  const n = props.n;
  if (n.status === 'withdrawn') return <Chip tone="neutral">Withdrawn</Chip>;
  if (n.status === 'waiting') return <Chip tone="warn">Waiting for a second person</Chip>;
  return n.sentAt ? <Chip tone="ok">Emailed {plural(n.sent, 'person', 'people')}</Chip> : <Chip tone="blue">Sending, {num(n.sent)} so far</Chip>;
}

function Line(props: { line: NoticeLine; csrf: string }) {
  const { n, by, decider, mine } = props.line;
  return (
    <li class="stack stack-sm" id={n.ref}>
      <span class="row row-sm">
        <Chip tone="blue">{KIND[n.kind]}</Chip>
        <span class="strong">{n.ref}</span>
        <State n={n} />
      </span>
      <span>{noticeWhat(n)}</span>
      {n.kind === 'subprocessor' ? (
        <KeyValue rows={[['What it does', n.purpose ?? ''], ['Data it sees', n.data ?? ''], ['Where', n.region ?? '']]} />
      ) : (
        <ul class="list">
          {n.changes.map((l) => (
            <li>{l}</li>
          ))}
        </ul>
      )}
      <span class="small">
        Announced by {by}, {formatMoment(n.createdAt)}.
        {n.decidedAt && decider ? ` ${n.status === 'approved' ? 'Approved' : 'Withdrawn'} by ${decider}, ${formatMoment(n.decidedAt)}.` : ''}
      </span>
      {n.status === 'waiting' ? (
        <span class="row row-sm">
          {mine ? null : (
            <form method="post" action={`/policy-notices/${n.ref}/approve`}>
              <CsrfField token={props.csrf} />
              <Button size="sm" label={`Approve ${n.ref}`}>
                Approve
              </Button>
            </form>
          )}
          <form method="post" action={`/policy-notices/${n.ref}/withdraw`}>
            <CsrfField token={props.csrf} />
            <Button size="sm" kind="secondary" label={`Withdraw ${n.ref}`}>
              Withdraw
            </Button>
          </form>
        </span>
      ) : null}
    </li>
  );
}

export function PolicyNoticesPage(props: {
  items: NoticeLine[];
  followers: number;
  earliest: string;
  csrf: string;
  policy: PolicyForm;
  sub: SubprocessorForm;
  errors: FieldError[];
  done?: { text: string; ok: boolean };
}) {
  const e = props.errors;
  const date = `${props.earliest} or later, 30 days from approval. Leave a few days for it.`;
  return (
    <>
      <section class="stack stack-sm">
        <h1 class="h1">Policy notices</h1>
        <p class="lead">Tell people at least 30 days before the terms, the privacy notice or our subprocessors change. Someone else on the desk approves each notice before anything is sent.</p>
      </section>
      {props.done ? (
        <Alert tone={props.done.ok ? 'ok' : 'warn'} role="status">
          {props.done.text}
        </Alert>
      ) : null}
      <ErrorSummary errors={e} />
      <Card class="stack" label="Announced">
        <h2 class="h2">Announced</h2>
        {props.items.length ? (
          <ul class="stack">
            {props.items.map((l) => (
              <Line line={l} csrf={props.csrf} />
            ))}
          </ul>
        ) : (
          <p class="p">Nothing announced yet.</p>
        )}
      </Card>
      <Card class="stack" label="Terms or privacy notice">
        <h2 class="h2">Change the terms or privacy notice</h2>
        <p class="small">
          Once approved, every active account gets an email, {num(NOTICE.perHour)} an hour, and the page shows the change until its date. Update the page’s own text by then.
        </p>
        <form method="post" action="/policy-notices/policy" class="stack">
          <CsrfField token={props.csrf} />
          <RadioList id="doc" legend="Which page" options={[['terms', 'Terms of use'], ['privacy', 'Privacy notice']]} value={props.policy.doc} error={errFor(e, 'doc')} />
          <TextArea id="changes" label="What changes" hint={`One change on each line, up to ${NOTICE.maxChanges}. The email shows them as you write them.`} rows={5} maxlength={1200} value={props.policy.changes} error={errFor(e, 'changes')} />
          <TextField id="policy_date" type="date" label="Takes effect on" hint={date} value={props.policy.date} error={errFor(e, 'policy_date')} />
          <div>
            <Button>Announce the change</Button>
          </div>
        </form>
      </Card>
      <Card class="stack" label="New subprocessor">
        <h2 class="h2">Add a subprocessor</h2>
        <p class="small">
          Once approved, {props.followers ? `${plural(props.followers, 'confirmed follower')} get an email` : 'confirmed followers get an email (there are none yet)'}, and the subprocessors page lists it with its date and how to object.
        </p>
        <form method="post" action="/policy-notices/subprocessor" class="stack">
          <CsrfField token={props.csrf} />
          <TextField id="company" label="Company" maxlength={80} value={props.sub.company} error={errFor(e, 'company')} />
          <TextField id="purpose" label="What it does for us" maxlength={160} value={props.sub.purpose} error={errFor(e, 'purpose')} />
          <TextField id="data" label="Personal data it sees" maxlength={200} value={props.sub.data} error={errFor(e, 'data')} />
          <TextField id="region" label="Where it handles the data" hint="A country or region, like India." maxlength={80} value={props.sub.region} error={errFor(e, 'region')} />
          <TextField id="sub_date" type="date" label="Starts on" hint={date} value={props.sub.date} error={errFor(e, 'sub_date')} />
          <div>
            <Button>Announce the subprocessor</Button>
          </div>
        </form>
      </Card>
    </>
  );
}
