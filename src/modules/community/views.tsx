/** Questions and answers on product pages: a product's questions, one question with its answers, and reporting a post. */
import type { Child } from 'hono/jsx';
import type { FieldError } from '../../platform/forms';
import { formatDate, plural } from '../../platform/text';
import { Alert, Button, Card, Checkbox, Chip, Crumbs, CsrfField, ErrorSummary, errFor, Icon, LinkButton, RadioList, TextArea } from '../../views/ui';
import type { ListingRow } from '../catalog';
import { answerLine } from './about';
import { cut, QA, type QuestionForm, REPORT_REASONS } from './domain';
import type { AnswerRow, QuestionLine, QuestionRow } from './repo';
import type { PostKind } from './tables';

/** What the person reading may do on this product's questions. */
export type Standing =
  | { kind: 'closed' }
  | { kind: 'guest' }
  | { kind: 'staff' }
  /** On the business's team with a role that answers for it. */
  | { kind: 'business' }
  | { kind: 'insider'; why: 'domain' | 'team' }
  /** `mayHide`: they have no product here and the account isn't new, so a post may leave the name out. */
  | { kind: 'member'; mayHide: boolean };

const base = (l: ListingRow) => `/products/${l.slug}/questions`;
const initials = (name: string) => {
  const parts = name.replace(/\./g, '').split(/\s+/).filter(Boolean);
  return ((parts[0]?.[0] ?? '') + (parts[1]?.[0] ?? '')).toUpperCase() || 'NV';
};

export function crumbs(l: ListingRow, last?: string) {
  return <Crumbs items={[{ name: 'Home', href: '/' }, { name: l.name, href: `/products/${l.slug}/reviews` }, { name: 'Questions', href: base(l) }, ...(last ? [{ name: last }] : [])]} />;
}

/** Why someone signed in can't post here, or null when they can. */
function cannotPost(can: Standing, l: ListingRow, emailDomain: string): string | null {
  if (can.kind === 'closed') return 'This page isn’t taking new questions or answers right now.';
  if (can.kind === 'staff') return 'Staff accounts can’t ask or answer questions.';
  if (can.kind === 'insider') {
    return can.why === 'domain'
      ? `You’re signed in with an email at ${emailDomain}, which is ${l.companyName}’s own domain, so you can’t ask or answer here.`
      : `You’re on ${l.companyName}’s team on NaiView, or asking to join it. Its owners, admins and editors answer here for ${l.companyName}.`;
  }
  return null;
}

export function HideName(props: { checked: boolean; error?: string }) {
  return <Checkbox id="anonymous" checked={props.checked} label="Post without my name" hint="Readers see “A member”. NaiView’s moderators can still see who wrote it." error={props.error} />;
}

export function Pager(props: { page: number; pages: number; href: (page: number) => string }) {
  if (props.pages < 2) return null;
  return (
    <nav class="pager" aria-label="Pages of questions">
      {props.page > 1 ? (
        <a class="btn btn-secondary btn-sm" href={props.href(props.page - 1)} rel="prev">
          Previous
        </a>
      ) : null}
      <span class="small">
        Page {props.page} of {props.pages}
      </span>
      {props.page < props.pages ? (
        <a class="btn btn-secondary btn-sm" href={props.href(props.page + 1)} rel="next">
          Next
        </a>
      ) : null}
    </nav>
  );
}

function AskBox(props: { listing: ListingRow; can: Standing; signIn: string; emailDomain: string; name: string; csrf: string | null; form: QuestionForm; errors: FieldError[] }) {
  const l = props.listing;
  if (props.can.kind === 'guest') {
    return (
      <Card id="ask">
        <h2 class="h2">Ask a question</h2>
        <p class="p">Sign in to ask. We email you when someone answers.</p>
        <LinkButton href={props.signIn}>Sign in to ask</LinkButton>
      </Card>
    );
  }
  if (props.can.kind === 'business') {
    return (
      <Card id="ask">
        <h2 class="h2">You answer for {l.companyName}</h2>
        <p class="p">Open a question to answer it. Your answers show as “Answer from {l.companyName}”. You can’t ask about your own product.</p>
      </Card>
    );
  }
  const why = cannotPost(props.can, l, props.emailDomain);
  if (why || !props.csrf) {
    return (
      <Card id="ask">
        <h2 class="h2">Ask a question</h2>
        <p class="p">{why}</p>
      </Card>
    );
  }
  return (
    <Card id="ask">
      <h2 class="h2">Ask a question</h2>
      <form method="post" action={base(l)} class="stack" novalidate>
        <CsrfField token={props.csrf} />
        <ErrorSummary errors={props.errors} />
        <TextArea
          id="question"
          label="Your question"
          rows={2}
          maxlength={QA.questionMax}
          minChars={QA.questionMin}
          value={props.form.question}
          hint="For example: Can two people use one account?"
          error={errFor(props.errors, 'question')}
        />
        <TextArea
          id="details"
          label="Details"
          optional
          rows={4}
          maxlength={QA.detailsMax}
          value={props.form.details}
          hint="What you use now, your team size, or what you need it for."
          error={errFor(props.errors, 'details')}
        />
        {props.can.kind === 'member' && props.can.mayHide ? <HideName checked={props.form.anonymous} error={errFor(props.errors, 'anonymous')} /> : null}
        <p class="small">Shown under the name {props.name}. No phone numbers, emails or links.</p>
        <Button>Post question</Button>
      </form>
    </Card>
  );
}

export function QuestionsPage(props: {
  listing: ListingRow;
  items: QuestionLine[];
  total: number;
  page: number;
  pages: number;
  can: Standing;
  signIn: string;
  emailDomain: string;
  name: string;
  csrf: string | null;
  form: QuestionForm;
  errors: FieldError[];
}) {
  const l = props.listing;
  const asks = props.can.kind === 'guest' || props.can.kind === 'member';
  return (
    <div class="wrap wrap-narrow">
      {crumbs(l)}
      <div class="list-head">
        <div class="stack stack-sm">
          <h1 class="h1">Questions about {l.name}</h1>
          <p class="sub">Ask what you want to know before you buy. {l.vendorId ? `Other members and ${l.companyName}’s team can answer.` : 'Other members can answer.'}</p>
        </div>
        {asks ? (
          <LinkButton href="#ask" kind="secondary" icon="plus">
            Ask a question
          </LinkButton>
        ) : null}
      </div>
      <div class="two-col">
        <div class="main">
          {props.items.length ? (
            <Card label="Questions">
              <ul class="versions">
                {props.items.map(({ q, answers, business }) => (
                  <li>
                    <a href={`${base(l)}/${q.publicId}`} class="strong scam-body">
                      {q.body}
                    </a>
                    <Chip tone={answers ? 'ok' : 'neutral'}>{answers ? plural(answers, 'answer') : 'No answers yet'}</Chip>
                    <span class="small">
                      {q.authorName} · {formatDate(q.createdAt)}
                      {business ? ` · ${l.companyName} answered` : ''}
                      {q.acceptedAnswerId ? ' · Has an accepted answer' : ''}
                    </span>
                  </li>
                ))}
              </ul>
            </Card>
          ) : (
            <Card>
              <p class="p">No questions about {l.name} yet. Ask the first one.</p>
            </Card>
          )}
          <Pager page={props.page} pages={props.pages} href={(p) => (p > 1 ? `${base(l)}?page=${p}` : base(l))} />
        </div>
        <div class="side">
          <AskBox listing={l} can={props.can} signIn={props.signIn} emailDomain={props.emailDomain} name={props.name} csrf={props.csrf} form={props.form} errors={props.errors} />
        </div>
      </div>
    </div>
  );
}

export function AnswerCard(props: {
  answer: AnswerRow;
  n: number;
  /** "Answer from Patang Labs", or "Reviewed Patang CRM". */
  lines: string[];
  /** Listed products the answer names. */
  named?: { name: string; slug: string }[];
  accepted: boolean;
  /** Where the asker's mark goes. */
  accept: string;
  /** Where a report on this answer starts; null on the asker's own page to choose from. */
  report: string | null;
  /** The reader asked the question, so may mark this answer as the one that helped. */
  asker: boolean;
  csrf: string | null;
  reported: boolean;
  own: boolean;
}) {
  const a = props.answer;
  const business = a.vendorId !== null || a.company !== null;
  const who = `answer ${props.n}, by ${a.authorName}`;
  return (
    // The canvas tints the accepted answer green and the business's answer blue; the alert colours do that with no new CSS.
    <article class={`card review${props.accepted ? ' alert-ok' : a.vendorId && props.lines.length ? ' alert-info' : ''}`} id={`a-${a.publicId}`}>
      <div class="review-head">
        <div class="who">
          <span class="avatar" aria-hidden="true">
            {initials(a.authorName)}
          </span>
          <div class="stack stack-xs">
            <span class="who-name">{a.authorName}</span>
            <span class="small">{formatDate(a.createdAt)}</span>
          </div>
        </div>
        <div class="chips">
          {props.accepted ? (
            <Chip tone="ok" icon="check">
              Accepted answer
            </Chip>
          ) : null}
          {props.lines.map((line) => (
            <Chip tone={business && !line.startsWith('Reviewed') ? 'blue' : 'teal'} icon={business && !line.startsWith('Reviewed') ? 'info' : 'shield'}>
              {line}
            </Chip>
          ))}
        </div>
      </div>
      <p class="reply-body">{a.body}</p>
      {props.named?.length ? (
        <p class="small">
          Products named:{' '}
          {props.named.map((p, i) => (
            <>
              {i ? ', ' : ''}
              <a href={`/products/${p.slug}/reviews`} rel="ugc nofollow" aria-label={`${p.name}, named in ${who}`}>
                {p.name}
              </a>
            </>
          ))}
        </p>
      ) : null}
      {props.own ? null : (
        <div class="review-foot">
          {props.asker && !props.accepted && props.csrf ? (
            <form method="post" action={props.accept}>
              <CsrfField token={props.csrf} />
              <input type="hidden" name="answer" value={a.publicId} />
              <Button kind="secondary" size="sm" icon="check" label={`This answer helped: ${who}`}>
                This answer helped
              </Button>
            </form>
          ) : null}
          {props.reported ? (
            <span class="small">You reported this answer.</span>
          ) : props.report ? (
            <a href={props.report} rel="nofollow" class="small link-quiet" aria-label={`Report ${who}`}>
              <Icon name="flag" size={14} /> Report
            </a>
          ) : null}
        </div>
      )}
    </article>
  );
}

function AnswerBox(props: {
  listing: ListingRow;
  question: QuestionRow;
  can: Standing;
  viewerId: string | null;
  mine: AnswerRow | undefined;
  reviewed: boolean;
  /** The question has live answers. */
  answered: boolean;
  signIn: string;
  emailDomain: string;
  name: string;
  csrf: string | null;
  answer: string;
  anonymous: boolean;
  errors: FieldError[];
  path: string;
}) {
  const l = props.listing;
  if (props.can.kind === 'guest') {
    return (
      <Card id="answer">
        <h2 class="h2">Know {l.name}?</h2>
        <p class="p">Sign in to share what you know. Answers show under your name.</p>
        <LinkButton href={props.signIn}>Sign in to answer</LinkButton>
      </Card>
    );
  }
  const why = cannotPost(props.can, l, props.emailDomain);
  const note =
    why ??
    (props.question.authorId === props.viewerId
      ? props.answered
        ? 'You asked this. Mark the answer that helped and it shows first.'
        : 'You asked this. When answers come, mark the one that helped and it shows first.'
      : props.mine?.status === 'live'
        ? `You answered this on ${formatDate(props.mine.createdAt)}.`
        : props.mine
          ? 'A moderator removed your answer here, so you can’t answer this question again.'
          : null);
  if (note || !props.csrf) {
    return (
      <Card id="answer">
        <p class="p">{note}</p>
      </Card>
    );
  }
  const line = props.can.kind === 'business' ? `Answer from ${l.companyName}` : props.reviewed ? `Reviewed ${l.name}` : null;
  return (
    <Card id="answer">
      <h2 class="h2">Your answer</h2>
      <form method="post" action={`${props.path}/answers`} class="stack" novalidate>
        <CsrfField token={props.csrf} />
        <ErrorSummary errors={props.errors} />
        <TextArea
          id="answer"
          label="What you know about this"
          rows={5}
          maxlength={QA.answerMax}
          minChars={QA.answerMin}
          value={props.answer}
          hint="Say how you use it, so the asker can judge your answer."
          error={errFor(props.errors, 'answer')}
        />
        {props.can.kind === 'member' && props.can.mayHide ? <HideName checked={props.anonymous} error={errFor(props.errors, 'anonymous')} /> : null}
        <p class="small">
          Shown under the name {props.name}
          {line ? `, marked “${line}”` : ''}. No phone numbers, emails or links.
        </p>
        <Button>Post answer</Button>
      </form>
    </Card>
  );
}

export function QuestionPage(props: {
  listing: ListingRow;
  question: QuestionRow;
  answers: AnswerRow[];
  /** Writers with a live review of this product. */
  reviewed: Set<string>;
  can: Standing;
  viewerId: string | null;
  mine: AnswerRow | undefined;
  /** Posts on this page the reader reported. */
  reported: Set<string>;
  signIn: string;
  emailDomain: string;
  name: string;
  csrf: string | null;
  answer: string;
  anonymous: boolean;
  errors: FieldError[];
  done?: string;
}) {
  const l = props.listing;
  const q = props.question;
  const path = `${base(l)}/${q.publicId}`;
  const asker = props.viewerId !== null && props.viewerId === q.authorId;
  return (
    <div class="wrap wrap-slim">
      {crumbs(l, cut(q.body, 40))}
      {props.done ? (
        <Alert tone="ok" role="status">
          {props.done}
        </Alert>
      ) : null}
      <Card id="question">
        <h1 class="h1 scam-body">{q.body}</h1>
        {q.details ? <p class="reply-body">{q.details}</p> : null}
        <div class="row row-between">
          <p class="small">
            Asked by {q.authorName} on {formatDate(q.createdAt)} · {l.name} by {l.companyName}
          </p>
          {asker ? null : (
            <a href={`/community/${q.publicId}/follow`} rel="nofollow" class="small">
              Follow this question
            </a>
          )}
          {asker ? null : props.reported.has(q.id) ? (
            <span class="small">You reported this question.</span>
          ) : (
            <a href={`${path}/report`} rel="nofollow" class="small link-quiet">
              <Icon name="flag" size={14} /> Report this question
            </a>
          )}
        </div>
      </Card>
      <section class="stack" aria-labelledby="answers-h">
        <h2 class="h2" id="answers-h">
          {props.answers.length ? plural(props.answers.length, 'answer') : 'No answers yet'}
        </h2>
        {props.answers.map((a, i) => (
          <AnswerCard
            answer={a}
            n={i + 1}
            lines={[answerLine(a, { listing: l }, props.reviewed.has(a.authorId))].filter((x) => x !== null)}
            accepted={a.id === q.acceptedAnswerId}
            accept={`${path}/accept`}
            report={`${path}/answers/${a.publicId}/report`}
            asker={asker}
            csrf={props.csrf}
            reported={props.reported.has(a.id)}
            own={a.authorId === props.viewerId}
          />
        ))}
      </section>
      <AnswerBox
        listing={l}
        question={q}
        can={props.can}
        viewerId={props.viewerId}
        mine={props.mine}
        reviewed={props.viewerId !== null && props.reviewed.has(props.viewerId)}
        answered={props.answers.length > 0}
        signIn={props.signIn}
        emailDomain={props.emailDomain}
        name={props.name}
        csrf={props.csrf}
        answer={props.answer}
        anonymous={props.anonymous}
        errors={props.errors}
        path={path}
      />
      <p class="small">
        <a href={base(l)}>All questions about {l.name}</a> · <a href="/community">Questions about other software</a> · <a href="/trust/guidelines#questions">What isn’t allowed</a>
      </p>
    </div>
  );
}

export function ReportPostPage(props: { kind: PostKind; crumbs: Child; body: string; by: string; action: string; back: string; reason: string; errors: FieldError[]; csrf: string }) {
  const what = props.kind === 'question' ? 'question' : 'answer';
  return (
    <div class="wrap wrap-slim">
      {props.crumbs}
      <div class="stack stack-sm">
        <h1 class="h1">Report this {what}</h1>
        <p class="sub">A moderator reads every report. The writer isn’t told who sent it.</p>
      </div>
      <Card>
        <figure class="quote stack">
          <blockquote class="reply-body">{props.body}</blockquote>
          <figcaption class="small">{props.by}</figcaption>
        </figure>
      </Card>
      <form method="post" action={props.action} class="stack" novalidate>
        <CsrfField token={props.csrf} />
        <ErrorSummary errors={props.errors} />
        <RadioList id="reason" legend="What’s wrong with it?" options={REPORT_REASONS} value={props.reason} error={errFor(props.errors, 'reason')} />
        <div class="row">
          <Button icon="flag">Send report</Button>
          <a href={props.back}>Back to the question</a>
        </div>
      </form>
    </div>
  );
}
