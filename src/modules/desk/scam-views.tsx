/** The desk's list of scam reports (Y06). */
import { formatDate, num } from '../../platform/text';
import { Alert, Button, Card, Chip, CsrfField } from '../../views/ui';
import { answerBy, ASKS, reportNumber, type ScamReportView } from '../safety';

const ASK_LABEL = new Map(ASKS);

export function ScamReportsPage(props: { items: ScamReportView[]; counts: { open: number; done: number }; show: 'open' | 'done'; csrf: string; done?: string }) {
  const tabs = [
    { show: 'open', label: 'Open', n: props.counts.open, href: '/scam-reports' },
    { show: 'done', label: 'Done', n: props.counts.done, href: '/scam-reports?show=done' },
  ];
  return (
    <>
      <div class="desk-head">
        <div>
          <h1 class="h1">Scam reports</h1>
          <p class="sub">From “Is this really NaiView?”. Warn people who left an email, and tell the team if someone is using our name.</p>
        </div>
      </div>
      {props.done ? (
        <Alert tone="info" role="status">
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
          <p class="p">{props.show === 'open' ? 'No open scam reports.' : 'Nothing marked done yet. Reports are deleted a year after they arrive.'}</p>
        </Card>
      ) : (
        <ul class="stack scam-list">
          {props.items.map((r) => (
            <li>
              <Card>
                <div class="row row-between">
                  <h2 class="h3">{reportNumber(r.number)}</h2>
                  <span class="small">{formatDate(r.createdAt)}</span>
                </div>
                {r.asked.length ? (
                  <p class="row">
                    {r.asked.map((a) => (
                      <Chip tone="bad">{ASK_LABEL.get(a) ?? a}</Chip>
                    ))}
                  </p>
                ) : null}
                <p class="p pre scam-body">{r.body}</p>
                <p class="small">
                  {r.email ? (
                    <>
                      Reply to: <span class="strong">{r.email}</span>
                      {r.status === 'open' ? ` · We said we’d answer by ${formatDate(answerBy(r.createdAt))}` : null}
                    </>
                  ) : (
                    'No email left.'
                  )}
                </p>
                {r.status === 'open' ? (
                  <form method="post" action={`/scam-reports/${r.id}/done`}>
                    <CsrfField token={props.csrf} />
                    <Button kind="secondary" size="sm">
                      Mark done<span class="visually-hidden"> {reportNumber(r.number)}</span>
                    </Button>
                  </form>
                ) : null}
              </Card>
            </li>
          ))}
        </ul>
      )}
      <p class="small">The 100 newest are shown. Each report is deleted a year after it arrives.</p>
    </>
  );
}
