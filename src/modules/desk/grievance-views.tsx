/** The Grievance Officer's queue and one case (part of Y07 Legal requests). */
import type { FieldError } from '../../platform/forms';
import { formatDate, maskEmail, num } from '../../platform/text';
import { Alert, Button, Card, Chip, CsrfField, ErrorSummary, errFor, KeyValue, TextArea } from '../../views/ui';
import { GRIEVANCE, type GrievanceView, topicLabel } from '../safety';

const DAY = 86_400_000;

function Deadline(props: { g: GrievanceView; now: Date }) {
  if (props.g.status === 'decided') return <Chip tone="ok">Decided {props.g.decidedAt ? formatDate(props.g.decidedAt) : ''}</Chip>;
  const left = Math.ceil((props.g.dueAt.getTime() - props.now.getTime()) / DAY);
  if (left < 0) return <Chip tone="bad" icon="alert">Late by {num(-left)} {-left === 1 ? 'day' : 'days'}</Chip>;
  return <Chip tone={left <= 3 ? 'warn' : 'neutral'}>Decide by {formatDate(props.g.dueAt)}</Chip>;
}

export function GrievancesPage(props: { items: GrievanceView[]; counts: { open: number; decided: number }; show: 'open' | 'decided'; now: Date; done?: string }) {
  const tabs = [
    { show: 'open', label: 'Open', n: props.counts.open, href: '/grievances' },
    { show: 'decided', label: 'Decided', n: props.counts.decided, href: '/grievances?show=decided' },
  ];
  return (
    <>
      <div class="desk-head">
        <div>
          <h1 class="h1">Grievances</h1>
          <p class="sub">Complaints to the Grievance Officer. Each person got a case number by email at once. Decide within {GRIEVANCE.days} days.</p>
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
          <p class="p">{props.show === 'open' ? 'No open grievances.' : 'Nothing decided yet. Each case is deleted a year after its decision.'}</p>
        </Card>
      ) : (
        <ul class="stack scam-list">
          {props.items.map((g) => (
            <li>
              <Card>
                <div class="row row-between">
                  <h2 class="h3">
                    <a href={`/grievances/${g.caseId}`}>{g.caseId}</a>
                  </h2>
                  <Deadline g={g} now={props.now} />
                </div>
                <p class="small">
                  {topicLabel(g.topic)} · from {g.name} · received {formatDate(g.createdAt)}
                </p>
              </Card>
            </li>
          ))}
        </ul>
      )}
      <p class="small">{props.show === 'open' ? 'Soonest deadline first.' : 'Newest decision first.'} The 100 first are shown.</p>
    </>
  );
}

export function GrievanceCasePage(props: { g: GrievanceView; now: Date; siteUrl: string; decision: string; errors: FieldError[]; csrf: string }) {
  const g = props.g;
  // Only our own pages are clickable: the link comes from the public, and staff shouldn't open strangers' links from the desk.
  let ours: string | null = null;
  try {
    const u = new URL(g.link, props.siteUrl);
    if (g.link !== '' && u.origin === new URL(props.siteUrl).origin) ours = u.href;
  } catch {
    ours = null;
  }
  return (
    <div class="stack stack-lg">
      <div class="desk-head">
        <div>
          <h1 class="h1">{g.caseId}</h1>
          <p class="sub">{topicLabel(g.topic)}</p>
        </div>
        <Deadline g={g} now={props.now} />
      </div>
      <ErrorSummary errors={props.errors} />
      <Card>
        <KeyValue
          rows={[
            ['From', `${g.name} · ${maskEmail(g.email)}`],
            ['About', topicLabel(g.topic)],
            ['Link', g.link === '' ? 'None given' : ours ? <a href={ours}>{g.link}</a> : g.link],
            ['Received', formatDate(g.createdAt)],
            ['Decide by', formatDate(g.dueAt)],
          ]}
        />
        <h2 class="h3">What they wrote</h2>
        <p class="p pre scam-body">{g.body}</p>
      </Card>
      {g.status === 'open' ? (
        <Card>
          <h2 class="h2">Decide</h2>
          <form method="post" action={`/grievances/${g.caseId}/decide`} class="stack">
            <CsrfField token={props.csrf} />
            <TextArea
              id="decision"
              label="Your decision, as they will read it"
              hint={`We email it word for word, with the case number and how to appeal. Say what you did and why. ${GRIEVANCE.decisionMin} to ${num(GRIEVANCE.decisionMax)} characters.`}
              value={props.decision}
              error={errFor(props.errors, 'decision')}
              rows={5}
              maxlength={GRIEVANCE.decisionMax}
            />
            <div>
              <Button>Send decision</Button>
            </div>
          </form>
        </Card>
      ) : (
        <Card>
          <h2 class="h2">Decision</h2>
          <p class="p pre">{g.decision}</p>
          <p class="small">Emailed {g.decidedAt ? formatDate(g.decidedAt) : ''}.</p>
        </Card>
      )}
    </div>
  );
}
