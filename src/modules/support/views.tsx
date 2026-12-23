/** Contact support (H02) and My tickets (H03). */
import type { FieldError } from '../../platform/forms';
import { formatMoment, num } from '../../platform/text';
import { Alert, Button, Card, Chip, CsrfField, ErrorSummary, errFor, FileField, KeyValue, LinkButton, RadioList, SelectField, TextArea, TextField } from '../../views/ui';
import { ARTICLES } from '../help';
import { ANSWERS, type As, type Business, FILE_ACCEPT, FILES, statusLabel, SUPPORT, TEAM_LABEL, TOPIC_LABEL, TOPICS, URGENT, URGENT_LABEL } from './domain';
import type { CaseLine, CaseView } from './service';

export interface NewForm {
  topic: string;
  product: string;
  subject: string;
  body: string;
  urgent: string;
}

/** Paragraphs and line breaks as the person typed them, without any markup from them. */
export function Body(props: { text: string }) {
  return (
    <>
      {props.text.split(/\n{2,}/).map((para) => (
        <p class="p">
          {para.split('\n').map((line, i) => (
            <>
              {i ? <br /> : null}
              {line}
            </>
          ))}
        </p>
      ))}
    </>
  );
}

function StatusChip(props: { c: Pick<CaseLine, 'status' | 'late' | 'manager'> }) {
  const withManager = props.c.manager && props.c.status === 'open';
  const tone = withManager || props.c.status === 'waiting' ? 'warn' : props.c.late ? 'bad' : props.c.status === 'open' ? 'blue' : props.c.status === 'solved' ? 'ok' : 'neutral';
  return <Chip tone={tone}>{withManager ? 'With a manager' : statusLabel(props.c.status, props.c.late)}</Chip>;
}

function WhenWeReply() {
  return (
    <Card label="When we reply">
      <h2 class="h2">When we reply</h2>
      <KeyValue
        rows={[
          ['Urgent', `Within ${SUPPORT.urgentHours} hours, any day`],
          ['Everything else', `Within ${SUPPORT.workingDays} working days, Monday to Friday`],
        ]}
      />
      <p class="small">A person reads every case. You see the reply time on each one.</p>
    </Card>
  );
}

function KeepItSafe() {
  return (
    <Card label="Keep it safe">
      <h2 class="h2">Keep it safe</h2>
      <ul class="checklist">
        <li>We refuse card numbers, passwords and codes in cases, so they never reach a person.</li>
        <li>Support never asks for passwords or codes, or to install anything.</li>
        <li>
          Got a message that says it’s from us? <a href="/trust/is-this-naiview">Check it</a> before you answer.
        </li>
      </ul>
    </Card>
  );
}

export function NewCasePage(props: {
  as: As;
  businesses: Business[];
  vendorId: string | null;
  form: NewForm;
  errors: FieldError[];
  maskedEmail: string;
  limited?: boolean;
  solved?: boolean;
  csrf: string;
}) {
  const biz = props.businesses.find((b) => b.vendorId === props.vendorId) ?? null;
  const choices: [string, string, boolean][] = [
    ...props.businesses.map((b): [string, string, boolean] => [`/support/new?as=business&b=${b.vendorId}`, `Business: ${b.name}`, props.as === 'business' && b.vendorId === props.vendorId]),
    ['/support/new?as=reviewer', 'Reviewer or buyer', props.as === 'reviewer'],
  ];
  const answers = [...new Set(TOPICS[props.as].flatMap(([k]) => ANSWERS[k] ?? []))].map((slug) => ARTICLES.find((a) => a.slug === slug)).filter((a) => !!a);
  const f = props.form;
  return (
    <div class="wrap">
      <div class="stack stack-sm">
        <h1 class="h1">Contact support</h1>
        <p class="sub">Tell us what went wrong. Most answers are in the help center; if not, a person replies.</p>
      </div>
      {props.solved ? (
        <Alert tone="ok" role="status" title="Glad that helped">
          We noted which article helped, so others find it faster. <a href="/help">Back to the help center</a>
        </Alert>
      ) : null}
      <div class="two-col">
        <div class="main">
          <Card label="Your case" id="case">
            {props.businesses.length ? (
              <nav class="auth-tabs" aria-label="You are">
                {choices.map(([href, label, on]) => (
                  <a href={href} aria-current={on ? 'page' : undefined}>
                    {label}
                  </a>
                ))}
              </nav>
            ) : null}
            {props.limited ? (
              <Alert tone="bad" role="alert">
                You’ve opened {SUPPORT.perDay} cases today. Add to one of them from My tickets, or try again tomorrow.
              </Alert>
            ) : null}
            <ErrorSummary errors={props.errors} />
            <form method="post" action="/support/new" class="stack" enctype="multipart/form-data" novalidate>
              <CsrfField token={props.csrf} />
              <input type="hidden" name="as" value={props.as} />
              {biz ? <input type="hidden" name="b" value={biz.vendorId} /> : null}
              <RadioList id="topic" legend="What is it about?" options={TOPICS[props.as]} value={f.topic} error={errFor(props.errors, 'topic')} />
              {props.as === 'reviewer' ? (
                <p class="small">
                  A message that says it’s from NaiView? <a href="/trust/is-this-naiview">Check it first</a>: it’s the quickest way to report a scam.
                </p>
              ) : null}
              {biz ? (
                <SelectField
                  id="product"
                  label="Which product?"
                  optional
                  hint="For widgets, reviews, removals and problems with one product."
                  options={biz.products.map((p) => [p.id, p.name])}
                  placeholder="Choose…"
                  value={f.product}
                  error={errFor(props.errors, 'product')}
                />
              ) : null}
              <TextField id="subject" label="Subject" hint={`${SUPPORT.subjectMin} to ${SUPPORT.subjectMax} characters.`} value={f.subject} error={errFor(props.errors, 'subject')} maxlength={SUPPORT.subjectMax} />
              <TextArea
                id="body"
                label="What happened?"
                hint={`${SUPPORT.bodyMin} to ${num(SUPPORT.bodyMax)} characters. What you did, what you expected, and what you saw. Never include passwords, codes or card numbers.`}
                value={f.body}
                error={errFor(props.errors, 'body')}
                rows={7}
                maxlength={SUPPORT.bodyMax}
              />
              <SelectField
                id="urgent"
                label="Is it urgent?"
                hint={`Urgent is answered within ${SUPPORT.urgentHours} hours, any day. Use it only for these.`}
                options={[['', 'No, it can wait for a normal reply'], ...URGENT.filter(([, , bizOnly]) => !bizOnly || props.as === 'business').map(([k, l]): [string, string] => [k, `Urgent: ${l}`])]}
                value={f.urgent}
                error={errFor(props.errors, 'urgent')}
              />
              <FileField
                id="files"
                label="Attach files"
                optional
                multiple
                accept={FILE_ACCEPT}
                hint={`Up to ${FILES.max}. PDF, PNG, JPG or TXT, 10 MB each. Hide anything private first.`}
                error={errFor(props.errors, 'files')}
              />
              <p class="small">We reply by email to {props.maskedEmail}, and you can follow the case in My tickets.</p>
              <div>
                <Button icon="mail">Send to support</Button>
              </div>
            </form>
          </Card>
        </div>
        <div class="side">
          {answers.length ? (
            <Card label="These might answer it">
              <h2 class="h2">These might answer it</h2>
              <p class="small muted">If one does, press That solved it. No ticket needed.</p>
              <ul class="stack stack-sm">
                {answers.map((a) => (
                  <li class="stack stack-xs">
                    <a href={`/help/${a.slug}`}>{a.title}</a>
                    <form method="post" action="/support/new/solved">
                      <CsrfField token={props.csrf} />
                      <input type="hidden" name="article" value={a.slug} />
                      <input type="hidden" name="as" value={props.as} />
                      <Button kind="secondary" size="sm" icon="check" label={`That solved it: ${a.title}`}>
                        That solved it
                      </Button>
                    </form>
                  </li>
                ))}
              </ul>
            </Card>
          ) : null}
          <WhenWeReply />
          <KeepItSafe />
        </div>
      </div>
    </div>
  );
}

export function CasesPage(props: { items: CaseLine[] }) {
  return (
    <div class="wrap">
      <div class="row row-between">
        <div class="stack stack-sm">
          <h1 class="h1">My tickets</h1>
          <p class="sub">Your cases with NaiView support: replies, ratings and reopening.</p>
        </div>
        <LinkButton href="/support/new" icon="plus">
          New ticket
        </LinkButton>
      </div>
      <div class="two-col">
        <div class="main">
          <Card label="Your tickets">
            {props.items.length ? (
              <div class="tbl-wrap">
                <table class="tbl">
                  <thead>
                    <tr>
                      <th>Case</th>
                      <th>Subject</th>
                      <th>Status</th>
                      <th>Opened</th>
                    </tr>
                  </thead>
                  <tbody>
                    {props.items.map((c) => (
                      <tr>
                        <td>
                          <a href={`/support/cases/${c.ref}`}>{c.ref}</a>
                        </td>
                        <td>{c.subject}</td>
                        <td>
                          <StatusChip c={c} />
                        </td>
                        <td>{formatMoment(c.createdAt)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p class="p">
                No tickets yet. Most answers are in the <a href="/help">help center</a>.
              </p>
            )}
          </Card>
        </div>
        <div class="side">
          <HowTicketsWork />
        </div>
      </div>
    </div>
  );
}

function HowTicketsWork() {
  return (
    <Card label="How tickets work">
      <h2 class="h2">How tickets work</h2>
      <KeyValue
        rows={[
          ['Open', 'We’re on it. Each ticket shows when we reply.'],
          ['Waiting on you', `We asked you something. It closes after ${SUPPORT.closeWaitingDays} days with no answer.`],
          ['Solved', `You can reopen it for ${SUPPORT.reopenDays} days.`],
          ['Closed', 'Kept for 2 years, then deleted.'],
          ['Late', 'If we miss the reply time, ask a manager.'],
          ['With a manager', 'A support manager is looking at it.'],
        ]}
      />
    </Card>
  );
}

export function CasePage(props: { c: CaseView; now: Date; sent?: boolean; done?: string; errors: FieldError[]; values: Record<string, string>; csrf: string }) {
  const c = props.c;
  const v = props.values;
  const open = c.status === 'open' || c.status === 'waiting';
  return (
    <div class="wrap">
      <p class="small">
        <a href="/support/cases">My tickets</a> › {c.ref}
      </p>
      <div class="stack stack-sm">
        <h1 class="h1">{c.subject}</h1>
        <p class="sub">
          {c.ref} · <StatusChip c={c} />
          {c.status === 'open' && c.dueAt ? (c.late ? ` We missed our reply time of ${formatMoment(c.dueAt)}.` : ` We reply by ${formatMoment(c.dueAt)}.`) : null}
        </p>
      </div>
      {props.sent ? (
        <Alert tone="ok" role="status" title={`Sent. Your case is ${c.ref}.`}>
          We emailed you the case number. {c.dueAt ? `A person replies by ${formatMoment(c.dueAt)}.` : null}
        </Alert>
      ) : null}
      {props.done ? (
        <Alert tone="ok" role="status">
          {props.done}
        </Alert>
      ) : null}
      <ErrorSummary errors={props.errors} />
      <div class="two-col">
        <div class="main">
          <Card label="Messages">
            <h2 class="h2">Messages</h2>
            <ol class="stack">
              {c.messages.map((m) => (
                <li>
                  <p class="small">
                    <strong>{m.name}</strong> · {formatMoment(m.at)}
                  </p>
                  <Body text={m.body} />
                </li>
              ))}
            </ol>
          </Card>
          {c.files.length ? (
            <Card label="Files you sent">
              <h2 class="h2">Files you sent</h2>
              <ul class="small-list">
                {c.files.map((f, i) => (
                  <li>
                    <a href={`/support/cases/${c.ref}/files/${f.id}`} target="_blank" rel="noopener">
                      Open file {i + 1}
                    </a>{' '}
                    · {f.label}
                  </li>
                ))}
              </ul>
              <p class="small muted">Only NaiView Support opens them. We delete them when the case closes.</p>
            </Card>
          ) : null}
          {open ? (
            <Card label="Reply" id="reply">
              <h2 class="h2">Reply</h2>
              <form method="post" action={`/support/cases/${c.ref}/reply`} class="stack" novalidate>
                <CsrfField token={props.csrf} />
                <TextArea
                  id="reply"
                  label="Your reply"
                  hint={`${SUPPORT.replyMin} to ${num(SUPPORT.replyMax)} characters. Never include passwords, codes or card numbers.`}
                  value={v.reply}
                  error={errFor(props.errors, 'reply')}
                  rows={5}
                  maxlength={SUPPORT.replyMax}
                />
                <div>
                  <Button>Send reply</Button>
                </div>
              </form>
            </Card>
          ) : null}
          {c.late && !c.manager ? (
            <Card label="Ask a manager" id="manager">
              <h2 class="h2">Ask a manager</h2>
              <p class="p">We missed the reply time we gave you. A support manager will look at this case.</p>
              <form method="post" action={`/support/cases/${c.ref}/manager`} class="stack" novalidate>
                <CsrfField token={props.csrf} />
                <TextArea
                  id="why"
                  label="What should the manager know?"
                  hint={`${SUPPORT.managerMin} to ${SUPPORT.managerMax} characters.`}
                  value={v.why}
                  error={errFor(props.errors, 'why')}
                  rows={3}
                  maxlength={SUPPORT.managerMax}
                />
                <div>
                  <Button kind="secondary">Send to a manager</Button>
                </div>
              </form>
            </Card>
          ) : null}
          {c.manager && c.status === 'open' ? <Alert tone="info">A manager has this case too.</Alert> : null}
          {c.status === 'solved' ? (
            <Card label="Did this solve it?" id="reopen">
              <h2 class="h2">Did this solve it?</h2>
              <p class="p">
                If not, tell us what’s still wrong and the case opens again. You can do this until {c.reopenUntil ? formatMoment(c.reopenUntil) : 'it closes'}.
              </p>
              <form method="post" action={`/support/cases/${c.ref}/reopen`} class="stack" novalidate>
                <CsrfField token={props.csrf} />
                <TextArea
                  id="still"
                  label="What’s still wrong?"
                  hint={`${SUPPORT.reopenMin} to ${SUPPORT.reopenMax} characters.`}
                  value={v.still}
                  error={errFor(props.errors, 'still')}
                  rows={3}
                  maxlength={SUPPORT.reopenMax}
                />
                <div>
                  <Button kind="secondary">Reopen ticket</Button>
                </div>
              </form>
            </Card>
          ) : null}
          {c.status === 'closed' ? (
            <Card label="Closed">
              <p class="p">This case is closed, so it can’t be reopened. Start a new ticket and mention {c.ref}; we link the two.</p>
              <LinkButton href="/support/new" kind="secondary" icon="plus">
                New ticket
              </LinkButton>
            </Card>
          ) : null}
          {(c.status === 'solved' || c.status === 'closed') && c.rating === null ? (
            <Card label="How was our support?" id="rate">
              <h2 class="h2">How was our support?</h2>
              <form method="post" action={`/support/cases/${c.ref}/rate`} class="stack" novalidate>
                <CsrfField token={props.csrf} />
                <RadioList
                  id="rating"
                  legend="1 is poor, 5 is great."
                  options={[
                    ['5', '5, great'],
                    ['4', '4'],
                    ['3', '3'],
                    ['2', '2'],
                    ['1', '1, poor'],
                  ]}
                  value={v.rating}
                  error={errFor(props.errors, 'rating')}
                />
                <TextArea id="said" label="Anything to add?" optional hint={`Up to ${SUPPORT.ratingTextMax} characters.`} value={v.said} error={errFor(props.errors, 'said')} rows={3} maxlength={SUPPORT.ratingTextMax} />
                <div>
                  <Button kind="secondary">Send rating</Button>
                </div>
              </form>
            </Card>
          ) : null}
          {c.rating !== null ? <p class="small">You rated this case {c.rating} out of 5. Thank you.</p> : null}
        </div>
        <div class="side">
          <Card label="About this case">
            <h2 class="h2">About this case</h2>
            <KeyValue
              rows={[
                ['Topic', TOPIC_LABEL[c.topic] ?? c.topic],
                ...(c.business ? [['Business', c.business] as [string, string]] : []),
                ...(c.product ? [['Product', c.product] as [string, string]] : []),
                ...(c.urgent ? [['Urgent', URGENT_LABEL[c.urgent] ?? c.urgent] as [string, string]] : []),
                ...(c.team ? [['With', `Our ${TEAM_LABEL[c.team] ?? c.team} team`] as [string, string]] : []),
                ['Opened', formatMoment(c.createdAt)],
              ]}
            />
          </Card>
          <HowTicketsWork />
        </div>
      </div>
    </div>
  );
}
