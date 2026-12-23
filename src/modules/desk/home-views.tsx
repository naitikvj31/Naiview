/** Screens O01 (the desk's home) and Z09 (my work). Every number here comes from the live tables. */
import { formatMoment, num } from '../../platform/text';
import { currentZone, zoneLabel } from '../../platform/zone';
import { Alert, Button, Card, Chip, CsrfField, DayBars, LinkButton, Stat, TextField } from '../../views/ui';
import { type DeskPulse, PULSE } from '../reviews';
import { STAFF } from '../staff';
import { howLong } from './views';
import type { Since, WorkItem } from './work';

export interface HomeTile {
  label: string;
  value: number | string;
  note: string;
}

export interface OnShiftLine {
  name: string;
  role: string;
  /** Decisions today, for people who decide reviews. */
  decided: number | null;
}

const dayLabel = (d: string) =>
  new Intl.DateTimeFormat('en-IN', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
  }).format(new Date(`${d}T00:00:00Z`));
const initials = (name: string) =>
  name
    .split(/\s+/)
    .map((p) => [...p][0] ?? '')
    .slice(0, 2)
    .join('')
    .toUpperCase();

/** “Late by 2 h”, “Due in 40 min”, or how long it has waited when nothing promised a time. */
function DueChip(props: { item: WorkItem; now: Date }) {
  const { item, now } = props;
  if (!item.dueAt) return <Chip tone="neutral">Waiting {howLong(now.getTime() - item.since.getTime())}</Chip>;
  const left = item.dueAt.getTime() - now.getTime();
  if (left < 0)
    return (
      <Chip tone="bad" icon="alert">
        Late by {howLong(-left)}
      </Chip>
    );
  return (
    <Chip tone={left < 3_600_000 ? 'warn' : 'neutral'} icon="clock">
      Due in {howLong(left)}
    </Chip>
  );
}

function Act(props: { item: WorkItem; csrf: string; kind: 'primary' | 'secondary'; size?: 'sm' }) {
  const w = props.item;
  if (!w.post) {
    return (
      <LinkButton href={w.href} kind={props.kind} size={props.size}>
        {w.action}
        <span class="visually-hidden">: {w.title}</span>
      </LinkButton>
    );
  }
  return (
    <form method="post" action={w.href}>
      <CsrfField token={props.csrf} />
      <Button kind={props.kind} size={props.size}>
        {w.action}
        <span class="visually-hidden">: {w.title}</span>
      </Button>
    </form>
  );
}

export function HomePage(props: { tiles: HomeTile[]; pulse: DeskPulse; late: WorkItem[]; waiting: WorkItem[]; shift: OnShiftLine[]; now: Date }) {
  const p = props.pulse;
  const total = p.received.reduce((t, d) => t + d.n, 0);
  const busiest = p.received.reduce((a, d) => (d.n > a.n ? d : a), p.received[0]!);
  const next = props.waiting[0];
  return (
    <>
      <div class="desk-head">
        <div>
          <h1 class="h1">Trust desk</h1>
          <p class="sub">What is waiting, and how the desk is doing.</p>
        </div>
        <LinkButton href="/my-work" kind="primary" icon="list">
          My work{props.waiting.length ? ` (${num(props.waiting.length)})` : ''}
        </LinkButton>
      </div>
      {next ? (
        <Alert tone="info" title="Next up for you">
          {next.title}. <a href="/my-work">Open my work</a>
        </Alert>
      ) : null}
      <div class="desk-stats">
        {props.tiles.map((t) => (
          <Stat label={t.label} value={t.value} note={t.note} />
        ))}
      </div>
      <Card label="Reviews written, last 14 days">
        <h2 class="h2">Reviews written, last {PULSE.days} days</h2>
        <figure class="stack stack-sm">
          <figcaption class="small">
            {total ? `${num(total)} in ${PULSE.days} days. Busiest: ${dayLabel(busiest.day)}, with ${num(busiest.n)}. ` : `No reviews written in these ${PULSE.days} days. `}
            Days are {zoneLabel(currentZone())} time.
          </figcaption>
          <DayBars days={p.received} title={(day, n) => `${dayLabel(day)}: ${num(n)} reviews`} />
          <details>
            <summary>Show as a table</summary>
            <div class="tbl-wrap">
              <table class="tbl">
                <thead>
                  <tr>
                    <th>Day</th>
                    <th class="num">Reviews written</th>
                  </tr>
                </thead>
                <tbody>
                  {p.received.map((d) => (
                    <tr>
                      <td>{dayLabel(d.day)}</td>
                      <td class="num">{num(d.n)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </details>
        </figure>
      </Card>
      <div class="cards">
        <Card label="Late">
          <h2 class="h2">Late</h2>
          {props.late.length ? (
            <ul class="stack stack-sm">
              {props.late.slice(0, 5).map((w) => (
                <li class="row row-between">
                  <span class="stack stack-xs grow">
                    <span class="strong">{w.title}</span>
                    <span class="small">{w.why}</span>
                  </span>
                  <DueChip item={w} now={props.now} />
                </li>
              ))}
              {props.late.length > 5 ? (
                <li class="small">
                  And {num(props.late.length - 5)} more in <a href="/my-work">my work</a>.
                </li>
              ) : null}
            </ul>
          ) : (
            <p class="p">Nothing you work on is late.</p>
          )}
        </Card>
        <Card label="On the desk now">
          <h2 class="h2">On the desk now</h2>
          <p class="small">Signed in and active in the last {STAFF.idleMinutes} minutes.</p>
          <ul class="stack stack-sm">
            {props.shift.map((s) => (
              <li class="row">
                <span class="avatar" aria-hidden="true">
                  {initials(s.name)}
                </span>
                <span class="stack stack-xs grow">
                  <span class="strong">{s.name}</span>
                  <span class="small">
                    {s.role}
                    {s.decided === null ? '' : ` · ${num(s.decided)} decided today`}
                  </span>
                </span>
              </li>
            ))}
          </ul>
        </Card>
      </div>
    </>
  );
}

export interface GoState {
  q: string;
  error?: string;
  /** What “Go to anything” found that can't simply be opened. */
  found?: { text: string; take?: string };
}

export function MyWorkPage(props: { items: WorkItem[]; since: Since | null; skip: number; finds: string; go: GoState; csrf: string; now: Date }) {
  const { items, now } = props;
  const at = items.length ? props.skip % items.length : 0;
  const next = items[at];
  const rest = items.filter((_, i) => i !== at);
  return (
    <>
      <div class="desk-head">
        <div>
          <h1 class="h1">My work</h1>
          <p class="sub">One thing at a time, from the queues your role works in. Most urgent first.</p>
        </div>
      </div>
      {next ? (
        <Card label="Next up">
          <div class="row row-between">
            <h2 class="h2">Next up</h2>
            <DueChip item={next} now={now} />
          </div>
          <p class="strong">{next.title}</p>
          <p class="p">{next.why}</p>
          <div class="row">
            <Act item={next} csrf={props.csrf} kind="primary" />
            {items.length > 1 ? (
              <LinkButton href={`/my-work?skip=${props.skip + 1}`} kind="ghost">
                Not now
              </LinkButton>
            ) : null}
          </div>
          {props.skip ? <p class="small">You skipped {num(props.skip)}. Skipped work stays in the list below.</p> : null}
        </Card>
      ) : (
        <Card label="Next up">
          <h2 class="h2">Nothing is waiting for you</h2>
          <p class="p">New work shows here as it comes in.</p>
        </Card>
      )}
      {rest.length ? (
        <Card label="Then">
          <h2 class="h2">Then</h2>
          <ul class="stack">
            {rest.slice(0, 10).map((w) => (
              <li class="row row-between">
                <span class="stack stack-xs grow">
                  <span class="strong">{w.title}</span>
                  <span class="small">{w.why}</span>
                </span>
                <span class="row row-sm">
                  <DueChip item={w} now={now} />
                  <Act item={w} csrf={props.csrf} kind="secondary" size="sm" />
                </span>
              </li>
            ))}
          </ul>
          {rest.length > 10 ? <p class="small">And {num(rest.length - 10)} more after these.</p> : null}
        </Card>
      ) : null}
      {props.since ? (
        <Card label="Since you last looked">
          <h2 class="h2">Since you last looked</h2>
          <p class="small muted">Since {formatMoment(props.since.at)}. Your own work isn’t counted.</p>
          {props.since.lines.length ? (
            <ul class="small-list">
              {props.since.lines.map((l) => (
                <li>{l}</li>
              ))}
            </ul>
          ) : (
            <p class="p">Nothing new from others.</p>
          )}
        </Card>
      ) : null}
      <Card label="Go to anything" id="go">
        <h2 class="h2">Go to anything</h2>
        <form method="post" action="/go" class="stack stack-sm" novalidate>
          <CsrfField token={props.csrf} />
          <TextField
            id="q"
            label="Reference, email or name"
            value={props.go.q}
            hint={`You can look up ${props.finds}.`}
            error={props.go.error}
            maxlength={254}
            autocomplete="off"
          />
          <div class="row">
            <Button kind="secondary" icon="search">
              Go
            </Button>
          </div>
        </form>
        {props.go.found ? (
          <div class="row row-between" role="status">
            <p class="p grow">{props.go.found.text}</p>
            {props.go.found.take ? (
              <form method="post" action={`/reviews/${props.go.found.take}/take`}>
                <CsrfField token={props.csrf} />
                <Button kind="secondary" size="sm">
                  Take it
                </Button>
              </form>
            ) : null}
          </div>
        ) : null}
      </Card>
    </>
  );
}
