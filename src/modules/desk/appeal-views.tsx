/** Appeals (O03): every open appeal in one list. Nobody decides an appeal against their own decision. */
import type { FieldError } from '../../platform/forms';
import { formatDate, num } from '../../platform/text';
import { Alert, Button, Card, Chip, CsrfField, ErrorSummary, errFor, KeyValue, LinkButton, RadioList, TextArea } from '../../views/ui';
import { BAN_REASONS, type BanLine, LOCK_APPEAL, type LockAppealLine } from '../identity';
import type { ReviewAppealLine } from '../reviews';

export const FIRST: Record<ReviewAppealLine['firstAction'], string> = {
  publish: 'Review published',
  fix: 'Change asked for',
  reject: 'Review not published',
  remove: 'Review removed after a report',
};

type Line =
  | { kind: 'review'; ref: string; dueAt: Date; createdAt: Date; a: ReviewAppealLine }
  | { kind: 'lock'; ref: string; dueAt: Date; createdAt: Date; a: LockAppealLine }
  | { kind: 'ban'; ref: string; dueAt: Date; createdAt: Date; a: BanLine };

function Due(props: { at: Date; now: Date }) {
  return props.at < props.now ? (
    <Chip tone="bad" icon="alert">
      Late, due {formatDate(props.at)}
    </Chip>
  ) : (
    <span>{formatDate(props.at)}</span>
  );
}

export function AppealsPage(props: {
  show: 'open' | 'decided';
  reviews: ReviewAppealLine[];
  locks: LockAppealLine[];
  bans: BanLine[];
  open: number;
  products: Map<string, string>;
  names: Map<string, string>;
  me: string;
  now: Date;
  csrf: string;
  done?: string;
}) {
  const lines: Line[] = [
    ...props.reviews.map((a): Line => ({ kind: 'review', ref: a.ref, dueAt: a.dueAt, createdAt: a.createdAt, a })),
    ...props.locks.map((a): Line => ({ kind: 'lock', ref: a.ref, dueAt: a.dueAt, createdAt: a.createdAt, a })),
    ...props.bans.map((a): Line => ({ kind: 'ban', ref: a.ref, dueAt: a.appealDueAt ?? a.askedAt, createdAt: a.appealedAt ?? a.askedAt, a })),
  ].sort((x, y) => (props.show === 'open' ? x.dueAt.getTime() - y.dueAt.getTime() : y.createdAt.getTime() - x.createdAt.getTime()));
  const open = props.show === 'open';
  return (
    <>
      <div class="desk-head">
        <div>
          <h1 class="h1">Appeals</h1>
          <p class="sub">One appeal per decision, decided by a different person within 5 working days.</p>
        </div>
      </div>
      {props.done ? (
        <Alert tone="ok" role="status">
          {props.done}
        </Alert>
      ) : null}
      <nav aria-label="Show" class="desk-filters">
        <a href="/appeals" class="desk-filter" aria-current={open ? 'true' : undefined}>
          Open <span class="desk-filter-n">{num(props.open)}</span>
        </a>
        <a href="/appeals?show=decided" class="desk-filter" aria-current={open ? undefined : 'true'}>
          Decided
        </a>
      </nav>
      {lines.length === 0 ? (
        <Card>
          <p class="p">{open ? 'No open appeals.' : 'Nothing decided yet.'}</p>
        </Card>
      ) : (
        <div class="tbl-wrap desk-table">
          <table class="tbl tbl-cards">
            <thead>
              <tr>
                <th>Appeal</th>
                <th>About</th>
                <th>Filed by</th>
                <th>{open ? 'Due' : 'Filed'}</th>
                <th>{open ? 'With' : 'Outcome'}</th>
                <th>
                  <span class="visually-hidden">Action</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {lines.map((l) => (l.kind === 'review' ? <ReviewRow l={l.a} {...props} /> : l.kind === 'lock' ? <LockRow l={l.a} {...props} /> : <BanRow l={l.a} {...props} />))}
            </tbody>
          </table>
        </div>
      )}
      <p class="small">
        {open ? 'Soonest deadline first.' : 'Newest first.'} The {num(100)} first of each kind are shown.
      </p>
    </>
  );
}

type RowProps = { show: 'open' | 'decided'; products: Map<string, string>; names: Map<string, string>; me: string; now: Date; csrf: string };

function ReviewRow(props: RowProps & { l: ReviewAppealLine }) {
  const a = props.l;
  const holder = a.claimedUntil && a.claimedUntil >= props.now ? a.claimedBy : null;
  const mine = holder === props.me;
  const own = a.firstBy === props.me;
  return (
    <tr>
      <td>
        <span class="strong">{a.ref}</span>
      </td>
      <td data-label="About">
        {FIRST[a.firstAction]} · {props.products.get(a.listingId) ?? 'Product'}
      </td>
      <td data-label="Filed by">{a.writer}</td>
      {props.show === 'open' ? (
        <>
          <td data-label="Due">
            <Due at={a.dueAt} now={props.now} />
          </td>
          <td data-label="With">{mine ? 'You' : holder ? (props.names.get(holder) ?? 'A colleague') : <span class="muted">Free</span>}</td>
          <td class="num">
            {own ? (
              <span class="small">Your decision: someone else decides</span>
            ) : holder && !mine ? null : (
              <form method="post" action={`/reviews/${a.reviewId}/take`}>
                <CsrfField token={props.csrf} />
                <Button kind="secondary" size="sm">
                  {mine ? 'Open' : 'Take'}
                  <span class="visually-hidden"> {a.ref}</span>
                </Button>
              </form>
            )}
          </td>
        </>
      ) : (
        <>
          <td data-label="Filed">{formatDate(a.createdAt)}</td>
          <td data-label="Outcome">{a.outcome === 'accepted' ? <Chip tone="ok">Accepted</Chip> : <Chip>Decision stands</Chip>}</td>
          <td />
        </>
      )}
    </tr>
  );
}

function LockRow(props: RowProps & { l: LockAppealLine }) {
  const a = props.l;
  return (
    <tr>
      <td>
        <a class="strong" href={`/appeals/${a.publicId}`}>
          {a.ref}
        </a>
      </td>
      <td data-label="About">Account locked {formatDate(a.lockedAt)}</td>
      <td data-label="Filed by">{a.name ?? 'A member'}</td>
      {props.show === 'open' ? (
        <>
          <td data-label="Due">
            <Due at={a.dueAt} now={props.now} />
          </td>
          <td data-label="With">{a.lockedBy === props.me ? <span class="small">Your lock: you can only unlock</span> : <span class="muted">Free</span>}</td>
          <td class="num">
            <LinkButton href={`/appeals/${a.publicId}`} kind="secondary" size="sm">
              Open<span class="visually-hidden"> {a.ref}</span>
            </LinkButton>
          </td>
        </>
      ) : (
        <>
          <td data-label="Filed">{formatDate(a.createdAt)}</td>
          <td data-label="Outcome">{a.outcome === 'unlocked' ? <Chip tone="ok">Unlocked</Chip> : <Chip>Kept locked</Chip>}</td>
          <td class="num">
            <LinkButton href={`/appeals/${a.publicId}`} kind="secondary" size="sm">
              Open<span class="visually-hidden"> {a.ref}</span>
            </LinkButton>
          </td>
        </>
      )}
    </tr>
  );
}

function BanRow(props: RowProps & { l: BanLine }) {
  const a = props.l;
  const involved = a.askedBy === props.me || a.decidedBy === props.me;
  const open = (
    <LinkButton href={`/bans/${a.publicId}`} kind="secondary" size="sm">
      Open<span class="visually-hidden"> {a.ref}</span>
    </LinkButton>
  );
  return (
    <tr>
      <td>
        <a class="strong" href={`/bans/${a.publicId}`}>
          {a.ref}
        </a>
      </td>
      <td data-label="About">Account banned · {BAN_REASONS[a.reason]}</td>
      <td data-label="Filed by">{a.name ?? 'A member'}</td>
      {props.show === 'open' ? (
        <>
          <td data-label="Due">{a.appealDueAt ? <Due at={a.appealDueAt} now={props.now} /> : null}</td>
          <td data-label="With">{involved ? <span class="small">Your ban: someone else decides</span> : <span class="muted">Free</span>}</td>
          <td class="num">{open}</td>
        </>
      ) : (
        <>
          <td data-label="Filed">{a.appealedAt ? formatDate(a.appealedAt) : ''}</td>
          <td data-label="Outcome">{a.appealOutcome === 'lifted' ? <Chip tone="ok">Ban lifted</Chip> : <Chip>Ban kept</Chip>}</td>
          <td class="num">{open}</td>
        </>
      )}
    </tr>
  );
}

export interface LockAnswerForm {
  outcome: string;
  answer: string;
}

export function LockAppealDeskPage(props: { a: LockAppealLine; names: Map<string, string>; me: string; now: Date; form: LockAnswerForm; errors: FieldError[]; canSeePeople: boolean; csrf: string }) {
  const a = props.a;
  const first = (a.name ?? '').split(/\s+/)[0] || 'them';
  const own = a.lockedBy === props.me;
  return (
    <div class="stack stack-lg">
      <div class="desk-head">
        <div>
          <h1 class="h1">
            {a.ref} · {a.name ?? 'A member'}
          </h1>
          <p class="sub">Appeal against a locked account</p>
        </div>
        {a.outcome ? <Chip tone={a.outcome === 'unlocked' ? 'ok' : 'neutral'}>{a.outcome === 'unlocked' ? 'Unlocked' : 'Kept locked'}</Chip> : <Due at={a.dueAt} now={props.now} />}
      </div>
      <ErrorSummary errors={props.errors} />
      <Card>
        <KeyValue
          rows={[
            ['Person', props.canSeePeople ? <a href={`/people/${a.userId}`}>{a.name ?? 'A member'}</a> : (a.name ?? 'A member')],
            ['Locked', `${formatDate(a.lockedAt)}${a.lockedBy ? ` by ${props.names.get(a.lockedBy) ?? 'a trust lead'}` : ''}`],
            ['Reason they were given', a.lockReason],
            ['Appeal sent', formatDate(a.createdAt)],
            ['Answer by', formatDate(a.dueAt)],
          ]}
        />
        <h2 class="h3">What they wrote</h2>
        <p class="p pre scam-body">{a.body}</p>
      </Card>
      {a.outcome ? (
        <Card>
          <h2 class="h2">Decision</h2>
          <p class="p">
            {a.outcome === 'unlocked' ? 'Unlocked' : 'Kept locked'}
            {a.decidedAt ? `, ${formatDate(a.decidedAt)}` : ''}
            {a.decidedBy ? ` by ${props.names.get(a.decidedBy) ?? 'a trust lead'}` : ''}.
          </p>
          {a.answer ? <p class="p pre">{a.answer}</p> : <p class="small">Unlocked from their account page, before an answer was written.</p>}
        </Card>
      ) : (
        <Card>
          <h2 class="h2">Decide</h2>
          {own ? (
            <Alert tone="warn" title="Only another trust lead can keep it locked">
              You locked this account, and nobody upholds their own decision. You can still unlock it if the appeal changed your mind.
            </Alert>
          ) : null}
          <form method="post" action={`/appeals/${a.publicId}/decide`} class="stack">
            <CsrfField token={props.csrf} />
            <RadioList
              id="outcome"
              legend="Decision"
              options={[
                ['unlocked', 'Unlock: you agree, and they can write reviews again'],
                ...(own ? [] : [['kept', 'Keep locked: the lock stands, and this is final'] as [string, string]]),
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
    </div>
  );
}
