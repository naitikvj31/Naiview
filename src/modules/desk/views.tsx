/** Screens A03 (review queue) and A04 (decide a review). */
import type { FieldError } from '../../platform/forms';
import { num, plural } from '../../platform/text';
import { Alert, Bar, Button, Card, Chip, CsrfField, errFor, ErrorSummary, Icon, Segmented, SelectField, Stars, Stat, TextArea } from '../../views/ui';
import type { NeedRow } from '../catalog';
import {
  DECISION_REASONS, type DecisionForm, describeFile, DESK, DURATION, EDIT_REASON_OPTS, extraAnswerText, FIX_REASONS, FREQUENCY, type HeldEdit, type HeldReview, labelOf, PARTS, type QueueCounts,
  PART_DOWN, type QueueItem, REJECT_REASONS, reviewRef, STARS_AFTER_REPLY_DAYS,
} from '../reviews';
import { REASON_TEXT } from '../trust';

const HOUR = 3_600_000;

export function howLong(ms: number): string {
  const minutes = Math.max(1, Math.round(ms / 60_000));
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.round(ms / HOUR);
  return hours < 48 ? `${hours} h` : `${Math.round(hours / 24)} days`;
}

export function why(item: QueueItem): string {
  if (item.queue.kind === 'appeal') return 'Appeal against a decision';
  if (item.queue.kind === 'edit') return 'An edit to a live review';
  if (item.queue.question) return 'A moderator has a question';
  if (item.review.reasonCodes.includes(PART_DOWN)) return 'Its writer’s earlier words are down for copyright';
  if (item.review.riskScore === null) return 'The automatic checks didn’t finish';
  return REASON_TEXT[item.review.reasonCodes[0] ?? ''] ?? 'Nothing unusual';
}

export function QueuePage(props: {
  items: QueueItem[];
  counts: QueueCounts;
  today: { publish: number; fix: number; reject: number };
  products: Map<string, string>;
  names: Map<string, string>;
  me: string;
  now: Date;
  csrf: string;
  done?: string;
}) {
  const { counts, today, now } = props;
  const waited = (d: Date) => howLong(now.getTime() - d.getTime());
  return (
    <>
      <div class="desk-head">
        <div>
          <h1 class="h1">Review queue</h1>
          <p class="sub">Most urgent first. Decide each review within {DESK.dueHours} hours.</p>
        </div>
        <form method="post" action="/reviews/next">
          <CsrfField token={props.csrf} />
          <Button iconRight="arrow">Take the next review</Button>
        </form>
      </div>
      {props.done ? (
        <Alert tone="info" role="status">
          {props.done}
        </Alert>
      ) : null}
      <div class="desk-stats">
        <Stat label="Waiting" value={counts.waiting} note={counts.oldest ? `Oldest: ${waited(counts.oldest)}` : 'All clear'} />
        <Stat label="Late" value={counts.late} note="Past their time" />
        <Stat label="With proof" value={counts.withProof} note="Files are deleted on decision" />
        <Stat label="Decided by you today" value={today.publish + today.fix + today.reject} note={`${today.publish} live, ${today.fix} to change, ${today.reject} not published`} />
      </div>
      {props.items.length === 0 ? (
        <Card>
          <p class="p">Nothing is waiting. New reviews show up here as they are sent.</p>
        </Card>
      ) : (
        <div class="tbl-wrap desk-table">
          <table class="tbl tbl-cards">
            <thead>
              <tr>
                <th>Review</th>
                <th>Product</th>
                <th>Stars</th>
                <th>Risk</th>
                <th>Why look closely</th>
                <th>Waiting</th>
                <th>With</th>
                <th>
                  <span class="visually-hidden">Action</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {props.items.map((item) => {
                const { queue: q, review } = item;
                const ref = reviewRef(review.publicId);
                const holder = q.claimedUntil && q.claimedUntil >= now ? q.claimedBy : null;
                const mine = holder === props.me;
                const risk = review.riskScore ?? 0;
                return (
                  <tr>
                    <td>
                      <span class="strong">{ref}</span>
                    </td>
                    <td data-label="Product">{props.products.get(review.listingId) ?? 'Product'}</td>
                    <td data-label="Stars">{review.rating}</td>
                    <td data-label="Risk">
                      <span class={`risk ${risk > DESK.seniorRisk ? 'risk-high' : ''}`}>
                        {risk}
                        <Bar pct={risk} tone="teal" />
                      </span>
                    </td>
                    <td data-label="Why">
                      <span class="stack stack-xs">
                        {item.hasProof ? (
                          <Chip tone="teal" icon="file">
                            Proof attached
                          </Chip>
                        ) : null}
                        <span>{why(item)}</span>
                      </span>
                    </td>
                    <td data-label="Waiting">
                      {waited(q.createdAt)}
                      {q.dueAt < now ? <span class="late"> Late</span> : null}
                    </td>
                    <td data-label="With">{mine ? 'You' : holder ? (props.names.get(holder) ?? 'A colleague') : <span class="muted">Free</span>}</td>
                    <td class="num">
                      {holder && !mine ? null : (
                        <form method="post" action={`/reviews/${review.publicId}/take`}>
                          <CsrfField token={props.csrf} />
                          <Button kind="secondary" size="sm">
                            {mine ? 'Open' : 'Take'}
                            <span class="visually-hidden"> {ref}</span>
                          </Button>
                        </form>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <p class="small">
        A review you take is yours for {DESK.claimMinutes} minutes. After that anyone can take it.
        {counts.waiting > props.items.length ? ` The ${props.items.length} most urgent of ${num(counts.waiting)} are shown.` : ''}
      </p>
    </>
  );
}

export const EMPTY_DECISION: DecisionForm = { action: '', proof: '', fixReason: '', rejectReason: '', note: '', teamNote: '' };

const options = (codes: readonly (keyof typeof DECISION_REASONS)[]) => codes.map((c): [string, string] => [c, DECISION_REASONS[c]]);

const ACTION_DONE = { publish: 'Published', fix: 'Asked for a change', reject: 'Not published', remove: 'Removed after a report' } as const;

function Choice(props: { value: string; label: string; hint: string; form: DecisionForm }) {
  return (
    <label class="check">
      <input type="radio" name="action" value={props.value} checked={props.form.action === props.value} />
      <span>
        <span class="strong">{props.label}</span>
        <br />
        <span class="small">{props.hint}</span>
      </span>
    </label>
  );
}

export function DecidePage(props: {
  held: HeldReview;
  product: string;
  author: { createdAt: Date; emailDomain: string } | null;
  risks: { code: string; points: number }[];
  needs: NeedRow[];
  names: Map<string, string>;
  now: Date;
  senior: boolean;
  csrf: string;
  form: DecisionForm;
  errors: FieldError[];
  email: { subject: string; text: string } | null;
  question: string;
  questionError?: string;
}) {
  const { held, form, errors, product } = props;
  const { review: r, queue: q, proof, appeal } = held;
  const base = `/reviews/${r.publicId}`;
  const minutes = Math.max(1, Math.round((q.claimedUntil!.getTime() - props.now.getTime()) / 60_000));
  const accountAge = props.author ? howLong(props.now.getTime() - props.author.createdAt.getTime()) : '';
  const said = (works: boolean) => props.needs.filter((n) => r.needAnswers[n.id] === works).map((n) => n.name).join(', ');
  const thumbs = (up: boolean) => Object.entries(r.featureThumbs).filter(([, v]) => v === up).map(([name]) => name).join(', ');
  const words: [string, string][] = [
    ['Does well', r.likesText],
    ['Lets them down', r.dislikesText],
    ['What changed', r.problemText],
    ['Works', said(true)],
    ['Doesn’t work', said(false)],
    ['Parts', PARTS.map(([k, label]) => `${label} ${r.parts[k] || 'not used'}`).join(', ')],
    ['Liked', thumbs(true)],
    ['Didn’t like', thumbs(false)],
    ['Extra questions', r.extraAnswers.map((a) => `${a.text}: ${extraAnswerText(a)}`).join(', ')],
  ];
  const askAppealFirst = appeal ? held.decisions.find((d) => d.id === appeal.decisionId) : undefined;
  return (
    <>
      <div class="desk-head">
        <div>
          <h1 class="h1">Review {reviewRef(r.publicId)}</h1>
          <p class="sub">
            {product} · yours for {plural(minutes, 'more minute')}
          </p>
        </div>
        <form method="post" action={`${base}/back`}>
          <CsrfField token={props.csrf} />
          <Button kind="secondary">Put it back</Button>
        </form>
      </div>
      <ErrorSummary errors={errors} />
      {q.question ? (
        <Alert tone="info" title={`${props.names.get(q.askedBy ?? '') ?? 'A moderator'} asks`}>
          <p>{q.question}</p>
        </Alert>
      ) : null}
      {r.reasonCodes.includes(PART_DOWN) ? (
        <Alert tone="warn" title="A copyright notice is in force">
          Part of what this person wrote about {product} is down after a copyright notice. If this review may bring those words back, ask a senior to check with the legal desk before it goes live.
        </Alert>
      ) : null}
      {appeal ? (
        <Alert tone="warn" title="The writer appealed">
          <p class="pre">{appeal.body}</p>
        </Alert>
      ) : null}
      <form method="post" action={`${base}/decide`} class="desk-grid decide" novalidate>
        <CsrfField token={props.csrf} />
        <div class="stack stack-lg">
          <Card>
            <div class="chips">
              <Chip icon="clock">Waiting {howLong(props.now.getTime() - q.createdAt.getTime())}</Chip>
              <Chip tone={(r.riskScore ?? 0) > DESK.seniorRisk ? 'warn' : 'neutral'}>Risk {r.riskScore ?? 0} of 100</Chip>
              <Chip>
                {r.relationship === 'use_now' ? 'Uses it now' : 'Used it before'} · {labelOf(DURATION, r.usageDuration)} · {labelOf(FREQUENCY, r.usageFrequency)?.toLowerCase()}
              </Chip>
            </div>
            <div>
              <p class="strong">{r.displayName}</p>
              <p class="small">
                {props.author ? `Account ${accountAge} old · ` : ''}
                {held.authorReviews === 1 ? 'first review' : `${num(held.authorReviews)} reviews`}
                {props.author ? ` · email at ${props.author.emailDomain}` : ''}
              </p>
            </div>
            <div class="row row-sm">
              <Stars rating={r.rating} />
              <span class="small">Would recommend: {r.recommendScore} of 10</span>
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

          {proof ? (
            <Card class="proof-card">
              <div class="row row-between">
                <div class="row row-sm">
                  <Icon name="file" size={24} />
                  <div>
                    <h2 class="h3">Proof</h2>
                    <p class="small">{describeFile(proof)}</p>
                  </div>
                </div>
                <a href={`${base}/proof`} target="_blank" rel="noopener" class="btn btn-secondary">
                  <Icon name="external" size={17} />
                  Open the file
                </a>
              </div>
              <Segmented
                id="proof"
                legend={`Does it show they use ${product}?`}
                options={[
                  ['invoice', 'Yes, an invoice or receipt'],
                  ['screenshot', 'Yes, a screenshot'],
                  ['no', 'No'],
                ]}
                value={form.proof}
                error={errFor(errors, 'proof')}
              />
              <p class="proof-lock">
                <Icon name="lock" size={16} />
                <span>Only you can open it, and each opening is recorded. It’s deleted when you decide. Don’t save a copy.</span>
              </p>
            </Card>
          ) : r.proofMethod ? (
            <Alert tone="ok">Proof was checked before and accepted ({r.proofMethod}).</Alert>
          ) : null}

          <Card>
            <h2 class="h3">What the checks found</h2>
            {props.risks.length ? (
              <ul class="risk-list">
                {props.risks.map((x) => (
                  <li>
                    <span>{REASON_TEXT[x.code] ?? x.code}</span>
                    <strong>+{x.points}</strong>
                  </li>
                ))}
              </ul>
            ) : (
              <p class="p">Nothing raised the risk.</p>
            )}
          </Card>

          {held.decisions.length ? (
            <Card>
              <h2 class="h3">Decided before</h2>
              <ul class="risk-list">
                {held.decisions.map((d) => (
                  <li>
                    <span>
                      <strong>{ACTION_DONE[d.action]}</strong>
                      {d.reason ? `: ${DECISION_REASONS[d.reason as keyof typeof DECISION_REASONS].toLowerCase()}` : ''}
                      {d.note ? <span class="small line">To the reviewer: “{d.note}”</span> : null}
                      {d.teamNote ? <span class="small line">For the team: “{d.teamNote}”</span> : null}
                    </span>
                    <span class="small">{props.names.get(d.decidedBy) ?? 'A colleague'}</span>
                  </li>
                ))}
              </ul>
            </Card>
          ) : null}
        </div>

        <Card class="decide-side">
          <h2 class="h3">Your decision</h2>
          <fieldset class="fs choices" id="f-action" aria-describedby={errFor(errors, 'action') ? 'e-action' : undefined}>
            <legend class="visually-hidden">What happens to this review?</legend>
            <Choice value="publish" label="Publish" hint={appeal ? 'You agree with the writer. It goes live now.' : 'It goes live now.'} form={form} />
            {appeal ? null : <Choice value="fix" label="Ask for a change" hint="They get an email and can send it again." form={form} />}
            <Choice
              value="reject"
              label={appeal ? 'Keep the first decision' : 'Don’t publish'}
              hint={appeal ? `It was: ${askAppealFirst ? ACTION_DONE[askAppealFirst.action].toLowerCase() : 'not published'}. This is final.` : 'They get the reason and can appeal once.'}
              form={form}
            />
            {errFor(errors, 'action') ? (
              <span class="err" id="e-action">
                <Icon name="alert" size={14} />
                {errFor(errors, 'action')}
              </span>
            ) : null}
          </fieldset>
          {appeal ? null : (
            <>
              <div class="when-fix">
                <SelectField id="fixReason" label="What to change" options={options(FIX_REASONS)} value={form.fixReason} error={errFor(errors, 'fixReason')} />
              </div>
              <div class="when-reject">
                <SelectField id="rejectReason" label="Why not" options={options(REJECT_REASONS)} value={form.rejectReason} error={errFor(errors, 'rejectReason')} />
              </div>
            </>
          )}
          <div class={appeal ? '' : 'when-email'}>
            <TextArea id="note" label={appeal ? 'Your answer to the writer' : 'Note to the reviewer'} optional={!appeal} rows={3} maxlength={1200} value={form.note} error={errFor(errors, 'note')} />
          </div>
          <TextArea id="teamNote" label="Note for the team" optional rows={2} maxlength={1200} value={form.teamNote} error={errFor(errors, 'teamNote')} />
          {props.email ? (
            <div class="stack stack-sm" id="email">
              <h3 class="h3">The email they get</h3>
              <p class="strong">{props.email.subject}</p>
              <pre class="mail-text" tabindex={0} aria-label="Email text">
                {props.email.text}
              </pre>
              <Button name="intent" value="send" block>
                Send it and finish
              </Button>
              <Button name="intent" value="look" kind="secondary" block>
                Update the email
              </Button>
            </div>
          ) : (
            <Button name="intent" value="look" block>
              Continue
            </Button>
          )}
          {proof ? <p class="small">The proof file is deleted either way.</p> : null}
        </Card>
      </form>

      {props.senior ? null : (
        <Card>
          <details open={!!props.questionError}>
            <summary class="strong">Not sure? Ask a senior</summary>
            <form method="post" action={`${base}/ask`} class="stack" novalidate>
              <CsrfField token={props.csrf} />
              <TextArea id="question" label="Your question" rows={3} maxlength={600} value={props.question} error={props.questionError} hint="The review moves to the seniors’ queue with your question." />
              <div class="form-actions">
                <Button kind="secondary">Send to a senior</Button>
              </div>
            </form>
          </details>
        </Card>
      )}
    </>
  );
}

/** An edit to a live review (section 53): the live words next to the new ones. The live review stays up either way. */
export function EditDecidePage(props: {
  held: HeldReview;
  edit: HeldEdit;
  product: string;
  company: string;
  risks: { code: string; points: number }[];
  names: Map<string, string>;
  now: Date;
  csrf: string;
}) {
  const { held, product } = props;
  const { review: r, queue: q } = held;
  const e = props.edit.edit;
  const base = `/reviews/${r.publicId}`;
  const minutes = Math.max(1, Math.round((q.claimedUntil!.getTime() - props.now.getTime()) / 60_000));
  const reason = EDIT_REASON_OPTS(props.company).find(([k]) => k === e.reason)?.[1] ?? e.reason;
  const reply = props.edit.reply;
  const rows: [string, string, string][] = [
    ['Stars', `${e.before.rating} of 5`, `${e.rating} of 5`],
    ['Does well', e.before.likes, e.likesText],
    ['Lets them down', e.before.dislikes, e.dislikesText],
  ];
  return (
    <>
      <div class="desk-head">
        <div>
          <h1 class="h1">Edit to review {reviewRef(r.publicId)}</h1>
          <p class="sub">
            {product} · yours for {plural(minutes, 'more minute')}
          </p>
        </div>
        <form method="post" action={`${base}/back`}>
          <CsrfField token={props.csrf} />
          <Button kind="secondary">Put it back</Button>
        </form>
      </div>
      {q.question ? (
        <Alert tone="info" title={`${props.names.get(q.askedBy ?? '') ?? 'A moderator'} asks`}>
          <p>{q.question}</p>
        </Alert>
      ) : null}
      {e.personFirst === 'stars_after_reply' ? (
        <Alert tone="warn" title="Stars went up after a reply">
          {props.company} replied to this review within {STARS_AFTER_REPLY_DAYS} days, and the edit raises the stars. Check that nothing was offered for it.
        </Alert>
      ) : null}
      {e.personFirst === 'part_down' ? (
        <Alert tone="warn" title="A copyright notice is in force">
          A part of this review is down, and stays down whatever this edit says. If the edit may bring its words back in another part, ask a senior to check with the legal desk.
        </Alert>
      ) : null}
      <form method="post" action={`${base}/edit-decide`} class="desk-grid decide" novalidate>
        <CsrfField token={props.csrf} />
        <div class="stack stack-lg">
          <Card>
            <div class="chips">
              <Chip icon="clock">Waiting {howLong(props.now.getTime() - q.createdAt.getTime())}</Chip>
              <Chip tone={(e.riskScore ?? 0) > DESK.seniorRisk ? 'warn' : 'neutral'}>Risk {e.riskScore ?? 0} of 100</Chip>
              <Chip>{reason}</Chip>
            </div>
            <p class="strong">{r.displayName}</p>
            <h2 class="review-title">{r.title}</h2>
            <div class="tbl-wrap">
              <table class="tbl">
                <thead>
                  <tr>
                    <th scope="col">Part</th>
                    <th scope="col">Live now</th>
                    <th scope="col">The edit</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map(([label, was, now]) => (
                    <tr>
                      <th scope="row">{label}</th>
                      <td class="pre">{was}</td>
                      <td class="pre">{was === now ? 'No change' : <strong>{now}</strong>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
          {reply ? (
            <Card>
              <h2 class="h3">Reply from {reply.vendorName}</h2>
              <p class="pre">{reply.body}</p>
            </Card>
          ) : null}
          <Card>
            <h2 class="h3">What the checks found</h2>
            {props.risks.length ? (
              <ul class="risk-list">
                {props.risks.map((x) => (
                  <li>
                    <span>{REASON_TEXT[x.code] ?? x.code}</span>
                    <strong>+{x.points}</strong>
                  </li>
                ))}
              </ul>
            ) : (
              <p class="p">Nothing raised the risk.</p>
            )}
          </Card>
        </div>
        <Card class="decide-side">
          <h2 class="h3">Your decision</h2>
          <p class="small">Publishing replaces the live stars and words, and the writer gets an email. Keeping the live version leaves the review as it is; the writer sees the edit as not published.</p>
          <Button name="action" value="publish" icon="check">
            Publish the edit
          </Button>
          <Button name="action" value="reject" kind="secondary">
            Keep the live version
          </Button>
        </Card>
      </form>
    </>
  );
}
