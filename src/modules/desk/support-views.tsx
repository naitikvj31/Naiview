/** Support desk (H04): the queue of cases, and one case with the reply box. */
import type { FieldError } from '../../platform/forms';
import { formatDate, formatMoment, num } from '../../platform/text';
import { Alert, Button, Card, Chip, CsrfField, ErrorSummary, errFor, KeyValue, LinkButton, RadioList, SelectField, Stat, TextArea } from '../../views/ui';
import { ACCESS_AREA_LABEL, ACCESS_AREAS, type AccessArea, AFTER, Body, type CaseLine, type DeskCase, type DeskLine, type DeskShow, SAVED, statusLabel, SUPPORT, TEAM_LABEL, TEAMS, TOPIC_LABEL, URGENT_LABEL } from '../support';
import { howLong } from './views';

const SHOW_LABEL: Record<DeskShow, string> = {
  open: 'Open',
  urgent: 'Urgent',
  late: 'Late',
  manager: 'Manager asked',
  mine: 'Mine',
  waiting: 'Waiting on them',
  solved: 'Solved',
  closed: 'Closed',
};

function Due(props: { c: CaseLine; now: Date }) {
  const c = props.c;
  if (c.status !== 'open' || !c.dueAt) return <Chip tone={c.status === 'solved' ? 'ok' : 'neutral'}>{c.status === 'waiting' ? 'Waiting on them' : statusLabel(c.status, false)}</Chip>;
  const left = c.dueAt.getTime() - props.now.getTime();
  if (left < 0) return <Chip tone="bad" icon="alert">Late by {howLong(-left)}</Chip>;
  return <Chip tone={left < 2 * 3_600_000 ? 'warn' : 'neutral'}>Reply in {howLong(left)}</Chip>;
}

type Person = { id: string; name: string };

export function SupportQueuePage(props: {
  items: DeskLine[];
  counts: Record<DeskShow, number>;
  show: DeskShow;
  stats: { firstReplyMs: number | null; rating: number | null; rated: number };
  now: Date;
  teammates: Person[];
  done?: string;
  errors: FieldError[];
  csrf: string;
}) {
  const s = props.stats;
  const handing = props.show === 'mine' && props.counts.mine > 0;
  return (
    <>
      <div class="desk-head">
        <div>
          <h1 class="h1">Support desk</h1>
          <p class="sub">Cases from businesses and reviewers, with reply times. Contacts are masked, and every look is logged.</p>
        </div>
      </div>
      {props.done ? (
        <Alert tone="ok" role="status">
          {props.done}
        </Alert>
      ) : null}
      <ErrorSummary errors={props.errors} />
      <div class="desk-stats">
        <Stat label="Open" value={num(props.counts.open)} note={props.counts.late ? `${num(props.counts.late)} late` : 'None late'} />
        <Stat label="Waiting on them" value={num(props.counts.waiting)} note={`Closes after ${SUPPORT.closeWaitingDays} days with no answer`} />
        <Stat label="First reply, median" value={s.firstReplyMs === null ? '–' : howLong(s.firstReplyMs)} note="Last 7 days" />
        <Stat label="Rated this week" value={s.rating === null ? '–' : `${s.rating.toFixed(1)} of 5`} note={`${num(s.rated)} ratings`} />
      </div>
      <nav aria-label="Show" class="desk-filters">
        {(Object.keys(SHOW_LABEL) as DeskShow[]).map((k) => (
          <a href={k === 'open' ? '/support' : `/support?show=${k}`} class="desk-filter" aria-current={k === props.show ? 'true' : undefined}>
            {SHOW_LABEL[k]} <span class="desk-filter-n">{num(props.counts[k])}</span>
          </a>
        ))}
      </nav>
      {props.items.length === 0 ? (
        <Card>
          <p class="p">Nothing here.</p>
        </Card>
      ) : (
        <ul class="stack scam-list">
          {props.items.map((c) => (
            <li>
              <Card>
                <div class="row row-between">
                  <h2 class="h3">
                    <a href={`/support/cases/${c.ref}`}>
                      {c.ref} · {c.subject}
                    </a>
                  </h2>
                  <Due c={c} now={props.now} />
                </div>
                <p class="small">
                  {TOPIC_LABEL[c.topic] ?? c.topic} · {c.business ? `Business: ${c.business}` : 'Reviewer'} · opened {formatMoment(c.createdAt)}
                  {c.urgent ? ' · Urgent' : ''}
                  {c.team ? ` · With ${TEAM_LABEL[c.team] ?? c.team}` : ''}
                  {c.manager ? ' · Manager asked' : ''}
                  {c.status === 'open' || c.status === 'waiting' ? ` · ${c.agent ?? 'Nobody has it'}` : ''}
                </p>
              </Card>
            </li>
          ))}
        </ul>
      )}
      {handing ? (
        <Card label="Hand over your cases" id="handover">
          <h2 class="h2">Hand over your cases</h2>
          {props.teammates.length ? (
            <form method="post" action="/support/handover" class="stack" novalidate>
              <CsrfField token={props.csrf} />
              <p class="p">Going on leave or off shift? All {num(props.counts.mine)} go to one teammate, with their history and reply times. We email them the list.</p>
              <SelectField id="to" label="Give them to" options={props.teammates.map((t) => [t.id, t.name] as [string, string])} placeholder="Choose…" error={errFor(props.errors, 'to')} />
              <div>
                <Button kind="secondary">Hand them over</Button>
              </div>
            </form>
          ) : (
            <p class="p">Nobody else on the support desk yet, so there is no one to hand them to.</p>
          )}
        </Card>
      ) : null}
    </>
  );
}

type CaseAccess = { active: { id: string; area: AccessArea; endsAt: Date; ref: string } | null; asked: { area: AccessArea; at: Date } | null };

/** Support access (Y05) from the case: look while the owners allow it, or ask them. */
function TheirAccount(props: { c: DeskCase; access: CaseAccess; errors: FieldError[]; csrf: string }) {
  const { c, access: a } = props;
  const area = (k: string) => (ACCESS_AREA_LABEL[k] ?? k).toLowerCase();
  return (
    <Card label="Their account">
      <h2 class="h2">Their account</h2>
      {a.active ? (
        <>
          <p class="p">
            The owners let support see {area(a.active.area)} until {formatMoment(a.active.endsAt)}
            {a.active.ref === c.ref ? '' : `, for case ${a.active.ref}`}.
          </p>
          <div>
            <LinkButton href={`/support/access/${a.active.id}`} kind="secondary" icon="eye">
              View {c.business}
            </LinkButton>
          </div>
        </>
      ) : (
        <>
          {a.asked ? (
            <p class="p">
              You asked on {formatMoment(a.asked.at)} to see {area(a.asked.area)}. No owner has allowed it yet.
            </p>
          ) : null}
          {c.status === 'open' || c.status === 'waiting' ? (
            <form method="post" action={`/support/cases/${c.ref}/access`} class="stack" novalidate>
              <CsrfField token={props.csrf} />
              <RadioList id="area" legend="What you need to see" options={ACCESS_AREAS} value={a.asked?.area ?? ''} error={errFor(props.errors, 'area')} />
              <div>
                <Button kind="secondary" size="sm">
                  {a.asked ? 'Ask again' : 'Ask the owners'}
                </Button>
              </div>
            </form>
          ) : null}
        </>
      )}
      <p class="small">You can’t see a business unless an owner allows it, and never as them.</p>
    </Card>
  );
}

export function SupportCasePage(props: {
  c: DeskCase;
  access: CaseAccess | null;
  now: Date;
  contact?: string;
  done?: string;
  errors: FieldError[];
  values: Record<string, string>;
  csrf: string;
  people: Person[];
}) {
  const c = props.c;
  const v = props.values;
  const open = c.status !== 'closed';
  const movable = c.status === 'open' || c.status === 'waiting';
  return (
    <>
      <p class="small">
        <a href="/support">Support desk</a> › {c.ref}
      </p>
      <div class="desk-head">
        <div>
          <h1 class="h1">{c.subject}</h1>
          <p class="sub">
            {c.ref} · <Due c={c} now={props.now} />
          </p>
        </div>
      </div>
      {props.done ? (
        <Alert tone="ok" role="status">
          {props.done}
        </Alert>
      ) : null}
      {c.manager && c.status === 'open' ? (
        <Alert tone="warn" title="The customer asked for a manager">
          {c.managerWhy}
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
                    {m.author === 'note' ? (
                      <>
                        {' '}
                        <Chip tone="warn">Only staff see this</Chip>
                      </>
                    ) : null}
                  </p>
                  <Body text={m.body} />
                </li>
              ))}
            </ol>
          </Card>
          {c.files.length ? (
            <Card label="Files the customer sent">
              <h2 class="h2">Files the customer sent</h2>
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
              <p class="small muted">Each opening goes in the audit log. The files are deleted when the case closes.</p>
            </Card>
          ) : null}
          {open ? (
            <Card label="Reply" id="reply">
              <h2 class="h2">Reply</h2>
              <form method="get" action={`/support/cases/${c.ref}`} class="row">
                <SelectField id="saved" label="Saved reply" options={SAVED.map(([k, l]): [string, string] => [k, l])} placeholder="No saved reply" value={v.saved} hint="Fills the box; edit before sending." />
                <Button kind="secondary" size="sm">
                  Use
                </Button>
              </form>
              <form method="post" action={`/support/cases/${c.ref}/reply`} class="stack" novalidate>
                <CsrfField token={props.csrf} />
                <TextArea
                  id="body"
                  label="Your reply"
                  hint={`${SUPPORT.replyMin} to ${num(SUPPORT.replyMax)} characters. It goes to them by email and on their case page.`}
                  value={v.body}
                  error={errFor(props.errors, 'body')}
                  rows={7}
                  maxlength={SUPPORT.replyMax}
                />
                <RadioList id="after" legend="After sending" options={AFTER} value={v.after || 'waiting'} error={errFor(props.errors, 'after')} />
                <div>
                  <Button icon="mail">Send reply</Button>
                </div>
              </form>
            </Card>
          ) : null}
          {c.status !== 'closed' ? (
            <Card label="Internal note" id="notes">
              <h2 class="h2">Internal note</h2>
              <p class="p">Only staff see it. No email goes out and the reply time stays. It is in the customer’s data download, so write it as if they could read it.</p>
              <form method="post" action={`/support/cases/${c.ref}/note`} class="stack" novalidate>
                <CsrfField token={props.csrf} />
                <TextArea id="note" label="Note" hint={`${SUPPORT.replyMin} to ${num(SUPPORT.replyMax)} characters.`} value={v.note} error={errFor(props.errors, 'note')} rows={3} maxlength={SUPPORT.replyMax} />
                <div>
                  <Button kind="secondary">Add note</Button>
                </div>
              </form>
            </Card>
          ) : null}
          {c.status === 'open' || c.status === 'waiting' ? (
            <Card label="Pass to a team" id="escalate">
              <h2 class="h2">Pass to a team</h2>
              <p class="p">They get the whole case, and the customer is told who has it.</p>
              <form method="post" action={`/support/cases/${c.ref}/escalate`} class="stack" novalidate>
                <CsrfField token={props.csrf} />
                <SelectField id="team" label="Team" options={TEAMS} placeholder="Choose…" value={v.team} error={errFor(props.errors, 'team')} />
                <TextArea id="why" label="Why" hint={`${SUPPORT.escalateMin} to ${SUPPORT.escalateMax} characters.`} value={v.why} error={errFor(props.errors, 'why')} rows={3} maxlength={SUPPORT.escalateMax} />
                <div>
                  <Button kind="secondary">Pass it on</Button>
                </div>
              </form>
            </Card>
          ) : null}
        </div>
        <div class="side">
          <Card label="Customer">
            <h2 class="h2">Customer</h2>
            <KeyValue
              rows={[
                ['Name', c.requester?.name ?? 'Account deleted'],
                ['Writing as', c.business ? `Business: ${c.business}` : 'Reviewer or buyer'],
                ...(c.requester ? [['Member since', formatDate(c.requester.since)] as [string, string]] : []),
                ['Contact', props.contact ?? c.requester?.emailMasked ?? '–'],
              ]}
            />
            {c.requester && !props.contact ? (
              <form method="post" action={`/support/cases/${c.ref}/contact`} class="stack" novalidate>
                <CsrfField token={props.csrf} />
                <TextArea
                  id="reason"
                  label="Why do you need the full contact?"
                  hint={`${SUPPORT.contactWhyMin} or more characters. This is logged.`}
                  value={v.reason}
                  error={errFor(props.errors, 'reason')}
                  rows={2}
                  maxlength={SUPPORT.contactWhyMax}
                />
                <div>
                  <Button kind="secondary" size="sm" icon="eye">
                    Show and log
                  </Button>
                </div>
              </form>
            ) : null}
          </Card>
          {props.access ? <TheirAccount c={c} access={props.access} errors={props.errors} csrf={props.csrf} /> : null}
          <Card label="Case">
            <h2 class="h2">Case</h2>
            <KeyValue
              rows={[
                ['Topic', TOPIC_LABEL[c.topic] ?? c.topic],
                ...(c.product ? [['Product', c.product] as [string, string]] : []),
                ['Urgent', c.urgentWhy ? (URGENT_LABEL[c.urgentWhy] ?? c.urgentWhy) : 'No'],
                ['Reply time', c.urgentWhy ? `${SUPPORT.urgentHours} hours, any day` : `${SUPPORT.workingDays} working days`],
                ...(c.team ? [['With', TEAM_LABEL[c.team] ?? c.team] as [string, string]] : []),
                ['Who has it', c.agent ?? 'Nobody yet'],
                ...(c.rating !== null ? [['Rating', `${c.rating} of 5${c.ratingText ? `: “${c.ratingText}”` : ''}`] as [string, string]] : []),
              ]}
            />
          </Card>
          {movable && props.people.length ? (
            <Card label="Assign" id="assign">
              <h2 class="h2">Assign</h2>
              <form method="post" action={`/support/cases/${c.ref}/assign`} class="stack" novalidate>
                <CsrfField token={props.csrf} />
                <SelectField id="to" label="Give it to" options={props.people.map((p) => [p.id, p.name] as [string, string])} placeholder="Choose…" value={v.to} error={errFor(props.errors, 'to')} />
                <p class="small">They get an email. Replying to a case makes it yours too.</p>
                <div>
                  <Button kind="secondary" size="sm">
                    Assign
                  </Button>
                </div>
              </form>
            </Card>
          ) : null}
          <Card label="Rules">
            <h2 class="h2">Rules</h2>
            <ul class="list">
              <li>Never ask for passwords, codes or card numbers.</li>
              <li>Never sign in as a customer.</li>
              <li>Contacts are masked; showing one needs a reason, and is logged.</li>
              <li>Support doesn’t change reviews. Send review problems to the Trust desk.</li>
              <li>Account takeovers go to Security, and only Security marks one solved.</li>
            </ul>
          </Card>
        </div>
      </div>
    </>
  );
}
