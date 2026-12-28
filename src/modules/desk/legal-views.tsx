/** Legal requests (Y07): the list with this quarter's numbers, logging one, and one request with its decision. */
import type { FieldError } from '../../platform/forms';
import { formatMoment, num, plural } from '../../platform/text';
import { currentZone, zoneLabel } from '../../platform/zone';
import { Alert, Button, Card, Checkbox, Chip, CsrfField, ErrorSummary, errFor, KeyValue, LinkButton, RadioList, TextArea, TextField, type Tone } from '../../views/ui';
import { COPY_NOTE, reviewRef, STATUS_LABEL } from '../reviews';
import {
  canLift,
  type CopyPart,
  type DecideForm,
  decisionName,
  decisionsFor,
  isOfficial,
  kindName,
  LEGAL,
  LEGAL_KINDS,
  LEGAL_STATUS,
  type LegalFile,
  type LegalLine,
  type LegalQuarter,
  type LegalRequest,
  legalRef,
  type LiftForm,
  type LogForm,
} from '../safety';
import { AnswersCard, AskCard, CopyrightCard, CopyrightFields, partOf } from './legal-notice-views';

const HOUR = 3_600_000;
const STATUS_TONE: Record<LegalRequest['status'], Tone> = { open: 'warn', waiting: 'blue', answered: 'ok' };

const left = (ms: number) => {
  const h = Math.max(1, Math.round(Math.abs(ms) / HOUR));
  return h < 72 ? `${h} h` : `${Math.round(h / 24)} days`;
};

function Deadline(props: { x: LegalRequest; replyBy?: Date | null; now: Date }) {
  const { x, now } = props;
  // After a counter-notice, the clock that matters is the claimant's.
  if (props.replyBy && !x.endedAt) {
    const ms = props.replyBy.getTime() - now.getTime();
    return ms > 0 ? <Chip tone="warn">Court case: {left(ms)} left</Chip> : <Chip tone="blue">Can be put back</Chip>;
  }
  if (x.status === 'answered') {
    const late = x.answeredAt && x.answeredAt.getTime() > x.dueAt.getTime();
    return <Chip tone={late ? 'warn' : 'ok'}>{late ? `Answered ${left(x.answeredAt!.getTime() - x.dueAt.getTime())} late` : 'Answered in time'}</Chip>;
  }
  const ms = x.dueAt.getTime() - now.getTime();
  if (ms < 0) return <Chip tone="bad" icon="alert">Late by {left(ms)}</Chip>;
  return <Chip tone={ms < 12 * HOUR ? 'bad' : 'warn'}>{left(ms)} left</Chip>;
}

const title = (x: Pick<LegalRequest, 'number' | 'kind'>) => `${legalRef(x.number)}: ${kindName(x.kind)}`;

export function LegalRequestsPage(props: { items: LegalLine[]; counts: { active: number; answered: number }; show: 'active' | 'answered'; now: Date; quarter: LegalQuarter; done?: string }) {
  const q = props.quarter;
  const tabs = [
    { show: 'active', label: 'Open', n: props.counts.active, href: '/legal-requests' },
    { show: 'answered', label: 'Answered', n: props.counts.answered, href: '/legal-requests?show=answered' },
  ];
  return (
    <>
      <div class="desk-head">
        <div>
          <h1 class="h1">Legal requests</h1>
          <p class="sub">Court orders, government notices, police requests and copyright notices. Deadlines follow India’s IT Rules 2021, the BNSS and the Copyright Rules 2013; our lawyers recheck them every quarter.</p>
        </div>
        <LinkButton href="/legal-requests/new" icon="plus">
          Log a request
        </LinkButton>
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
          <p class="p">{props.show === 'active' ? 'No open requests.' : 'Nothing answered yet. Each request is kept 3 years after its case ends.'}</p>
        </Card>
      ) : (
        <ul class="stack scam-list">
          {props.items.map((x) => (
            <li>
              <Card>
                <div class="row row-between">
                  <h2 class="h3">
                    <a href={`/legal-requests/${x.number}`}>{title(x)}</a>
                  </h2>
                  <span class="row">
                    <Chip tone={STATUS_TONE[x.status]}>{LEGAL_STATUS[x.status]}</Chip>
                    <Deadline x={x} replyBy={x.replyBy} now={props.now} />
                  </span>
                </div>
                <p class="small">
                  {x.about} · from {x.sender} · due {formatMoment(x.dueAt)}
                </p>
              </Card>
            </li>
          ))}
        </ul>
      )}
      <p class="small">{props.show === 'active' ? 'Soonest deadline first.' : 'Newest answer first.'} The 100 first are shown.</p>
      <Card label={`Transparency report, ${q.name}`}>
        <h2 class="h2">Transparency report, {q.name}</h2>
        <p class="small">Every request received this quarter counts, answered or not.</p>
        <KeyValue
          rows={[
            ['Requests', num(q.total)],
            ...q.kinds.map(([k, n]): [string, string] => [k, num(n)]),
            ...q.decisions.map(([d, n]): [string, string] => [`Answered: ${d}`, num(n)]),
            ['Reviews removed', num(q.removed)],
            ['Reviews hidden in India', num(q.hidden)],
            ['Review parts removed for copyright', num(q.parts)],
            ['Answered late or late now', num(q.late)],
          ]}
        />
      </Card>
    </>
  );
}

const KIND_OPTIONS: [string, string][] = LEGAL_KINDS.map(([k, name, due]) => [k, `${name}: ${due.toLowerCase()}`]);

export function LogLegalPage(props: { form: LogForm; errors: FieldError[]; csrf: string }) {
  const f = props.form;
  const e = props.errors;
  return (
    <div class="stack stack-lg">
      <div class="desk-head">
        <div>
          <h1 class="h1">Log a request</h1>
          <p class="sub">Its deadline runs from when it arrived, not from now.</p>
        </div>
      </div>
      <ErrorSummary errors={e} />
      <Card>
        <form method="post" action="/legal-requests/new" class="stack">
          <CsrfField token={props.csrf} />
          <RadioList id="kind" legend="What kind of request" options={KIND_OPTIONS} value={f.kind} error={errFor(e, 'kind')} />
          <TextField id="from" label="Who sent it" hint="With the order or notice number, like Delhi High Court, CS(OS) 812/2026." value={f.from} error={errFor(e, 'from')} maxlength={LEGAL.fromMax} />
          <TextField id="about" label="What it’s about" hint="Like 2 reviews of Shree Caterers." value={f.about} error={errFor(e, 'about')} maxlength={LEGAL.aboutMax} />
          <TextField id="ask" label="What they ask for" hint="Like Take down for now (interim order)." value={f.ask} error={errFor(e, 'ask')} maxlength={LEGAL.askMax} />
          <TextField
            id="received"
            type="datetime-local"
            label="When it arrived"
            optional
            hint={`Leave it blank for now. In ${zoneLabel(currentZone())} time, up to ${LEGAL.backdateDays} days back.`}
            value={f.received}
            error={errFor(e, 'received')}
          />
          <TextArea
            id="reviews"
            label="Reviews it names"
            optional
            hint={`Review numbers like R-8F2K04XA, or review links. Up to ${LEGAL.maxReviews}. Approving a removal takes these down.`}
            value={f.reviews}
            error={errFor(e, 'reviews')}
            rows={3}
          />
          <CopyrightFields form={f} errors={e} />
          <div>
            <Button>Log request</Button>
          </div>
        </form>
      </Card>
    </div>
  );
}

const RULES = [
  'Confirm the official channel for every request. For court orders, government notices and police requests, also check the order number with the source before removing or sharing anything.',
  'A business saying a review is false, without a court order, can’t get it removed.',
  'A government notice applies in India: hide it in India, not everywhere.',
  'A police request asks for data, not removal. Data goes only to police or a court, and only what was asked for.',
  'A court order or government notice is followed, or our lawyers challenge it.',
  'A copyright notice takes down only the part of the review it names. If the reviewer sends a counter-notice and the claimant shows no court case within 14 days, the part can go back up.',
  'Removing, hiding or sharing data needs a second person. Nothing changes until they approve.',
];

/** What approving will do, in plain words, so the second person knows before they press it. */
function approveText(x: LegalRequest, live: number, part: CopyPart | undefined, review: { there: boolean; shared: boolean }): string {
  if (part && x.decision === 'remove') {
    if (!review.there) return 'The review it names is already gone, so approving only records it.';
    const hears = 'The reviewer gets an email on how to send a counter-notice.';
    if (review.shared) return `An earlier copyright notice already took down ${partOf(part)} of the review. Approving keeps it down until both cases end. ${hears}`;
    const now = `Approving now replaces ${partOf(part)} of the review with “${COPY_NOTE}” ${hears}`;
    return live ? now : `The review isn’t up right now, but it could go live later. ${now}`;
  }
  if (x.decision === 'remove') return live ? `Approving takes down ${plural(live, 'review')} now and adds a note in their place.` : 'The reviews it names are already gone, so approving only records it.';
  if (x.decision === 'hide_in') return live ? `Approving hides ${plural(live, 'review')} from visitors in India now. People elsewhere still see ${live === 1 ? 'it' : 'them'}.` : 'The reviews it names are already gone, so approving only records it.';
  return 'Approving records it. Send only the data asked for, through the official channel. NaiView doesn’t send it for you.';
}

export function LegalFilePage(props: {
  file: LegalFile;
  reviews: { publicId: string; status: string }[];
  me: string;
  now: Date;
  csrf: string;
  form: DecideForm;
  lift: LiftForm;
  claim: string;
  court: string;
  errors: FieldError[];
  done?: string;
}) {
  const { x, names, notice } = props.file;
  const e = props.errors;
  const f = props.form;
  const who = (id: string | null) => (id ? (names.get(id) ?? 'Former team member') : '');
  const live = props.reviews.filter((r) => r.status === 'published' || r.status === 'flagged').length;
  const reviewList = props.reviews.length ? (
    <ul class="plain">
      {props.reviews.map((r) => (
        <li>
          {reviewRef(r.publicId)} · {STATUS_LABEL[r.status]?.[0] ?? r.status}
        </li>
      ))}
    </ul>
  ) : (
    'None'
  );
  const decided = x.decision ? (
    <KeyValue
      rows={[
        ['Decision', decisionName(x.decision, x.kind)],
        ['Decided by', `${who(x.decidedBy)}, ${x.decidedAt ? formatMoment(x.decidedAt) : ''}`],
        ...(x.approvedBy ? [['Approved by', who(x.approvedBy)] as [string, string]] : []),
        ...(x.answeredAt ? [['Answered', formatMoment(x.answeredAt)] as [string, string]] : []),
        ...(x.decision === 'remove' && x.status === 'answered' ? [[x.kind === 'copyright' ? 'Parts removed' : 'Reviews removed', num(x.removed)] as [string, string]] : []),
        ...(x.decision === 'hide_in' && x.status === 'answered' ? [['Reviews hidden in India', num(x.removed)] as [string, string]] : []),
        ['Order number checked', x.numberChecked ? 'Yes' : 'No'],
        ['Reviewer', x.tell ? (x.kind === 'copyright' ? 'Told, with how to send a counter-notice' : 'Told, with how to contest it') : `Not told. The order says: “${x.gag}”`],
        ['Note', x.note],
      ]}
    />
  ) : null;
  return (
    <div class="stack stack-lg">
      <div class="desk-head">
        <div>
          <h1 class="h1">{title(x)}</h1>
          <p class="sub">{x.about}</p>
        </div>
        <span class="row">
          <Chip tone={STATUS_TONE[x.status]}>{LEGAL_STATUS[x.status]}</Chip>
          <Deadline x={x} replyBy={notice?.replyBy} now={props.now} />
        </span>
      </div>
      {props.done ? (
        <Alert tone="ok" role="status">
          {props.done}
        </Alert>
      ) : null}
      <ErrorSummary errors={e} />
      <Card>
        <KeyValue
          rows={[
            ['From', x.sender],
            ['They ask', x.ask],
            ['Received', formatMoment(x.receivedAt)],
            ['Due', `${formatMoment(x.dueAt)} (${LEGAL_KINDS.find(([k]) => k === x.kind)![2].toLowerCase()})`],
            ['Reviews named', reviewList],
            ['Logged by', who(props.file.createdBy)],
          ]}
        />
      </Card>
      {x.kind === 'business' && x.status === 'open' && !x.claimAskedAt && live > 0 ? <AskCard x={x} claim={props.claim} errors={e} csrf={props.csrf} /> : null}
      {props.file.answers.length ? <AnswersCard x={x} answers={props.file.answers} now={props.now} who={who} /> : null}
      {x.status === 'open' ? (
        <Card label="Decide">
          <h2 class="h2">Decide</h2>
          <form method="post" action={`/legal-requests/${x.number}/decide`} class="stack">
            <CsrfField token={props.csrf} />
            <Checkbox id="source" label="We confirmed it came through an official channel" checked={f.source} error={errFor(e, 'source')} />
            {isOfficial(x.kind) ? (
              <Checkbox id="number" label="We checked the order or notice number with the court or department" hint="Needed before removing, hiding or sharing." checked={f.number} error={errFor(e, 'number')} />
            ) : null}
            <RadioList id="decision" legend="Decision" options={decisionsFor(x.kind)} value={f.decision} error={errFor(e, 'decision')} />
            <Checkbox id="tell" label="Tell the reviewer" hint="For a removal they get an email saying why, and how to contest it." checked={f.tell} error={errFor(e, 'tell')} />
            <TextArea
              id="gag"
              label="If the order says not to tell them, quote that part"
              optional
              hint={`Only when “Tell the reviewer” is off. ${LEGAL.gagMin} to ${LEGAL.gagMax} characters.`}
              value={f.gag}
              error={errFor(e, 'gag')}
              rows={2}
              maxlength={LEGAL.gagMax}
            />
            <TextArea
              id="note"
              label="Note on why"
              hint={`Seen by the team only. ${LEGAL.noteMin} to ${LEGAL.noteMax} characters.`}
              value={f.note}
              error={errFor(e, 'note')}
              rows={3}
              maxlength={LEGAL.noteMax}
              minChars={LEGAL.noteMin}
            />
            <div>
              <Button>Save decision</Button>
            </div>
          </form>
          <h3 class="h3">Rules</h3>
          <ul class="small">
            {RULES.map((r) => (
              <li>{r}</li>
            ))}
          </ul>
        </Card>
      ) : null}
      {x.status === 'waiting' ? (
        <Card label="Waiting for a second approver">
          <h2 class="h2">Waiting for a second approver</h2>
          {decided}
          {x.decidedBy === props.me ? (
            <p class="p">You decided this, so someone else on the legal desk approves it. Nothing changes until they do.</p>
          ) : (
            <p class="p">{approveText(x, live, notice?.part, { there: props.reviews.some((r) => r.status !== 'withdrawn'), shared: !!notice?.shared })}</p>
          )}
          <div class="row">
            {x.decidedBy === props.me ? null : (
              <form method="post" action={`/legal-requests/${x.number}/approve`}>
                <CsrfField token={props.csrf} />
                <Button>Approve: {decisionName(x.decision!, x.kind).replace(/^./, (ch) => ch.toLowerCase())}</Button>
              </form>
            )}
            <form method="post" action={`/legal-requests/${x.number}/send-back`}>
              <CsrfField token={props.csrf} />
              <Button kind="secondary">Send back</Button>
            </form>
          </div>
        </Card>
      ) : null}
      {x.status === 'answered' ? (
        <Card label="Answered">
          <h2 class="h2">Answered</h2>
          {decided}
          {x.decision === 'share' ? <p class="small">The data went out by hand, through the official channel.</p> : null}
        </Card>
      ) : null}
      {notice ? <CopyrightCard x={x} n={notice} now={props.now} court={props.court} errors={e} csrf={props.csrf} who={who} /> : null}
      {x.liftedAt ? (
        <Card label="Hide lifted">
          <h2 class="h2">Hide lifted</h2>
          <KeyValue
            rows={[
              ['Asked by', `${who(x.liftAskedBy)}, ${x.liftAskedAt ? formatMoment(x.liftAskedAt) : ''}`],
              ['Approved by', `${who(x.liftedBy)}, ${formatMoment(x.liftedAt)}`],
              ['Reviews shown in India again', num(x.lifted)],
              ['Note', x.liftNote],
            ]}
          />
        </Card>
      ) : canLift(x) && x.liftAskedBy ? (
        <Card label="Waiting to lift the hide">
          <h2 class="h2">Waiting to lift the hide</h2>
          <KeyValue
            rows={[
              ['Asked by', `${who(x.liftAskedBy)}, ${x.liftAskedAt ? formatMoment(x.liftAskedAt) : ''}`],
              ['Note', x.liftNote],
            ]}
          />
          {x.liftAskedBy === props.me ? <p class="p">You asked, so someone else on the legal desk approves it. The reviews stay hidden until they do.</p> : <p class="p">Approving shows the reviews it hid to visitors in India again.</p>}
          <div class="row">
            {x.liftAskedBy === props.me ? null : (
              <form method="post" action={`/legal-requests/${x.number}/lift/approve`}>
                <CsrfField token={props.csrf} />
                <Button>Approve: lift the hide</Button>
              </form>
            )}
            <form method="post" action={`/legal-requests/${x.number}/lift/send-back`}>
              <CsrfField token={props.csrf} />
              <Button kind="secondary">Keep it hidden</Button>
            </form>
          </div>
        </Card>
      ) : canLift(x) ? (
        <Card label="Lift the hide">
          <h2 class="h2">Lift the hide</h2>
          <p class="p">When the order ends or the authority withdraws it, the reviews it hid can show in India again. A second person approves.</p>
          <form method="post" action={`/legal-requests/${x.number}/lift`} class="stack">
            <CsrfField token={props.csrf} />
            <Checkbox id="lift_source" label="We confirmed through the official channel that the order ended or was withdrawn" checked={props.lift.source} error={errFor(e, 'lift_source')} />
            <TextArea
              id="lift_note"
              label="Note on why"
              hint={`Seen by the team only. ${LEGAL.noteMin} to ${LEGAL.noteMax} characters.`}
              value={props.lift.note}
              error={errFor(e, 'lift_note')}
              rows={3}
              maxlength={LEGAL.noteMax}
              minChars={LEGAL.noteMin}
            />
            <div>
              <Button kind="secondary">Ask to lift the hide</Button>
            </div>
          </form>
        </Card>
      ) : null}
    </div>
  );
}
