/** The legal desk's side of L02 to L04: asking reviewers about a business's claim, their answers, and copyright cases. */
import type { FieldError } from '../../platform/forms';
import { formatMoment, num } from '../../platform/text';
import { Button, Card, CsrfField, errFor, KeyValue, RadioList, TextArea, TextField } from '../../views/ui';
import { describeFile, reviewRef } from '../reviews';
import { type AnswerLine, canPutBack, canRecordCourt, COPY_PARTS, type CopyPart, LEGAL, type LegalRequest, type LogForm, type NoticeView, partName } from '../safety';

type Who = (id: string | null) => string;
const chars = (min: number, max: number) => `${min} to ${num(max)} characters.`;

/** How the desk names a part: the title, or the “Does well” part. */
export const partOf = (p: CopyPart) => (p === 'title' ? 'the title' : `the “${partName(p)}” part`);

/** The extra fields a copyright notice needs on the log page. */
export function CopyrightFields(props: { form: LogForm; errors: FieldError[] }) {
  const f = props.form;
  const e = props.errors;
  return (
    <section class="stack" aria-labelledby="copy-h">
      <h2 class="h3" id="copy-h">
        For a copyright notice
      </h2>
      <p class="small">Name the one review it is about, then fill these in. Leave them blank for other requests.</p>
      <RadioList id="part" legend="Which part copies their material" options={COPY_PARTS} value={f.part} error={errFor(e, 'part')} />
      <TextField id="claimant" label="Claimant’s name" hint="The person or company that says they own the material." value={f.claimant} error={errFor(e, 'claimant')} maxlength={LEGAL.nameMax} />
      <TextField
        id="claimantEmail"
        type="email"
        label="Claimant’s email"
        hint="They hear here if the reviewer sends a counter-notice. Stored encrypted, deleted a year after the case ends."
        value={f.claimantEmail}
        error={errFor(e, 'claimantEmail')}
        maxlength={320}
      />
      <TextArea
        id="words"
        label="What they say, in their words"
        hint={`Paste it from the notice. ${chars(LEGAL.wordsMin, LEGAL.wordsMax)}`}
        value={f.words}
        error={errFor(e, 'words')}
        rows={4}
        maxlength={LEGAL.wordsMax + 200}
      />
    </section>
  );
}

/** A business says a review is false: before deciding, the writers of the reviews it names can answer (L02). */
export function AskCard(props: { x: LegalRequest; claim: string; errors: FieldError[]; csrf: string }) {
  return (
    <Card label="Ask the reviewer">
      <h2 class="h2">Ask the reviewer</h2>
      <p class="p">Before you decide, the writer of each review it names can tell their side. They get {LEGAL.answerDays} days, and the business never sees what they send.</p>
      <form method="post" action={`/legal-requests/${props.x.number}/ask`} class="stack">
        <CsrfField token={props.csrf} />
        <TextArea
          id="claim"
          label="The business’s claim, summed up for the reviewer"
          hint={`The reviewer reads exactly this. ${chars(LEGAL.claimMin, LEGAL.claimMax)}`}
          value={props.claim}
          error={errFor(props.errors, 'claim')}
          rows={4}
          maxlength={LEGAL.claimMax + 200}
          minChars={LEGAL.claimMin}
        />
        <div>
          <Button kind="secondary">Ask the reviewer</Button>
        </div>
      </form>
    </Card>
  );
}

export function AnswersCard(props: { x: LegalRequest; answers: AnswerLine[]; now: Date; who: Who }) {
  const { x, now } = props;
  return (
    <Card label="Reviewers’ answers">
      <h2 class="h2">Reviewers’ answers</h2>
      <p class="small">
        Asked by {props.who(x.claimAskedBy)}
        {x.claimAskedAt ? `, ${formatMoment(x.claimAskedAt)}` : ''}. Only the legal desk reads these: never pass them to the business.
      </p>
      <figure class="card quote">
        <blockquote class="pre">{x.claim}</blockquote>
        <figcaption class="small">What the reviewers read</figcaption>
      </figure>
      <ul class="stack">
        {props.answers.map((a) => (
          <li class="stack stack-sm">
            <h3 class="h3">{reviewRef(a.reviewId)}</h3>
            {a.answeredAt ? (
              <>
                <p class="small">Answered {formatMoment(a.answeredAt)}</p>
                <p class="quote pre">“{a.body}”</p>
                {a.file ? (
                  <p class="p">
                    <a href={`/legal-requests/${x.number}/answers/${a.reviewId}/file`}>Download the file for {reviewRef(a.reviewId)}</a> ({describeFile({ contentType: a.file.type, size: a.file.size })})
                  </p>
                ) : null}
              </>
            ) : (
              <p class="p">{a.dueAt.getTime() > now.getTime() ? `No answer yet. Due ${formatMoment(a.dueAt)}.` : `No answer. It was due ${formatMoment(a.dueAt)}.`}</p>
            )}
          </li>
        ))}
      </ul>
      {x.endedAt ? <p class="small">Files were deleted when the request was answered.</p> : <p class="small">Each file you open is written to the audit log. Files are deleted when the request is answered.</p>}
    </Card>
  );
}

/** A copyright notice: what it names, and after the part comes down, the counter-notice and how the case ends (L03, L04). */
export function CopyrightCard(props: { x: LegalRequest; n: NoticeView; now: Date; court: string; errors: FieldError[]; csrf: string; who: Who }) {
  const { x, n, now } = props;
  return (
    <Card label="Copyright notice">
      <h2 class="h2">Copyright notice</h2>
      <KeyValue
        rows={[
          ['Part it names', partName(n.part)],
          ['Claimant', n.claimant],
          ['Claimant’s email', n.email ?? 'Deleted a year after the case ended'],
          ['In their words', <span class="pre">{n.words}</span>],
          ...(n.removedAt ? [['Taken down', formatMoment(n.removedAt)] as [string, string]] : []),
        ]}
      />
      {n.original ? (
        <figure class="card quote">
          <blockquote class="pre">{n.original}</blockquote>
          <figcaption class="small">What the part said. Kept encrypted, for the record and to put back.</figcaption>
        </figure>
      ) : null}
      {!n.counterAt ? (
        n.removedAt ? (
          <p class="p">No counter-notice yet. The reviewer can send one from the link in their email.</p>
        ) : null
      ) : (
        <>
          <h3 class="h3">Counter-notice</h3>
          <p class="small">
            Received {formatMoment(n.counterAt)}. The claimant was told, and has until {n.replyBy ? formatMoment(n.replyBy) : ''} to show us a court case.
          </p>
          <p class="quote pre">“{n.counter}”</p>
          {n.courtAt ? (
            <KeyValue
              rows={[
                ['Court case', n.court],
                ['Recorded by', `${props.who(n.courtBy)}, ${formatMoment(n.courtAt)}`],
                ['Part', 'Stays down'],
              ]}
            />
          ) : n.restoredAt ? (
            <KeyValue
              rows={[
                ['Put back by', `${props.who(n.restoredBy)}, ${formatMoment(n.restoredAt)}`],
                ['Part', n.restored ? 'Back up' : n.held ? 'Stays down: another copyright notice names it too' : 'The review was gone, so nothing went back'],
              ]}
            />
          ) : canRecordCourt(n) ? (
            <>
              <form method="post" action={`/legal-requests/${x.number}/court`} class="stack">
                <CsrfField token={props.csrf} />
                <TextArea
                  id="court"
                  label="Court and case number"
                  hint={`If the claimant shows a court case, the part stays down. Like Delhi High Court, CS(COMM) 41/2027. ${chars(LEGAL.courtMin, LEGAL.courtMax)}`}
                  value={props.court}
                  error={errFor(props.errors, 'court')}
                  rows={2}
                  maxlength={LEGAL.courtMax + 100}
                />
                <div>
                  <Button kind="secondary">Record a court case</Button>
                </div>
              </form>
              {canPutBack(n, now) ? (
                <form method="post" action={`/legal-requests/${x.number}/put-back`} class="stack">
                  <CsrfField token={props.csrf} />
                  <p class="p">
                    {n.shared
                      ? 'No court case came by their date. Another copyright notice names the same part, so closing this case leaves it down. The reviewer is told on NaiView.'
                      : `No court case came by their date. Putting it back shows ${partOf(n.part)} of the review again, and tells the reviewer on NaiView.`}
                  </p>
                  <div>
                    <Button>{n.shared ? 'Close this case' : 'Put it back'}</Button>
                  </div>
                </form>
              ) : (
                <p class="small">If no court case comes by {n.replyBy ? formatMoment(n.replyBy) : 'their date'}, you can put the part back.</p>
              )}
            </>
          ) : null}
        </>
      )}
    </Card>
  );
}
