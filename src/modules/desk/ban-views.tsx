/** A ban's own page (B14): the ask, the second trust lead's decision, and the one appeal. */
import type { Child } from 'hono/jsx';
import type { FieldError } from '../../platform/forms';
import { formatDate, formatMoment, num } from '../../platform/text';
import { BAN_REASON_TEXT } from '../../views/email/templates';
import { Alert, Button, Card, Chip, CsrfField, ErrorSummary, errFor, KeyValue, RadioList, TextArea, type Tone } from '../../views/ui';
import { BAN_REASONS, type BanLine, LOCK_APPEAL } from '../identity';

const STATE: Record<BanLine['state'], [string, Tone]> = {
  waiting: ['Waiting for a second trust lead', 'warn'],
  banned: ['Banned', 'bad'],
  sent_back: ['Sent back', 'neutral'],
  lifted: ['Lifted on appeal', 'ok'],
};

export interface BanAnswerForm {
  outcome: string;
  answer: string;
}

export function BanDeskPage(props: { b: BanLine; names: Map<string, string>; me: string; form: BanAnswerForm; errors: FieldError[]; problem?: string; csrf: string; done?: string }) {
  const b = props.b;
  const who = (id: string | null) => (id === props.me ? 'You' : id ? (props.names.get(id) ?? 'A former colleague') : 'Nobody');
  const mine = b.askedBy === props.me;
  const involved = mine || b.decidedBy === props.me;
  const [label, tone] = STATE[b.state];
  const rows: [string, Child][] = [
    ['Person', <a href={`/people/${b.userId}`}>{b.name ?? 'No name yet'}</a>],
    ['Reason', BAN_REASONS[b.reason]],
    ['What was found', <span class="pre">{b.note}</span>],
    ['Asked', `${who(b.askedBy)}, ${formatMoment(b.askedAt)}`],
    ...(b.decidedAt ? [[b.state === 'sent_back' ? 'Sent back' : 'Approved', `${who(b.decidedBy)}, ${formatMoment(b.decidedAt)}`] as [string, Child]] : []),
    ...(b.state === 'banned' && b.appealBy && !b.appealedAt ? [['Appeal by', formatDate(b.appealBy)] as [string, Child]] : []),
  ];
  return (
    <div class="stack stack-lg">
      <div class="desk-head">
        <div>
          <h1 class="h1">Ban {b.ref}</h1>
          <p class="sub">
            <Chip tone={tone}>{label}</Chip>
          </p>
        </div>
      </div>
      {props.done ? (
        <Alert tone="ok" role="status">
          {props.done}
        </Alert>
      ) : null}
      {props.problem ? (
        <Alert tone="bad" role="alert">
          {props.problem}
        </Alert>
      ) : null}
      <ErrorSummary errors={props.errors} />
      <Card label="The ban">
        <h2 class="h2">The ban</h2>
        <KeyValue rows={rows} />
      </Card>
      {b.state === 'waiting' ? (
        <Card label="Waiting for a second trust lead">
          <h2 class="h2">Waiting for a second trust lead</h2>
          <p class="p">
            {mine
              ? 'You asked, so a trust lead other than you approves it. Nothing changes until they do.'
              : `Approving bans the account now. Every session ends, they can’t sign in again, and their email says it was banned because ${BAN_REASON_TEXT[b.reason]}`}
          </p>
          <div class="row">
            {mine ? null : (
              <form method="post" action={`/bans/${b.publicId}/approve`}>
                <CsrfField token={props.csrf} />
                <Button kind="danger">Approve: ban the account</Button>
              </form>
            )}
            <form method="post" action={`/bans/${b.publicId}/send-back`}>
              <CsrfField token={props.csrf} />
              <Button kind="secondary">{mine ? 'Take it back' : 'Send back'}</Button>
            </form>
          </div>
        </Card>
      ) : null}
      {b.appealedAt ? <Appeal {...props} involved={involved} who={who} /> : null}
    </div>
  );
}

function Appeal(props: { b: BanLine; involved: boolean; who: (id: string | null) => string; form: BanAnswerForm; errors: FieldError[]; csrf: string }) {
  const b = props.b;
  const first = (b.name ?? '').split(/\s+/)[0] || 'them';
  return (
    <>
      <Card label="Their appeal">
        <h2 class="h2">Their appeal</h2>
        <KeyValue
          rows={[
            ['Sent', b.appealedAt ? formatMoment(b.appealedAt) : ''],
            ['Answer by', b.appealDueAt ? formatDate(b.appealDueAt) : ''],
          ]}
        />
        <p class="p pre scam-body">{b.appealBody}</p>
      </Card>
      {b.appealOutcome ? (
        <Card label="Decision">
          <h2 class="h2">Decision</h2>
          <p class="p">
            {b.appealOutcome === 'lifted' ? 'Ban lifted' : 'Ban kept'}
            {b.appealDecidedAt ? `, ${formatDate(b.appealDecidedAt)}` : ''} by {props.who(b.appealDecidedBy)}.
          </p>
          <p class="p pre">{b.appealAnswer}</p>
        </Card>
      ) : props.involved ? (
        <Alert tone="warn" title="A trust lead with no part in the ban decides">
          You asked for or approved this ban, so you can’t decide its appeal.
        </Alert>
      ) : (
        <Card label="Decide">
          <h2 class="h2">Decide</h2>
          <form method="post" action={`/bans/${b.publicId}/decide`} class="stack" novalidate>
            <CsrfField token={props.csrf} />
            <RadioList
              id="outcome"
              legend="Decision"
              options={[
                ['lifted', 'Lift the ban: you agree, and they can sign in again'],
                ['kept', 'Keep the ban: it stands, and this is final'],
              ]}
              value={props.form.outcome}
              error={errFor(props.errors, 'outcome')}
            />
            <TextArea
              id="answer"
              label="Your answer, as they will read it"
              hint={`We email it word for word. Say what you checked and why. ${LOCK_APPEAL.answerMin} to ${num(LOCK_APPEAL.answerMax)} characters.`}
              value={props.form.answer}
              error={errFor(props.errors, 'answer')}
              rows={5}
              maxlength={LOCK_APPEAL.answerMax}
            />
            <div>
              <Button>Decide and email {first}</Button>
            </div>
          </form>
        </Card>
      )}
    </>
  );
}
