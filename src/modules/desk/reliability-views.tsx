/** Reliability (Q05): only what NaiView's own records show. What needs outside monitoring is listed as not connected. */
import { JOBS, type JobName, type JobState, type JobView } from '../../platform/cron-log';
import type { cronRuns } from '../../platform/db/tables';
import { QUEUE, type QueueState, type StoppedEvent } from '../../platform/queue';
import { type ErrorGroup, SERVER_ERRORS } from '../../platform/server-errors';
import { formatMoment, num, plural } from '../../platform/text';
import { currentZone, zoneLabel } from '../../platform/zone';
import { Alert, Button, Card, Checkbox, Chip, Crumbs, CsrfField, DayBars, ErrorSummary, errFor, type FieldError, KeyValue, LinkButton, Stat, TextArea, TextField } from '../../views/ui';
import { RELIABILITY_PATH, type Signal } from './reliability';
import { howLong } from './views';

export interface Lookup {
  ref: string;
  error?: string;
  /** Null: looked up and not found. */
  found?: { site: string; route: string; error: string; at: Date; ref: string } | null;
}

type Run = typeof cronRuns.$inferSelect;

const SITE: Record<string, string> = { site: 'Website', desk: 'Desk' };
const JOB_STATE: Record<JobState, { tone: 'ok' | 'bad' | 'warn'; label: string }> = {
  ok: { tone: 'ok', label: 'On time' },
  failed: { tone: 'bad', label: 'Last run failed' },
  late: { tone: 'bad', label: 'Late' },
  never: { tone: 'warn', label: 'Not run yet' },
};

const NOT_CONNECTED: [string, string][] = [
  ['Uptime and error budget', 'Needs checks from outside NaiView: a server that is down can’t record it.'],
  ['Errors as a share of requests, and slow pages', 'Pages served from Cloudflare’s copies never reach our server, so we can’t count every request.'],
  ['Partner services', 'We see a failed email here as a stopped event, not whether the provider is down.'],
  ['Paging, releases and rollback', 'Roll back in Cloudflare. Nothing here can page anyone.'],
  ['Read-only mode', 'Not built.'],
];

const took = (ms: number) => (ms < 1000 ? `${num(ms)} ms` : `${(ms / 1000).toFixed(1)} s`);
const upTo = (n: number, more: boolean) => (more ? `${num(n)}+` : num(n));
const hourLabel = (at: Date) => new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: currentZone() }).format(at);

export function ReliabilityPage(props: {
  queue: QueueState;
  errors: { hours: { at: Date; n: number }[]; total: number; groups: ErrorGroup[] };
  jobs: JobView[];
  runs: Map<JobName, Run[]>;
  signals: Signal[];
  lookup: Lookup;
  now: Date;
  csrf: string;
}) {
  const { queue, errors, now } = props;
  const well = props.jobs.filter((j) => j.state === 'ok').length;
  return (
    <>
      <div class="desk-head">
        <div>
          <h1 class="h1">Reliability</h1>
          <p class="sub">Queues, scheduled jobs and server errors, from NaiView’s own records.</p>
        </div>
        <LinkButton href="/incidents/new?kind=incident" kind="secondary" icon="alert">
          Post a problem
        </LinkButton>
      </div>
      {props.signals.map((s) => (
        <Alert tone="warn" title={s.title}>
          {s.why}
        </Alert>
      ))}
      <div class="desk-stats">
        <Stat label="Events waiting" value={upTo(queue.waiting, queue.more.waiting)} note={queue.oldest ? `Oldest ${howLong(now.getTime() - queue.oldest.getTime())}` : 'Nothing waiting'} />
        <Stat label="Being tried again" value={queue.retrying} note="Failed, fewer than 8 times" />
        <Stat label="Stopped events" value={upTo(queue.stopped, queue.more.stopped)} note="Failed 8 times. They need you" />
        <Stat label="Server errors" value={errors.total} note="Last 24 hours" />
        <Stat label="Jobs on time" value={`${well} of ${props.jobs.length}`} note="Delivery and housekeeping" />
      </div>
      <Errors errors={errors} />
      <LookUp lookup={props.lookup} csrf={props.csrf} />
      <Queues queue={queue} now={now} />
      <Jobs jobs={props.jobs} runs={props.runs} />
      <Card label="Not connected">
        <h2 class="h2">Not connected</h2>
        <p class="p">This page can’t tell you about these.</p>
        <KeyValue rows={NOT_CONNECTED} />
      </Card>
    </>
  );
}

function Errors(props: { errors: { hours: { at: Date; n: number }[]; total: number; groups: ErrorGroup[] } }) {
  const { hours, total, groups } = props.errors;
  const labels = new Map(hours.map((h, i) => [h.at.toISOString(), i % 6 === 0 ? hourLabel(h.at) : '']));
  return (
    <Card label="Server errors" id="errors">
      <h2 class="h2">Server errors, last 24 hours</h2>
      {total ? (
        <>
          <figure class="stack stack-sm">
            <figcaption class="small">
              {plural(total, 'error')}. In a flood we count at least this many. Times are {zoneLabel(currentZone())}.
            </figcaption>
            <DayBars days={hours.map((h) => ({ day: h.at.toISOString(), n: h.n }))} title={(day, n) => `${hourLabel(new Date(day))}: ${plural(n, 'error')}`} label={(day) => labels.get(day) ?? ''} />
            <details>
              <summary>Show as a table</summary>
              <div class="tbl-wrap">
                <table class="tbl">
                  <thead>
                    <tr>
                      <th>Hour starting</th>
                      <th class="num">Server errors</th>
                    </tr>
                  </thead>
                  <tbody>
                    {hours.map((h) => (
                      <tr>
                        <td>{formatMoment(h.at)}</td>
                        <td class="num">{num(h.n)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </details>
          </figure>
          <h3 class="h3">Where</h3>
          <ul class="stack">
            {groups.map((g) => (
              <li class="row row-between">
                <span class="stack stack-xs grow">
                  <span class="strong">
                    {SITE[g.site] ?? g.site}: {g.route}
                  </span>
                  <span class="small">{g.lastError}</span>
                  <span class="small muted">
                    First {formatMoment(g.firstAt)}. Last {formatMoment(g.lastAt)}.
                  </span>
                </span>
                <Chip tone="bad">{plural(g.count, 'error')}</Chip>
              </li>
            ))}
          </ul>
        </>
      ) : (
        <p class="p">None recorded.</p>
      )}
    </Card>
  );
}

function LookUp(props: { lookup: Lookup; csrf: string }) {
  const { ref, error, found } = props.lookup;
  return (
    <Card label="Look up an error reference" id="lookup">
      <h2 class="h2">Look up an error reference</h2>
      <form method="post" action={`${RELIABILITY_PATH}/lookup#lookup`} class="stack stack-sm" novalidate>
        <CsrfField token={props.csrf} />
        <TextField id="ref" label="Reference" value={ref} error={error} maxlength={80} autocomplete="off" hint="From the page that said “Something went wrong on our side”. Each lookup is logged." />
        <div class="row">
          <Button kind="secondary" icon="search">
            Look up
          </Button>
        </div>
      </form>
      {found ? (
        <div role="status">
          <KeyValue
            rows={[
              ['When', formatMoment(found.at)],
              ['Where', `${SITE[found.site] ?? found.site}: ${found.route}`],
              ['What', found.error],
              ['In the server log', `requestId ${found.ref}`],
            ]}
          />
          <p class="small">We don’t record whose request it was.</p>
        </div>
      ) : null}
      {found === null ? (
        <Alert tone="info" title="No server error has that reference" role="status">
          We keep the first {SERVER_ERRORS.refsAnHour} of each page each hour, for {SERVER_ERRORS.keepDays} days. Pages like “We couldn’t find that page” show a reference too, but they aren’t errors.
        </Alert>
      ) : null}
    </Card>
  );
}

function Queues(props: { queue: QueueState; now: Date }) {
  const { topics, more } = props.queue;
  return (
    <Card label="Queues" id="queues">
      <h2 class="h2">Queues</h2>
      <p class="p">Emails, page updates and file deletions wait here after each change. An event that fails 8 times stops.</p>
      {more.waiting || more.stopped ? <Alert tone="warn">There are more than {num(QUEUE.countTo)}. The numbers below cover the first {num(QUEUE.countTo)}, and some topics may be missing.</Alert> : null}
      {topics.length ? (
        <ul class="stack">
          {topics.map((t) => (
            <li class="row row-between">
              <span class="stack stack-xs grow">
                <span class="strong">{t.topic}</span>
                <span class="small">
                  {t.waiting ? `${num(t.waiting)} waiting${t.retrying ? `, ${num(t.retrying)} of them being tried again` : ''}. ` : ''}Oldest {howLong(props.now.getTime() - t.oldest.getTime())}.
                </span>
                {t.lastError ? <span class="small">Last error: {t.lastError}</span> : null}
              </span>
              {t.stopped ? (
                <span class="row row-sm">
                  <Chip tone="bad">{num(t.stopped)} stopped</Chip>
                  <LinkButton href={`${RELIABILITY_PATH}/events/${t.topic}`} kind="secondary" size="sm">
                    Open<span class="visually-hidden"> stopped {t.topic}</span>
                  </LinkButton>
                </span>
              ) : null}
            </li>
          ))}
        </ul>
      ) : (
        <p class="p">Nothing is waiting.</p>
      )}
    </Card>
  );
}

function Jobs(props: { jobs: JobView[]; runs: Map<JobName, Run[]> }) {
  return (
    <Card label="Scheduled jobs" id="jobs">
      <h2 class="h2">Scheduled jobs</h2>
      {props.jobs.map(({ job, row, state }) => {
        const runs = props.runs.get(job) ?? [];
        const name = JOBS[job].label;
        return (
          <section class="stack stack-sm" aria-label={name}>
            <div class="row row-between">
              <h3 class="h3">{name}</h3>
              <Chip tone={JOB_STATE[state].tone}>{JOB_STATE[state].label}</Chip>
            </div>
            <p class="small">
              Every {JOBS[job].everyMin} minutes. Late after {JOBS[job].lateAfterMin}.
            </p>
            {row ? (
              <KeyValue
                rows={[
                  ['Last started', formatMoment(row.startedAt)],
                  ['Took', row.finishedAt && row.finishedAt >= row.startedAt && row.ms !== null ? took(row.ms) : 'Still running, or stopped by the server'],
                  ['Last finished run', row.note ?? 'None yet'],
                  ['Last failure', row.failedAt ? `${formatMoment(row.failedAt)}. ${row.lastError ?? ''}` : 'None recorded'],
                ]}
              />
            ) : (
              <p class="p">If NaiView has been live for longer than that, check that its schedule is set up.</p>
            )}
            {runs.length ? (
              <details>
                <summary>Last runs: {name}</summary>
                <ul class="small-list">
                  {runs.map((r) => (
                    <li>
                      {formatMoment(r.startedAt)}, {took(r.ms)}. {r.ok ? '' : 'Failed. '}
                      {r.note}
                    </li>
                  ))}
                </ul>
              </details>
            ) : null}
          </section>
        );
      })}
    </Card>
  );
}

export function TopicPage(props: {
  topic: string;
  events: StoppedEvent[];
  count: { n: number; mayRepeat: number };
  /** Why these can't be dropped. */
  keep: string | null;
  drop?: { id: string; note: string };
  errors: FieldError[];
  now: Date;
  csrf: string;
  done?: string;
}) {
  const { topic, events, count, keep, now } = props;
  const base = `${RELIABILITY_PATH}/events/${topic}`;
  const safe = count.n - count.mayRepeat;
  return (
    <>
      <Crumbs items={[{ name: 'Reliability overview', href: RELIABILITY_PATH }, { name: topic }]} />
      <div class="desk-head">
        <div>
          <h1 class="h1">Stopped: {topic}</h1>
          <p class="sub">
            {count.n ? `${plural(count.n, 'event')} failed 8 times. Fix the cause first: each press tries once more.` : 'Nothing is stopped here.'} What an event holds is never shown.
          </p>
        </div>
      </div>
      {props.done ? (
        <Alert tone="info" role="status">
          {props.done}
        </Alert>
      ) : null}
      <ErrorSummary errors={props.errors} />
      {count.mayRepeat ? (
        <Alert tone="warn" title={`${plural(count.mayRepeat, 'event')} may send an email twice`}>
          The step that failed had already sent an email, may have, or stopped before we kept track. Trying again runs that step from its start.
        </Alert>
      ) : null}
      {keep ? <Alert tone="info">{keep} So it can’t be dropped, only tried again.</Alert> : null}
      {count.n ? (
        <Card label="Try them all">
          <h2 class="h2">Try them all</h2>
          <form method="post" action={`${base}/retry`} class="stack stack-sm">
            <CsrfField token={props.csrf} />
            <p class="p">
              Oldest first, up to {num(QUEUE.retryAtOnce)} at a time.
              {count.mayRepeat ? ` ${safe ? `Only the ${num(safe)} that can’t repeat an email, unless you tick the box.` : 'All of them may repeat an email, so tick the box first.'}` : ''}
            </p>
            {count.mayRepeat ? <Checkbox id="repeat" label="Also try those that may send an email twice" /> : null}
            <div class="row">
              <Button>Try all again</Button>
            </div>
          </form>
        </Card>
      ) : null}
      {events.length ? (
        <Card label="Stopped events">
          <h2 class="h2">Stopped events</h2>
          {count.n > events.length ? <p class="small">The oldest {num(events.length)} of {num(count.n)}.</p> : null}
          <ul class="stack">
            {events.map((e) => {
              const name = e.id.slice(-8);
              const field = `note-${e.id}`;
              const error = errFor(props.errors, field);
              return (
                <li class="stack stack-sm">
                  <div class="row row-between">
                    <span class="stack stack-xs grow">
                      <span class="strong">Event {name}</span>
                      <span class="small">
                        From {formatMoment(e.createdAt)}, {howLong(now.getTime() - e.createdAt.getTime())} ago
                      </span>
                      <span class="small">{e.lastError ?? 'No error recorded'}</span>
                      {e.mayRepeat ? (
                        <span>
                          <Chip tone="warn">May email twice</Chip>
                        </span>
                      ) : null}
                    </span>
                    <form method="post" action={`${base}/${e.id}/retry`} class="row row-sm">
                      <CsrfField token={props.csrf} />
                      {e.mayRepeat ? <input type="hidden" name="repeat" value="yes" /> : null}
                      <Button kind="secondary" size="sm">
                        {e.mayRepeat ? 'Try again anyway' : 'Try again'}
                        <span class="visually-hidden">: event {name}</span>
                      </Button>
                    </form>
                  </div>
                  {keep ? null : (
                    <details open={!!error}>
                      <summary>Drop event {name}</summary>
                      <form method="post" action={`${base}/${e.id}/drop`} class="stack stack-sm" novalidate>
                        <CsrfField token={props.csrf} />
                        <TextArea
                          id={field}
                          name="note"
                          label="Why drop it?"
                          hint={`${QUEUE.noteMin} to ${QUEUE.noteMax} characters, for the audit log. No names or emails. What it was meant to do won’t happen.`}
                          value={props.drop?.id === e.id ? props.drop.note : ''}
                          error={error}
                          rows={2}
                          maxlength={QUEUE.noteMax}
                        />
                        <div class="row">
                          <Button kind="danger" size="sm">
                            Drop it<span class="visually-hidden">: event {name}</span>
                          </Button>
                        </div>
                      </form>
                    </details>
                  )}
                </li>
              );
            })}
          </ul>
        </Card>
      ) : null}
    </>
  );
}
