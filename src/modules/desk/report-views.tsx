/** Screens A05 (reports) and A06 (decide a reported review). */
import type { FieldError } from '../../platform/forms';
import { formatDate, num, plural } from '../../platform/text';
import { Alert, Button, Card, Chip, CsrfField, ErrorSummary, errFor, Icon, SelectField, Stars, TextArea } from '../../views/ui';
import {
  CHANGE_REASONS, DECISION_REASONS, describeFile, proofLine, REMOVE_REASONS, REPORT_REASON_SHORT, REPORT_REASON_TEXT, type ReportCase, type ReportCaseRow, type ReportCounts,
  type ReportDecisionForm, type ReportOutcome, type ReportShow, reviewRef,
} from '../reviews';

function howLong(ms: number): string {
  const hours = Math.max(1, Math.round(ms / 3_600_000));
  return hours < 48 ? `${hours} h` : `${Math.round(hours / 24)} days`;
}

function Stat(props: { label: string; value: number; note: string }) {
  return (
    <Card tag="div" class="stat">
      <span class="l">{props.label}</span>
      <span class="n">{num(props.value)}</span>
      <span class="l">{props.note}</span>
    </Card>
  );
}

function Due(props: { at: Date; now: Date }) {
  const ms = props.at.getTime() - props.now.getTime();
  return ms < 0 ? <span class="late">{howLong(-ms)} late</span> : <span>In {howLong(ms)}</span>;
}

function CaseStatus(props: { c: Pick<ReportCaseRow, 'status' | 'waitingUntil' | 'answered' | 'business'> }) {
  const { c } = props;
  if (c.status === 'flagged') return <Chip tone="warn" icon="eye">Hidden for now</Chip>;
  if (c.waitingUntil) return <Chip icon="clock">Reviewer has until {formatDate(c.waitingUntil)}</Chip>;
  if (c.business && c.answered) return <Chip tone="ok">Reviewer answered</Chip>;
  return <Chip tone="ok">Ready</Chip>;
}

const SHOWS: [ReportShow, string, keyof ReportCounts][] = [
  ['all', 'All', 'open'],
  ['urgent', 'Urgent', 'urgent'],
  ['late', 'Late', 'late'],
  ['business', 'From businesses', 'business'],
];

/** A row of links that narrows a queue. Each is a plain address, so it works without scripts and can be shared. */
function Filters(props: { base: string; items: { show: string; label: string; n: number }[]; current: string }) {
  return (
    <nav aria-label="Show" class="desk-filters">
      {props.items.map((f) => (
        <a href={f.show === 'all' ? props.base : `${props.base}?show=${f.show}`} class="desk-filter" aria-current={f.show === props.current ? 'true' : undefined}>
          {f.label} <span class="desk-filter-n">{num(f.n)}</span>
        </a>
      ))}
    </nav>
  );
}

export function ReportsPage(props: { cases: ReportCaseRow[]; counts: ReportCounts; show: ReportShow; senior: boolean; products: Map<string, string>; now: Date; done?: string }) {
  const { counts, now } = props;
  const shows = SHOWS.filter(([s]) => s !== 'business' || props.senior).map(([show, label, key]) => ({ show, label, n: counts[key] as number }));
  return (
    <>
      <div class="desk-head">
        <div>
          <h1 class="h1">Reports</h1>
          <p class="sub">Personal details, threats and money asked first: 24 hours. The rest by deadline: 5 working days.</p>
        </div>
      </div>
      {props.done ? (
        <Alert tone="info" role="status">
          {props.done}
        </Alert>
      ) : null}
      <div class="desk-stats">
        <Stat label="Open" value={counts.open} note={counts.oldest ? `Oldest: ${howLong(now.getTime() - counts.oldest.getTime())}` : 'All clear'} />
        <Stat label="Late" value={counts.late} note="Past the deadline" />
        <Stat label="Urgent" value={counts.urgent} note="Decide within 24 hours" />
        {props.senior ? <Stat label="Waiting for the reviewer" value={counts.waiting} note="Business requests: 7 days" /> : null}
      </div>
      <Filters base="/reports" items={shows} current={props.show} />
      {props.cases.length === 0 ? (
        <Card>
          <p class="p">{props.show === 'all' ? 'No open reports. Reports on live reviews show up here.' : 'Nothing here. Try All.'}</p>
        </Card>
      ) : (
        <div class="tbl-wrap desk-table">
          <table class="tbl tbl-cards">
            <thead>
              <tr>
                <th>Review</th>
                <th>Product</th>
                <th>Reported for</th>
                <th>From</th>
                <th>Deadline</th>
                <th>Status</th>
                <th>
                  <span class="visually-hidden">Action</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {props.cases.map((c) => {
                const ref = reviewRef(c.publicId);
                return (
                  <tr>
                    <td>
                      <span class="strong">{ref}</span>
                    </td>
                    <td data-label="Product">{props.products.get(c.listingId) ?? 'Product'}</td>
                    <td data-label="Reported for">
                      <span class="stack stack-xs">
                        <span>{REPORT_REASON_SHORT[c.reason]}</span>
                        {c.reports > 1 ? <span class="small">{plural(c.reports, 'report')}</span> : null}
                      </span>
                    </td>
                    <td data-label="From">{c.business ? 'Business' : 'Reader'}</td>
                    <td data-label="Deadline">
                      <Due at={c.dueAt} now={now} />
                    </td>
                    <td data-label="Status">
                      <CaseStatus c={c} />
                    </td>
                    <td class="num">
                      <a href={`/reports/${c.publicId}`} class="btn btn-secondary btn-sm">
                        Open<span class="visually-hidden"> {ref}</span>
                      </a>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <p class="small">
        One row per review, however many reports it has.
        {props.senior ? ' A business request waits 7 days for the reviewer, then a senior moderator decides.' : ''}
        {counts.open > props.cases.length && props.show === 'all' ? ` The ${props.cases.length} most urgent of ${num(counts.open)} are shown.` : ''}
      </p>
    </>
  );
}

export const EMPTY_REPORT_FORM: ReportDecisionForm & { changeReason: string; removeReason: string; part: string } = { outcome: '', reason: '', note: '', teamNote: '', changeReason: '', removeReason: '', part: '' };
export type ReportFormValues = typeof EMPTY_REPORT_FORM;

const options = (codes: readonly (keyof typeof DECISION_REASONS)[]) => codes.map((c): [string, string] => [c, DECISION_REASONS[c]]);

const CHOICES: [ReportOutcome, string, string][] = [
  ['keep', 'Keep it up', 'It follows our guidelines.'],
  ['hide', 'Hide for now', 'While you check personal details or threats.'],
  ['change', 'Ask for a change', 'Hidden until its writer fixes one part.'],
  ['remove', 'Remove', 'A public note says why. One appeal.'],
];

export function ReportCasePage(props: {
  found: ReportCase;
  product: string;
  now: Date;
  csrf: string;
  form: ReportFormValues;
  errors: FieldError[];
  heard: Record<ReportOutcome, { to: string; subject: string }[]>;
  emails: { to: string; subject: string; text: string }[];
}) {
  const { found, form, errors, product } = props;
  const r = found.review;
  const base = `/reports/${r.publicId}`;
  const asks = found.reports.filter((x) => x.reporterKind === 'vendor');
  const readers = found.reports.filter((x) => x.reporterKind === 'member');
  const answer = asks.find((x) => x.answeredAt);
  const allowed = CHOICES.filter(([o]) => (o === 'hide' ? found.canHide : !found.waitingUntil));
  const what = found.business ? 'a removal request from the business' : plural(found.reports.length, 'report');
  const words: [string, string][] = [
    ['Does well', r.likesText],
    ['Lets them down', r.dislikesText],
    ['What changed', r.problemText],
  ];
  return (
    <>
      <div class="desk-head">
        <div>
          <h1 class="h1">Review {reviewRef(r.publicId)}</h1>
          <p class="sub">
            {product} · {what} · decide by {formatDate(found.dueAt)}
          </p>
        </div>
        <a href="/reports" class="btn btn-secondary">
          Back to reports
        </a>
      </div>
      <ErrorSummary errors={errors} />
      <form method="post" action={`${base}/decide`} class="desk-grid decide-report" novalidate>
        <CsrfField token={props.csrf} />
        <div class="stack stack-lg">
          {asks.length ? (
            <Card class="report-card ask">
              <h2 class="h3 row row-sm">
                <Icon name="flag" size={20} />
                What the business says
              </h2>
              {asks.map((x) => (
                <div class="stack stack-sm">
                  <div class="chips">
                    <Chip tone="warn">{REPORT_REASON_SHORT[x.reason]}</Chip>
                    <Chip>Request {formatDate(x.createdAt)}</Chip>
                  </div>
                  <p class="quote pre">“{x.details}”</p>
                </div>
              ))}
              <p class="small">You see the business, not the person who filed it. The reviewer never learns either.</p>
            </Card>
          ) : null}
          {readers.length ? (
            <Card class="report-card">
              <h2 class="h3 row row-sm">
                <Icon name="flag" size={20} />
                {readers.length > 1 ? `What ${readers.length} readers say` : 'What the reader says'}
              </h2>
              <ul class="risk-list">
                {readers.map((x) => (
                  <li>
                    <span>
                      <strong>{REPORT_REASON_TEXT[x.reason]}</strong>
                      <span class="line pre">“{x.details}”</span>
                    </span>
                    <span class="small">{formatDate(x.createdAt)}</span>
                  </li>
                ))}
              </ul>
              <p class="small">The reviewer never learns who reported it.</p>
            </Card>
          ) : null}
          {asks.length ? (
            answer ? (
              <Card class="proof-card">
                <h2 class="h3">
                  The reviewer’s answer <span class="muted">· {formatDate(answer.answeredAt!)}</span>
                </h2>
                {answer.answer ? <p class="quote pre">“{answer.answer}”</p> : <p class="p">No note, only a file.</p>}
                {found.proof ? (
                  <>
                    <div class="row row-between proof-row">
                      <div class="row row-sm">
                        <Icon name="file" size={22} />
                        <span>
                          <span class="strong">Proof</span>
                          <br />
                          <span class="small">{describeFile(found.proof)}</span>
                        </span>
                      </div>
                      <a href={`${base}/proof`} target="_blank" rel="noopener" class="btn btn-secondary">
                        <Icon name="external" size={17} />
                        Open the file
                      </a>
                    </div>
                    <p class="proof-lock">
                      <Icon name="lock" size={16} />
                      <span>Each opening is recorded. It’s deleted when you decide.</span>
                    </p>
                  </>
                ) : null}
              </Card>
            ) : found.waitingUntil ? (
              <Alert tone="info" title="Waiting for the reviewer">
                <p>
                  They can answer until {formatDate(found.waitingUntil)}. Until then you can {found.canHide ? 'only hide the review' : 'only read'}.
                </p>
              </Alert>
            ) : (
              <p class="small">The reviewer didn’t answer in their 7 days.</p>
            )
          ) : null}
          <Card>
            <div class="chips">
              {r.status === 'flagged' ? (
                <Chip tone="warn" icon="eye">
                  Hidden for now
                </Chip>
              ) : null}
              {r.publishedAt ? <Chip>Published {formatDate(r.publishedAt)}</Chip> : null}
              <Chip>{proofLine(r)}</Chip>
            </div>
            <div class="row row-sm">
              <Stars rating={r.rating} />
              <span class="small">{r.displayName}</span>
            </div>
            <h2 class="review-title">{r.title}</h2>
            <dl class="desk-words">
              {words
                .filter(([, text]) => text)
                .map(([label, text]) => (
                  <div>
                    <dt>{label}</dt>
                    <dd class="pre">{text}</dd>
                  </div>
                ))}
            </dl>
          </Card>
        </div>

        <Card class="decide-side">
          <h2 class="h3">Your decision</h2>
          {allowed.length === 0 ? (
            <p class="p">Nothing to decide until {formatDate(found.waitingUntil!)}.</p>
          ) : (
            <>
              <fieldset class="fs choices" id="f-outcome" aria-describedby={errFor(errors, 'outcome') ? 'e-outcome' : undefined}>
                <legend class="visually-hidden">What happens to this review?</legend>
                {allowed.map(([value, label, hint]) => (
                  <label class="check">
                    <input type="radio" name="outcome" value={value} checked={form.outcome === value} />
                    <span>
                      <span class="strong">{label}</span>
                      <br />
                      <span class="small">{hint}</span>
                    </span>
                  </label>
                ))}
                {errFor(errors, 'outcome') ? (
                  <span class="err" id="e-outcome">
                    <Icon name="alert" size={14} />
                    {errFor(errors, 'outcome')}
                  </span>
                ) : null}
              </fieldset>
              <div class="when-change">
                <SelectField id="changeReason" label="Rule it breaks" options={options(CHANGE_REASONS)} value={form.changeReason} error={errFor(errors, 'reason')} />
              </div>
              <div class="when-remove">
                <SelectField id="removeReason" label="Rule it breaks" options={options(REMOVE_REASONS)} value={form.removeReason} error={errFor(errors, 'reason')} />
              </div>
              <div class="when-hide">
                <TextArea id="part" label="What it shows (sent to the reviewer)" rows={2} maxlength={200} value={form.part} error={errFor(errors, 'part')} hint="Such as “someone’s phone number”." />
              </div>
              <div class="when-final">
                <TextArea id="note" label="Why (both sides read this)" rows={3} maxlength={1200} value={form.note} error={errFor(errors, 'note')} hint="Never name one side to the other." />
              </div>
              <TextArea id="teamNote" label="Note for the team" optional rows={2} maxlength={1200} value={form.teamNote} error={errFor(errors, 'teamNote')} />
              <div class="stack stack-sm heard">
                <p class="strong">Who hears what</p>
                {allowed.map(([o]) => (
                  <div class={`heard-${o} stack stack-sm`}>
                    {props.heard[o].map((m) => (
                      <div class="heard-mail">
                        <span class="small">{m.to}</span>
                        <span class="strong">{m.subject}</span>
                      </div>
                    ))}
                  </div>
                ))}
              </div>
              {props.emails.length ? (
                <div class="stack stack-sm" id="email">
                  <h3 class="h3">The emails</h3>
                  {props.emails.map((m) => (
                    <div class="stack stack-xs">
                      <p class="small">{m.to}</p>
                      <p class="strong">{m.subject}</p>
                      <pre class="mail-text" tabindex={0} aria-label={`Email to ${m.to.toLowerCase()}`}>
                        {m.text}
                      </pre>
                    </div>
                  ))}
                  <Button name="intent" value="send" block>
                    Send and finish
                  </Button>
                  <Button name="intent" value="look" kind="secondary" block>
                    Update the emails
                  </Button>
                </div>
              ) : (
                <Button name="intent" value="look" block>
                  Continue
                </Button>
              )}
              {found.proof ? <p class="small">The proof file is deleted either way.</p> : null}
            </>
          )}
        </Card>
      </form>
    </>
  );
}
