/** The reviewer's two legal pages: answering a business's claim (L02), and a counter-notice to a copyright notice (L03). */
import type { FieldError } from '../../platform/forms';
import { formatDate, num } from '../../platform/text';
import { StatusPage } from '../../views/errors';
import { Alert, Button, Checkbox, CsrfField, ErrorSummary, errFor, FileField, LinkButton, TextArea } from '../../views/ui';
import { lastDay, LEGAL, yourPart } from './legal-domain';
import type { ClaimView, NoticeForWriter } from './legal-notices';

const back = <LinkButton href="/account/reviews">Back to my reviews</LinkButton>;
const chars = (min: number, max: number) => `${min} to ${num(max)} characters.`;

export function ClaimPage(props: { product: string; publicId: string; claim: ClaimView; answer: string; errors: FieldError[]; csrf: string }) {
  const { claim, errors } = props;
  return (
    <div class="wrap wrap-slim">
      <div class="stack stack-sm">
        <p class="small">
          Your {props.product} review · Case {claim.ref}
        </p>
        <h1 class="h1">A company says your review is false</h1>
        <p class="sub">
          Tell us your side by <strong>{lastDay(claim.dueAt)}</strong>. Only our legal team reads it. The company never sees it.
        </p>
      </div>
      <figure class="card quote">
        <blockquote class="pre">{claim.claim}</blockquote>
        <figcaption class="small">Their claim, summed up by our legal team</figcaption>
      </figure>
      <Alert tone="info">
        <p>Your review stays up. Without a court order, we don’t take a review down because a company says it’s false.</p>
      </Alert>
      <ErrorSummary errors={errors} />
      <form method="post" action={`/account/reviews/${props.publicId}/claim?case=${claim.ref}`} class="stack stack-lg" enctype="multipart/form-data" novalidate>
        <CsrfField token={props.csrf} />
        <TextArea
          id="answer"
          label="Your side"
          hint={`What happened, and what backs up your review. ${chars(LEGAL.answerMin, LEGAL.answerMax)}`}
          value={props.answer}
          error={errFor(errors, 'answer')}
          rows={6}
          maxlength={LEGAL.answerMax + 200}
          minChars={LEGAL.answerMin}
        />
        <FileField
          id="evidence"
          label="A file that backs it up"
          optional
          accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png"
          hint="One PDF, JPG or PNG up to 5 MB, like an invoice, an email or a screenshot. Only our legal team opens it, and we delete it once they decide."
          error={errFor(errors, 'evidence')}
        />
        <div class="form-actions">
          <Button>Send my answer</Button>
        </div>
        <p class="small">You can answer once.</p>
      </form>
    </div>
  );
}

export function ClaimDonePage(props: { claim: ClaimView }) {
  if (props.claim.answeredAt) {
    return (
      <StatusPage icon="check" title="We’ve got your answer" actions={back}>
        <p class="sub">Our legal team reads it before they decide. Your review stays up.</p>
      </StatusPage>
    );
  }
  return (
    <StatusPage icon="info" title="This claim is closed" actions={back}>
      <p class="sub">{props.claim.open ? `The time to answer ended on ${lastDay(props.claim.dueAt)}.` : 'Our legal team has decided, so it takes no more answers.'}</p>
    </StatusPage>
  );
}

export function CounterPage(props: { product: string; live: boolean; publicId: string; notice: NoticeForWriter; counter: string; confirm: boolean; errors: FieldError[]; csrf: string }) {
  const { notice: n, errors } = props;
  return (
    <div class="wrap wrap-slim">
      <div class="stack stack-sm">
        <p class="small">
          Your {props.product} review · Case {n.ref}
        </p>
        <h1 class="h1">Send a counter-notice</h1>
        <p class="sub">
          {n.claimant} says {yourPart(n.part)} copies their material, so we took that part down on {formatDate(n.removedAt)}.{props.live ? ' The rest of your review stays up.' : ''}
        </p>
      </div>
      {n.original ? (
        <figure class="card quote">
          <blockquote class="pre">{n.original}</blockquote>
          <figcaption class="small">What it said. Only you and our legal team can see it now.</figcaption>
        </figure>
      ) : null}
      <ErrorSummary errors={errors} />
      <form method="post" action={`/account/reviews/${props.publicId}/counter-notice?case=${n.ref}`} class="stack stack-lg" novalidate>
        <CsrfField token={props.csrf} />
        <TextArea
          id="counter"
          label="Why it’s yours, or why you may use it"
          hint={`Like: I wrote it myself, from using the product. ${chars(LEGAL.answerMin, LEGAL.answerMax)}`}
          value={props.counter}
          error={errFor(errors, 'counter')}
          rows={6}
          maxlength={LEGAL.answerMax + 200}
          minChars={LEGAL.answerMin}
        />
        <Checkbox id="confirm" label="I confirm the material is mine, or I have the right to use it, and that what I wrote is true." checked={props.confirm} error={errFor(errors, 'confirm')} />
        <div class="form-actions">
          <Button>Send counter-notice</Button>
        </div>
        <p class="small">
          We tell {n.claimant} you sent one, but not what you wrote or your email. They then have {LEGAL.claimantDays} days to show us a court case. If they don’t, we can put the part back.
        </p>
      </form>
    </div>
  );
}

export function CounterDonePage(props: { notice: NoticeForWriter }) {
  const n = props.notice;
  if (n.restoredAt) {
    return n.restored ? (
      <StatusPage icon="check" title="The part is back up" actions={back}>
        <p class="sub">We put it back on {formatDate(n.restoredAt)}. The case is closed.</p>
      </StatusPage>
    ) : n.held ? (
      <StatusPage icon="info" title="This case is closed" actions={back}>
        <p class="sub">{n.claimant} showed us no court case. The part stays down because another copyright notice names it too.</p>
      </StatusPage>
    ) : (
      <StatusPage icon="info" title="This case is closed" actions={back}>
        <p class="sub">Your review had changed since, so there was nothing to put back.</p>
      </StatusPage>
    );
  }
  if (n.courtAt) {
    return (
      <StatusPage icon="info" title="A court has this case now" actions={back}>
        <p class="sub">{n.claimant} showed us a court case, so the part stays down.</p>
      </StatusPage>
    );
  }
  if (n.counterAt && n.replyBy) {
    return (
      <StatusPage icon="check" title="We’ve sent your counter-notice" actions={back}>
        <p class="sub">
          We told {n.claimant} on {formatDate(n.counterAt)}. If they don’t show us a court case by {lastDay(n.replyBy)}, we can put the part back, and we’ll let you know on NaiView.
        </p>
      </StatusPage>
    );
  }
  return (
    <StatusPage icon="info" title="This case is closed" actions={back}>
      <p class="sub">It ended over a year ago, so it takes no more counter-notices.</p>
    </StatusPage>
  );
}
