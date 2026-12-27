/** Security reports from the trust center (J10): the list, and one report. */
import type { FieldError } from '../../platform/forms';
import { formatDate, num } from '../../platform/text';
import { Alert, Button, Card, Chip, CsrfField, ErrorSummary, errFor, KeyValue, TextArea } from '../../views/ui';
import { SEC_REPORT, securityRef, type SecurityReportView } from '../safety';

function State(props: { r: SecurityReportView; now: Date }) {
  if (props.r.status === 'closed') return <Chip tone="ok">Closed {props.r.closedAt ? formatDate(props.r.closedAt) : ''}</Chip>;
  const late = props.r.dueAt.getTime() < props.now.getTime();
  return late ? <Chip tone="bad" icon="alert">Reply was due {formatDate(props.r.dueAt)}</Chip> : <Chip tone="warn">Reply by {formatDate(props.r.dueAt)}</Chip>;
}

export function SecurityReportsPage(props: { items: SecurityReportView[]; counts: { open: number; closed: number }; show: 'open' | 'closed'; now: Date; done?: string }) {
  const tabs = [
    { show: 'open', label: 'Open', n: props.counts.open, href: '/security-reports' },
    { show: 'closed', label: 'Closed', n: props.counts.closed, href: '/security-reports?show=closed' },
  ];
  return (
    <>
      <div class="desk-head">
        <div>
          <h1 class="h1">Security reports</h1>
          <p class="sub">From the trust center’s form. People who left an email were told we’d reply within {SEC_REPORT.answerWorkingDays} working days; write to them from security@naiview.com.</p>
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
          <p class="p">{props.show === 'open' ? 'No open security reports.' : 'Nothing closed yet. Each report is deleted a year after it closes.'}</p>
        </Card>
      ) : (
        <ul class="stack scam-list">
          {props.items.map((r) => (
            <li>
              <Card>
                <div class="row row-between">
                  <h2 class="h3">
                    <a href={`/security-reports/${r.number}`}>
                      {securityRef(r.number)}: {r.title}
                    </a>
                  </h2>
                  <State r={r} now={props.now} />
                </div>
                <p class="small">
                  Received {formatDate(r.createdAt)} · {r.email ? 'Email left' : 'No email left'}
                </p>
              </Card>
            </li>
          ))}
        </ul>
      )}
      <p class="small">The 100 newest are shown. A report is deleted a year after it closes, and the reporter’s email 30 days after.</p>
    </>
  );
}

export function SecurityReportPage(props: { r: SecurityReportView; closer: string | null; now: Date; csrf: string; note: string; errors: FieldError[] }) {
  const r = props.r;
  return (
    <div class="stack stack-lg">
      <div class="desk-head">
        <div>
          <h1 class="h1">{securityRef(r.number)}</h1>
          <p class="sub">{r.title}</p>
        </div>
        <State r={r} now={props.now} />
      </div>
      <ErrorSummary errors={props.errors} />
      <Card>
        <KeyValue
          rows={[
            ['Received', formatDate(r.createdAt)],
            // From the public: shown as text, so nobody on the team opens a stranger's link from the desk.
            ['Page or URL', r.place ?? 'None given'],
            ['Reply to', r.email ?? (r.status === 'closed' ? 'Not kept' : 'No email left')],
          ]}
        />
        <h2 class="h3">What they found</h2>
        <p class="p pre scam-body">{r.body}</p>
      </Card>
      {r.status === 'open' ? (
        <Card>
          <h2 class="h2">Close the report</h2>
          <p class="p">Closing sends nothing. Write to the reporter first if they left an email.</p>
          <form method="post" action={`/security-reports/${r.number}/close`} class="stack">
            <CsrfField token={props.csrf} />
            <TextArea
              id="note"
              label="Note for the team"
              hint={`What happened: fixed, not a problem, or a duplicate. ${SEC_REPORT.noteMin} to ${SEC_REPORT.noteMax} characters.`}
              value={props.note}
              error={errFor(props.errors, 'note')}
              rows={3}
              maxlength={SEC_REPORT.noteMax}
            />
            <div>
              <Button>Close report</Button>
            </div>
          </form>
        </Card>
      ) : (
        <Card>
          <h2 class="h2">Closed</h2>
          <p class="p pre">{r.note}</p>
          <p class="small">
            By {props.closer ?? 'a former teammate'}
            {r.closedAt ? `, ${formatDate(r.closedAt)}` : ''}.
          </p>
        </Card>
      )}
    </div>
  );
}
