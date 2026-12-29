/** Privacy requests from members' privacy pages (B09, B10): answered within 15 days, word for word by email. */
import type { FieldError } from '../../platform/forms';
import { formatDate, formatMoment, maskEmail, num } from '../../platform/text';
import { currentZone, zoneLabel } from '../../platform/zone';

const KIND_NAME: Record<string, string> = { 'application/pdf': 'PDF', 'image/png': 'PNG picture', 'image/jpeg': 'JPG picture' };
const size = (n: number) => (n >= 1_000_000 ? `${(n / 1_000_000).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1000))} KB`);
import { Alert, Button, Card, Chip, CsrfField, ErrorSummary, errFor, KeyValue, LinkButton, RadioList, TextArea, TextField } from '../../views/ui';
import type { PersonView } from '../identity';
import type { HeldExport } from '../sales';
import { ASK, askLabel, type DeskAsk, EMAILED, EMAILED_KINDS } from '../privacy';

const DAY = 86_400_000;

function Deadline(props: { a: DeskAsk; now: Date }) {
  if (props.a.emailed?.outcome === 'unconfirmed' || props.a.emailed?.outcome === 'not_me') return <Chip tone="neutral">Closed {props.a.answeredAt ? formatDate(props.a.answeredAt) : ''}</Chip>;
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
          <p class="sub">What members asked from their privacy page. Each got a number by email. Requests people emailed us are here too. Answer within {ASK.days} days.</p>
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
                  {askLabel(a.kind)} · from {from(a)} · {a.emailed ? 'emailed' : 'sent'} {formatDate(a.emailed?.arrivedAt ?? a.createdAt)}
                  {a.emailed && a.status === 'open' ? (a.emailed.confirmedAt ? ' · confirmed, needs a second person' : ' · waiting for them to confirm') : ''}
                  {a.nominee && a.status === 'open' ? (a.nominee.proof ? ' · proof sent' : ' · waiting for proof') : ''}
                </p>
              </Card>
            </li>
          ))}
        </ul>
      )}
      <p class="small">{props.show === 'open' ? 'Soonest deadline first.' : 'Newest answer first.'} The 100 first are shown.</p>
      <EmailedHelp />
    </>
  );
}

/** The same words whether or not the address has an account, so an answer never tells a stranger that one exists. */
const REPLY =
  'Thanks for writing. If this address belongs to a NaiView account that can’t sign in, we’ve emailed it a link to confirm the request. If your account can sign in, please ask from Your data and privacy there. We can’t say more by email.';

function EmailedHelp() {
  return (
    <Card class="stack stack-sm" label="Someone emailed privacy@naiview.com">
      <h2 class="h2">Someone emailed privacy@naiview.com</h2>
      <p class="p">Find the account. If it’s banned, log the request from its page: we email a link to the account’s own address, and nothing happens until they confirm there. Never act on the email alone.</p>
      <p class="p">Send everyone this reply, account or not:</p>
      <p class="p pre scam-body">{REPLY}</p>
      <div>
        <LinkButton href="/people" kind="secondary">
          Find the account
        </LinkButton>
        <LinkButton href="/privacy-requests/sales-contact" kind="ghost">
          Look in sales contacts
        </LinkButton>
      </div>
    </Card>
  );
}

export function SalesContactPage(props: { address: string; errors: FieldError[]; found?: HeldExport[]; erased?: number; csrf: string }) {
  const { found } = props;
  const yes = (v: boolean) => (v ? 'yes' : 'no');
  return (
    <>
      <p class="small">
        <a href="/privacy-requests">Privacy requests</a> › Sales contacts
      </p>
      <div class="desk-head">
        <div>
          <h1 class="h1">What sales holds about someone</h1>
          <p class="sub">For people at a business who write to privacy@naiview.com. They may have no NaiView account.</p>
        </div>
      </div>
      {props.erased === undefined ? null : (
        <Alert tone="ok" role="status">
          {props.erased ? 'Deleted, with the notes that name them. Sales can’t add that address again.' : 'Sales held nothing. The address is on the do-not-contact list now.'}
        </Alert>
      )}
      <ErrorSummary errors={props.errors} />
      <Card class="stack">
        <form method="post" action="/privacy-requests/sales-contact" class="stack" novalidate>
          <CsrfField token={props.csrf} />
          <TextField id="address" label="Email or phone" value={props.address} maxlength={254} autocomplete="off" error={errFor(props.errors, 'address')} />
          <div>
            <Button kind="secondary">Look it up</Button>
          </div>
        </form>
        <p class="small">Reply only to the address you looked up, never to another one that asks about it. Each lookup is logged.</p>
      </Card>
      {found ? (
        <Card class="stack" label="What we hold">
          <h2 class="h2">{found.length ? 'What we hold' : 'Sales holds nothing about this address'}</h2>
          {found.map((h) => (
            <p class="p pre scam-body">
              {[
                `Company: ${h.company}`,
                `Name: ${h.name}`,
                ...(h.jobTitle ? [`Job title: ${h.jobTitle}`] : []),
                ...(h.email ? [`Email: ${h.email}`] : []),
                ...(h.phone ? [`Phone: ${h.phone}`] : []),
                `Where we got it: ${h.whereItCameFrom}`,
                `Why we hold it: ${h.whyWeHoldIt}`,
                `Agreed to emails: ${yes(h.agreedToEmail)}. Agreed to calls: ${yes(h.agreedToCalls)}.`,
                `Added: ${formatDate(h.addedAt)}. Deleted by: ${formatDate(h.deletedBy)}.`,
                ...h.notesThatNameThem.map((n) => `Note, ${formatDate(n.at)}: ${n.note}`),
              ].join('\n')}
            </p>
          ))}
          <form method="post" action="/privacy-requests/sales-contact" class="stack">
            <CsrfField token={props.csrf} />
            <input type="hidden" name="address" value={props.address} />
            <input type="hidden" name="do" value="delete" />
            <p class="p">{found.length ? 'If they asked us to delete it, this removes the contact and every note that names them, and keeps sales from adding them again.' : 'If they asked us never to write, this puts the address on the do-not-contact list.'}</p>
            <div>
              <Button kind="danger">{found.length ? 'Delete and never contact again' : 'Never contact this address'}</Button>
            </div>
          </form>
        </Card>
      ) : null}
    </>
  );
}

export interface LogEmailedForm {
  kind: string;
  received: string;
}

export function LogEmailedPage(props: { person: PersonView; form: LogEmailedForm; errors: FieldError[]; problem?: string; csrf: string }) {
  const { person: p, form: f, errors: e } = props;
  return (
    <div class="stack stack-lg">
      <div class="desk-head">
        <div>
          <h1 class="h1">Log an emailed request</h1>
          <p class="sub">
            For <a href={`/people/${p.id}`}>{p.name ?? 'a member with no name yet'}</a> · {p.emailMasked}
          </p>
        </div>
      </div>
      <ErrorSummary errors={e} />
      {props.problem ? (
        <Alert tone="bad" role="alert">
          {props.problem}
        </Alert>
      ) : null}
      <Card>
        <form method="post" action="/privacy-requests/new" class="stack" novalidate>
          <CsrfField token={props.csrf} />
          <input type="hidden" name="person" value={p.id} />
          <RadioList id="kind" legend="What they asked for" options={EMAILED_KINDS.map(([k, l]): [string, string] => [k, l])} value={f.kind} error={errFor(e, 'kind')} />
          <TextField
            id="received"
            type="datetime-local"
            label="When their email arrived"
            optional
            hint={`Leave it blank for now. In ${zoneLabel(currentZone())} time, up to ${EMAILED.backdateDays} days back. The ${ASK.days} days run from then.`}
            value={f.received}
            error={errFor(e, 'received')}
          />
          <p class="small">
            We email a link to the account’s own address, whatever address they wrote from. It works for {EMAILED.linkHours} hours. An address gets {EMAILED.sendsMax} links in {EMAILED.windowDays} days at most.
          </p>
          <div>
            <Button>Log and send the link</Button>
          </div>
        </form>
      </Card>
    </div>
  );
}

type Emailed = NonNullable<DeskAsk['emailed']>;

export function EmailedAskPage(props: {
  a: DeskAsk; e: Emailed; names: Map<string, string>; me: string; ownedAlone: string[]; now: Date; answer: string; errors: FieldError[]; problem?: string; done?: string; csrf: string;
}) {
  const { a, e } = props;
  const who = (id: string) => (id === props.me ? 'You' : (props.names.get(id) ?? 'A former colleague'));
  const del = e.kind === 'emailed_delete';
  return (
    <div class="stack stack-lg">
      <div class="desk-head">
        <div>
          <h1 class="h1">{a.ref}</h1>
          <p class="sub">{askLabel(a.kind)}</p>
        </div>
        <Deadline a={a} now={props.now} />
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
      <Card>
        <KeyValue
          rows={[
            ['Account', a.who ? <a href={`/people/${e.userId}`}>{from(a)}</a> : from(a)],
            ['Their email came', formatMoment(e.arrivedAt)],
            ['Logged', `${who(e.loggedBy)}, ${formatMoment(a.createdAt)}`],
            ['Answer by', formatDate(a.dueAt)],
            ['Links sent', num(e.links)],
            ['Confirmed', e.confirmedAt ? formatMoment(e.confirmedAt) : 'No'],
            ...(del && e.confirmedAt ? [['Published reviews', e.keepReviews ? 'Stay, as “Former member”' : 'Deleted with the account'] as [string, string]] : []),
          ]}
        />
      </Card>
      {a.status === 'answered' ? (
        <Card>
          <h2 class="h2">Outcome</h2>
          <p class="p pre">{a.answer}</p>
          {e.answeredBy ? (
            <p class="small">
              {e.outcome === 'done' ? 'Approved' : e.outcome === 'turned_down' ? 'Turned down' : 'Closed'} by {who(e.answeredBy)}.
            </p>
          ) : null}
        </Card>
      ) : e.confirmedAt ? (
        <ApproveCard {...props} />
      ) : (
        <Card label="Waiting for them">
          <h2 class="h2">Waiting for them</h2>
          <p class="p">
            {e.linkUntil && e.linkUntil > props.now ? `The link in their email works until ${formatMoment(e.linkUntil)}.` : 'Their link has ended.'} {del ? 'After they confirm, a second person approves it.' : 'When they confirm, the copy is made and a link that works once goes to the same address. You won’t see the copy.'}
          </p>
          <p class="small">If nobody confirms by {formatDate(a.dueAt)}, it closes by itself.</p>
          <div class="row">
            <form method="post" action={`/privacy-requests/${a.ref}/resend`}>
              <CsrfField token={props.csrf} />
              <Button kind="secondary">Send a new link</Button>
            </form>
            <form method="post" action={`/privacy-requests/${a.ref}/close`}>
              <CsrfField token={props.csrf} />
              <Button kind="ghost">Close it</Button>
            </form>
          </div>
        </Card>
      )}
    </div>
  );
}

function ApproveCard(props: { a: DeskAsk; e: Emailed; me: string; ownedAlone: string[]; answer: string; errors: FieldError[]; csrf: string }) {
  const { a, e } = props;
  const mine = e.loggedBy === props.me;
  return (
    <>
      <Card label="Needs a second person">
        <h2 class="h2">Needs a second person</h2>
        <p class="p">
          {mine
            ? 'You logged this request, so someone else on the privacy desk approves it.'
            : 'They confirmed from their own email address. Approving sets the account to be deleted in 30 days and emails them the date, with a link to keep it. If they have an open appeal then, it’s decided first.'}
        </p>
        {props.ownedAlone.length ? <Alert tone="warn">They’re the only owner of {props.ownedAlone.join(', ')}. After the deletion it has no owner on NaiView.</Alert> : null}
        {mine ? null : (
          <form method="post" action={`/privacy-requests/${a.ref}/approve`}>
            <CsrfField token={props.csrf} />
            <Button kind="danger">Approve the deletion</Button>
          </form>
        )}
      </Card>
      <Card>
        <h2 class="h2">Or turn it down</h2>
        <form method="post" action={`/privacy-requests/${a.ref}/answer`} class="stack">
          <CsrfField token={props.csrf} />
          <TextArea
            id="answer"
            label="Your answer, as they will read it"
            hint={`We email it word for word. Say why. ${ASK.answerMin} to ${num(ASK.answerMax)} characters.`}
            value={props.answer}
            error={errFor(props.errors, 'answer')}
            rows={5}
            maxlength={ASK.answerMax}
          />
          <div>
            <Button kind="secondary">Turn it down</Button>
          </div>
        </form>
      </Card>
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
