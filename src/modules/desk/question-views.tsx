/** The desk's "Questions and answers" page: reported posts, and one post with its reports and the decision. */
import type { FieldError } from '../../platform/forms';
import { formatDate, plural } from '../../platform/text';
import { Alert, Button, Card, Chip, CsrfField, ErrorSummary, errFor, Icon, SelectField, TextArea } from '../../views/ui';
import { type NewPost, type PostCase, QA, REMOVE_REASONS, type RemoveForm, REPORT_REASONS, type ReportedLine } from '../community';
import type { PersonView } from '../identity';

const REASON = new Map(REPORT_REASONS);
const casePath = (kind: string, publicId: string) => `/questions/${kind}/${publicId}`;

export function QuestionReportsPage(props: { items: ReportedLine[]; total: number; fresh: NewPost[]; done?: string }) {
  return (
    <>
      <div class="desk-head">
        <div>
          <h1 class="h1">Questions and answers</h1>
          <p class="sub">Posts people reported on product pages and in the community. Keep a post up, or remove it with a reason its writer reads.</p>
        </div>
      </div>
      {props.done ? (
        <Alert tone="info" role="status">
          {props.done}
        </Alert>
      ) : null}
      {props.items.length === 0 ? (
        <Card>
          <p class="p">No open reports. Reported questions and answers show up here.</p>
        </Card>
      ) : (
        <div class="tbl-wrap desk-table">
          <table class="tbl tbl-cards">
            <thead>
              <tr>
                <th>Post</th>
                <th>About</th>
                <th>Words</th>
                <th>Reported for</th>
                <th>First report</th>
                <th>
                  <span class="visually-hidden">Action</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {props.items.map((x) => (
                <tr>
                  <td>
                    <span class="stack stack-xs">
                      <span class="strong">{x.ref}</span>
                      <span class="small">{x.kind === 'question' ? 'Question' : 'Answer'}</span>
                    </span>
                  </td>
                  <td data-label="About">{x.about}</td>
                  <td data-label="Words" class="scam-body">
                    {x.body.length > 120 ? `${x.body.slice(0, 119)}…` : x.body}
                  </td>
                  <td data-label="Reported for">
                    <span class="stack stack-xs">
                      <span>{x.reasons.map((r) => REASON.get(r) ?? r).join(', ')}</span>
                      {x.reports > 1 ? <span class="small">{plural(x.reports, 'report')}</span> : null}
                    </span>
                  </td>
                  <td data-label="First report">{formatDate(x.first)}</td>
                  <td class="num">
                    <a href={casePath(x.kind, x.publicId)} class="btn btn-secondary btn-sm">
                      Open<span class="visually-hidden"> {x.ref}</span>
                    </a>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p class="small">
        One row per post, however many reports it has.{props.total > props.items.length ? ` The ${props.items.length} oldest of ${props.total} are shown.` : ''}
      </p>
      <Card>
        <h2 class="h3">New this week</h2>
        {props.fresh.length ? (
          <ul class="risk-list">
            {props.fresh.map((x) => (
              <li>
                <span class="scam-body">
                  <a href={casePath(x.kind, x.publicId)}>{x.ref}</a> {x.body.length > 120 ? `${x.body.slice(0, 119)}…` : x.body}
                </span>
                <span class="small">
                  {x.about} · {x.author} · {formatDate(x.at)}
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <p class="p">Nothing posted in the last 7 days.</p>
        )}
        <p class="small">The newest 30 posts, reported or not. Look here for advertising nobody has reported yet.</p>
      </Card>
    </>
  );
}

export function QuestionCasePage(props: { found: PostCase; writer: PersonView | null; site: string; csrf: string; form: RemoveForm; errors: FieldError[] }) {
  const { found, form, errors } = props;
  const post = found.answer ?? found.question;
  const live = post.status === 'live';
  const open = found.reports.filter((r) => r.status === 'open');
  const about = found.about;
  const base = casePath(found.kind, post.publicId);
  const page = about ? props.site + about.path : null;
  const { writer } = props;
  return (
    <>
      <div class="desk-head">
        <div>
          <h1 class="h1">
            {found.kind === 'question' ? 'Question' : 'Answer'} {found.ref}
          </h1>
          <p class="sub">
            {about?.name ?? 'A removed listing'} · {open.length ? plural(open.length, 'open report') : 'no open reports'}
          </p>
        </div>
        <a href="/questions" class="btn btn-secondary">
          Back to questions and answers
        </a>
      </div>
      <ErrorSummary errors={errors} />
      <div class="desk-grid">
        <div class="stack stack-lg">
          <Card>
            <div class="chips">
              {live ? <Chip tone="ok">Live</Chip> : <Chip tone="bad">Removed {post.removedAt ? formatDate(post.removedAt) : ''}</Chip>}
              <Chip>Posted {formatDate(post.createdAt)}</Chip>
              {found.line ? <Chip tone="teal">{found.line}</Chip> : null}
              {post.anonymous ? <Chip tone="warn">Posted without a name</Chip> : null}
            </div>
            <dl class="desk-words">
              <div>
                <dt>The question</dt>
                <dd class="pre">{found.question.body}</dd>
              </div>
              {found.answer ? (
                <div>
                  <dt>The answer</dt>
                  <dd class="pre">{found.answer.body}</dd>
                </div>
              ) : found.question.details ? (
                <div>
                  <dt>Details</dt>
                  <dd class="pre">{found.question.details}</dd>
                </div>
              ) : null}
              <div>
                <dt>Written by</dt>
                <dd>{post.anonymous ? `${writer?.name ?? 'A deleted account'}. Readers see “${post.authorName}”.` : post.authorName}</dd>
              </div>
              {found.question.choices ? (
                <div>
                  <dt>Poll choices</dt>
                  <dd class="pre">{found.question.choices.join('\n')}</dd>
                </div>
              ) : null}
              {found.names.length ? (
                <div>
                  <dt>Products named</dt>
                  <dd>{found.names.join(', ')}</dd>
                </div>
              ) : null}
              {writer ? (
                <div>
                  <dt>Their account</dt>
                  <dd>
                    Since {formatDate(writer.createdAt)}, with an email at {writer.emailDomain}
                  </dd>
                </div>
              ) : null}
            </dl>
            {page && live ? (
              <a href={page} target="_blank" rel="noopener" class="small">
                See it on NaiView
              </a>
            ) : null}
          </Card>
          <Card class="report-card">
            <h2 class="h3 row row-sm">
              <Icon name="flag" size={20} />
              {found.reports.length ? plural(found.reports.length, 'report') : 'No reports'}
            </h2>
            {found.reports.length ? (
              <ul class="risk-list">
                {found.reports.map((r) => (
                  <li>
                    <span>{REASON.get(r.reason) ?? r.reason}</span>
                    <span class="small">
                      {formatDate(r.createdAt)} · {r.status === 'open' ? 'Open' : r.status === 'upheld' ? 'Removed' : 'Kept'}
                    </span>
                  </li>
                ))}
              </ul>
            ) : null}
            <p class="small">The writer never learns who reported it.</p>
          </Card>
        </div>

        <Card class="decide-side">
          <h2 class="h3">Your decision</h2>
          {!live ? (
            <p class="p">This post is already down{post.removedReason ? `: ${REMOVE_REASONS.find(([k]) => k === post.removedReason)?.[1] ?? post.removedReason}` : ''}.</p>
          ) : (
            <>
              {open.length ? (
                <form method="post" action={`${base}/keep`} class="stack stack-sm">
                  <CsrfField token={props.csrf} />
                  <p class="small">Nothing here breaks our guidelines. The reports close and nobody is emailed.</p>
                  <Button kind="secondary" icon="check">
                    Keep it up
                  </Button>
                </form>
              ) : null}
              <form method="post" action={`${base}/remove`} class="stack" novalidate>
                <CsrfField token={props.csrf} />
                <SelectField id="reason" label="Rule it breaks" options={REMOVE_REASONS.map(([k, label]) => [k, label])} value={form.reason} error={errFor(errors, 'reason')} />
                <TextArea
                  id="note"
                  label="Note to the writer"
                  optional
                  rows={3}
                  maxlength={QA.noteMax}
                  value={form.note}
                  error={errFor(errors, 'note')}
                  hint="Sent with the reason. Never say who reported it."
                />
                <p class="small">{found.kind === 'question' ? 'The question comes down with its answers. ' : ''}Its writer gets an email with the reason and our guidelines.</p>
                <Button kind="danger" icon="trash">
                  Remove and email the writer
                </Button>
              </form>
            </>
          )}
        </Card>
      </div>
    </>
  );
}
