/** The desk's list of Trust Map questions (G02). */
import { formatDate, num } from '../../platform/text';
import { Alert, Button, Card, Chip, CsrfField, TextArea } from '../../views/ui';
import { MAP, type MapQuestionView, questionNumber } from '../discovery';

export interface FixError {
  id: string;
  message: string;
  value: string;
}

export function MapQuestionsPage(props: { items: MapQuestionView[]; counts: { open: number; done: number }; show: 'open' | 'done'; csrf: string; done?: string; fixError?: FixError }) {
  const tabs = [
    { show: 'open', label: 'Open', n: props.counts.open, href: '/map-questions' },
    { show: 'done', label: 'Done', n: props.counts.done, href: '/map-questions?show=done' },
  ];
  return (
    <>
      <div class="desk-head">
        <div>
          <h1 class="h1">Trust Map questions</h1>
          <p class="sub">From “Think a position is wrong?”. Check the data, reply by email within 5 working days, and fix the map only when the data was wrong.</p>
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
          <p class="p">{props.show === 'open' ? 'No open questions.' : 'Nothing marked done yet. Questions are deleted a year after they arrive.'}</p>
        </Card>
      ) : (
        <ul class="stack scam-list">
          {props.items.map((q) => {
            const err = props.fixError?.id === q.id ? props.fixError : undefined;
            return (
              <li>
                <Card label={questionNumber(q.number)}>
                  <div class="row row-between">
                    <h2 class="h3">{questionNumber(q.number)}</h2>
                    <span class="small">{formatDate(q.createdAt)}</span>
                  </div>
                  <p class="row">
                    <Chip tone="neutral">{q.product}</Chip>
                    {q.category ? (
                      <a href={`/categories/${q.category.slug}/trust-map`} class="small">
                        {q.category.name} Trust Map
                      </a>
                    ) : null}
                    {q.outcome ? <Chip tone={q.outcome === 'fixed' ? 'ok' : 'neutral'}>{q.outcome === 'fixed' ? 'Map fixed' : 'No change'}</Chip> : null}
                  </p>
                  <p class="p pre scam-body">{q.body}</p>
                  <p class="small">
                    Reply to: <span class="strong">{q.email}</span>
                  </p>
                  {q.status === 'open' ? (
                    <div class="stack stack-sm">
                      <form method="post" action={`/map-questions/${q.id}/done`}>
                        <CsrfField token={props.csrf} />
                        <Button kind="secondary" size="sm">
                          Done, no change<span class="visually-hidden"> for {questionNumber(q.number)}</span>
                        </Button>
                      </form>
                      <details open={err ? true : undefined}>
                        <summary>The data was wrong: fix the map</summary>
                        <form method="post" action={`/map-questions/${q.id}/fix`} class="stack stack-sm" novalidate>
                          <CsrfField token={props.csrf} />
                          <TextArea
                            id={`note-${q.id}`}
                            name="note"
                            label="Public note on the map"
                            hint={`${MAP.fixMin} to ${MAP.fixMax} characters. Say what was wrong. The map is rebuilt from today’s data.`}
                            value={err?.value}
                            error={err?.message}
                            rows={3}
                            maxlength={MAP.fixMax}
                          />
                          <div>
                            <Button size="sm">Rebuild the map with this note</Button>
                          </div>
                        </form>
                      </details>
                    </div>
                  ) : null}
                </Card>
              </li>
            );
          })}
        </ul>
      )}
      <p class="small">The 100 oldest open questions are shown. Each question is deleted a year after it arrives.</p>
    </>
  );
}
