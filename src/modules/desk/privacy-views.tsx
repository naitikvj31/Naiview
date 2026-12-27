/** Privacy requests from members' privacy pages (B09, B10): answered within 15 days, word for word by email. */
import type { FieldError } from '../../platform/forms';
import { formatDate, maskEmail, num } from '../../platform/text';

const KIND_NAME: Record<string, string> = { 'application/pdf': 'PDF', 'image/png': 'PNG picture', 'image/jpeg': 'JPG picture' };
const size = (n: number) => (n >= 1_000_000 ? `${(n / 1_000_000).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1000))} KB`);
import { Alert, Button, Card, Chip, CsrfField, ErrorSummary, errFor, KeyValue, RadioList, TextArea } from '../../views/ui';
import { ASK, askLabel, type DeskAsk } from '../privacy';

const DAY = 86_400_000;

function Deadline(props: { a: DeskAsk; now: Date }) {
  if (props.a.status === 'answered') return <Chip tone="ok">Answered {props.a.answeredAt ? formatDate(props.a.answeredAt) : ''}</Chip>;
  const left = Math.ceil((props.a.dueAt.getTime() - props.now.getTime()) / DAY);
  if (left < 0) return <Chip tone="bad" icon="alert">Late by {num(-left)} {-left === 1 ? 'day' : 'days'}</Chip>;
  return <Chip tone={left <= 3 ? 'warn' : 'neutral'}>Answer by {formatDate(props.a.dueAt)}</Chip>;
}

const from = (a: DeskAsk) => (a.who ? `${a.who.firstName} · ${maskEmail(a.who.email)}` : 'An account that’s been deleted');

export function PrivacyAsksPage(props: { items: DeskAsk[]; counts: { open: number; answered: number }; show: 'open' | 'answered'; now: Date; done?: string }) {
  const tabs = [
    { show: 'open', label: 'Open', n: props.counts.open, href: '/privacy-requests' },
    { show: 'answered', label: 'Answered', n: props.counts.answered, href: '/privacy-requests?show=answered' },
  ];
  return (
    <>
      <div class="desk-head">
        <div>
          <h1 class="h1">Privacy requests</h1>
          <p class="sub">What members asked from their privacy page. Each got a number by email. Answer within {ASK.days} days.</p>
        </div>
      </div>
      {props.done ? (
        <Alert tone="ok" role="status">
          {props.done}
        </Alert>
      ) : null}
      <nav aria-label="Show" class="desk-filters">
        {tabs.map((t) => (
          <a href={t.href} class="desk-filter" aria-current={t.show === props.show ? 'true' : undefined}>
            {t.label} <span class="desk-filter-n">{num(t.n)}</span>
          </a>
        ))}
      </nav>
      {props.items.length === 0 ? (
        <Card>
          <p class="p">{props.show === 'open' ? 'No open requests.' : 'Nothing answered yet. Each request is deleted a year after its answer.'}</p>
        </Card>
      ) : (
        <ul class="stack scam-list">
          {props.items.map((a) => (
            <li>
              <Card>
                <div class="row row-between">
                  <h2 class="h3">
                    <a href={`/privacy-requests/${a.ref}`}>{a.ref}</a>
                  </h2>
                  <Deadline a={a} now={props.now} />
                </div>
                <p class="small">
                  {a.nominee ? 'Nominee: ' : ''}
                  {askLabel(a.kind)} · from {from(a)} · sent {formatDate(a.createdAt)}
                  {a.nominee && a.status === 'open' ? (a.nominee.proof ? ' · proof sent' : ' · waiting for proof') : ''}
                </p>
              </Card>
            </li>
          ))}
        </ul>
      )}
      <p class="small">{props.show === 'open' ? 'Soonest deadline first.' : 'Newest answer first.'} The 100 first are shown.</p>
    </>
  );
}

export function PrivacyAskPage(props: { a: DeskAsk; now: Date; answer: string; act: string; errors: FieldError[]; csrf: string }) {
  const a = props.a;
  return (
    <div class="stack stack-lg">
      <div class="desk-head">
        <div>
          <h1 class="h1">{a.ref}</h1>
          <p class="sub">{askLabel(a.kind)}</p>
        </div>
        <Deadline a={a} now={props.now} />
      </div>
      <ErrorSummary errors={props.errors} />
      <Card>
        <KeyValue
          rows={[
            ['From', from(a)],
            ['Asked for', askLabel(a.kind)],
            ['Sent', formatDate(a.createdAt)],
            ['Answer by', formatDate(a.dueAt)],
          ]}
        />
        <h2 class="h3">What they wrote</h2>
        <p class="p pre scam-body">{a.body || 'Nothing.'}</p>
      </Card>
      {a.nominee ? (
        <Card>
          <h2 class="h2">Nominee</h2>
          <p class="p">They say the person below named them as nominee and has died or can’t act for themselves. We checked that this account named their email.</p>
          <KeyValue
            rows={[
              ['About', a.nominee.about ? `${a.nominee.about.firstName} · ${maskEmail(a.nominee.about.email)}` : 'An account that’s been deleted'],
              ['Proof', a.nominee.proof ? `${KIND_NAME[a.nominee.proof.type] ?? 'File'}, ${size(a.nominee.proof.size)}, sent ${formatDate(a.nominee.proof.at)}` : a.status === 'open' ? 'Not sent yet' : 'Deleted with the answer'],
            ]}
          />
          {a.nominee.proof ? (
            <p class="p">
              <a href={`/privacy-requests/${a.ref}/proof`}>Download the proof</a>. Opening it is written to the audit log. Check it shows the death or the incapacity of the person named.
            </p>
          ) : null}
        </Card>
      ) : null}
      {a.status === 'open' ? (
        <Card>
          <h2 class="h2">Answer</h2>
          <form method="post" action={`/privacy-requests/${a.ref}/answer`} class="stack">
            <CsrfField token={props.csrf} />
            {a.nominee ? (
              <RadioList
                id="act"
                legend="What did you do?"
                options={[
                  ['delete', 'The proof is good: set their account to be deleted. Its owner gets the usual 30 days and an email.'],
                  ['copy', 'The proof is good: make a copy of their data that only the nominee can download.'],
                  ['none', 'Nothing: the proof isn’t enough, or none came.'],
                ]}
                value={props.act}
                error={errFor(props.errors, 'act')}
              />
            ) : null}
            <TextArea
              id="answer"
              label="Your answer, as they will read it"
              hint={`We email it word for word and show it on their privacy page. Say what you did, or why not. ${ASK.answerMin} to ${num(ASK.answerMax)} characters.`}
              value={props.answer}
              error={errFor(props.errors, 'answer')}
              rows={5}
              maxlength={ASK.answerMax}
            />
            <div>
              <Button>Send answer</Button>
            </div>
          </form>
        </Card>
      ) : (
        <Card>
          <h2 class="h2">Answer</h2>
          <p class="p pre">{a.answer}</p>
          <p class="small">Emailed {a.answeredAt ? formatDate(a.answeredAt) : ''}.</p>
        </Card>
      )}
    </div>
  );
}
