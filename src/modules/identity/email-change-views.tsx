/** Your account › Email (A09 to A12): ask for a new email, and the cancel page the old address opens. */
import { formatMoment } from '../../platform/text';
import { StatusPage } from '../../views/errors';
import { Alert, Button, Card, Crumbs, CsrfField, LinkButton, TextField } from '../../views/ui';
import { EMAIL_CHANGE } from './email-change';

const WAIT = `${EMAIL_CHANGE.waitHours} hours`;

export function EmailChangePage(props: { current: string; pending: { newMasked: string; dueAt: Date } | null; twoStep: boolean; email?: string; error?: string; csrf: string }) {
  return (
    <div class="wrap wrap-narrow">
      <Crumbs items={[{ name: 'Your account', href: '/account' }, { name: 'Email' }]} />
      <div class="stack-sm stack">
        <h1 class="h1">Change your email</h1>
        <p class="sub">Now {props.current}. Your reviews, badges, shortlist and business roles move with your account.</p>
      </div>
      {props.pending ? (
        <Card>
          {props.error ? (
            <Alert tone="bad" role="alert">
              {props.error}
            </Alert>
          ) : null}
          <Alert tone="info" role="status">
            Moving to {props.pending.newMasked} on {formatMoment(props.pending.dueAt)}.
          </Alert>
          <p class="p">To ask for a different address, cancel this move first.</p>
          <form method="post" action="/account/email/cancel">
            <CsrfField token={props.csrf} />
            <Button kind="secondary">Cancel the move</Button>
          </form>
        </Card>
      ) : (
        <Card>
          <form method="post" action="/account/email" class="stack" novalidate>
            <CsrfField token={props.csrf} />
            <TextField id="email" label="New email" type="email" value={props.email} error={props.error} autocomplete="email" inputmode="email" maxlength={254} autofocus />
            <div class="row">
              <Button>Send code</Button>
            </div>
          </form>
        </Card>
      )}
      <Card>
        <h2 class="h2">How the move works</h2>
        <ol class="steps-list">
          {props.twoStep ? <li>You give your second step, because two-step sign-in is on.</li> : null}
          <li>We send a code to the new address, to prove it’s yours.</li>
          <li>
            The move waits {WAIT}, or {EMAIL_CHANGE.newDeviceWaitHours} if this browser signed in to your account for the first time. We email your current
            address a link to cancel it.
          </li>
          <li>Then codes and emails go to the new address, and every device is signed out. Sign back in with the new address.</li>
        </ol>
        <p class="small">The wait stops someone who got into a signed-in browser from taking your account. NaiView staff can’t skip it.</p>
      </Card>
    </div>
  );
}

export function EmailCancelPage(props: { token: string; newMasked: string; dueAt: Date; csrf: string }) {
  return (
    <StatusPage icon="lock" tone="warn" title="Cancel the email change?">
      <p class="sub">
        Someone signed in to your NaiView account asked to move it to {props.newMasked}. It moves on {formatMoment(props.dueAt)} unless you cancel. Cancelling
        also signs out every device, and you sign back in with a code sent to this address.
      </p>
      <form method="post" action={`/account/email/cancel/${props.token}`}>
        <CsrfField token={props.csrf} />
        <Button kind="danger">Cancel and sign out every device</Button>
      </form>
    </StatusPage>
  );
}

export function EmailCancelDone(props: { signedOut: number }) {
  return (
    <StatusPage icon="check" tone="teal" title="Change cancelled" actions={<LinkButton href="/signin">Sign in</LinkButton>}>
      <p class="sub">
        Your account stays on this address{props.signedOut ? ', and every device is signed out' : ''}. We emailed both addresses to say so.
      </p>
    </StatusPage>
  );
}

export function EmailCancelEnded() {
  return (
    <StatusPage icon="info" title="This link no longer works" actions={<LinkButton href="/signin">Sign in</LinkButton>}>
      <p class="sub">The change it was for already finished or was cancelled. Sign in to see which email your account uses.</p>
    </StatusPage>
  );
}
