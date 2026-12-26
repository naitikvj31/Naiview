/** Account recovery (J09): what you lost, check it's you, the safety wait. */
import type { Child } from 'hono/jsx';
import { formatMoment } from '../../platform/text';
import { Alert, Button, Card, CsrfField, FileField, Icon, LinkButton, SelectField } from '../../views/ui';
import { LOST, type Lost, RECOVERY } from './recovery-domain';
import type { Recovery } from './recovery';

const STEPS = ['What you lost', 'Check it’s you', 'Safety wait'];

function Steps(props: { at: number }) {
  return (
    <ol class="stepper" aria-label="Steps">
      {STEPS.map((l, i) => (
        <li class={i <= props.at ? 'on' : undefined} aria-current={i === props.at ? 'step' : undefined}>
          <span class="dot">{i < props.at ? <Icon name="check" size={14} /> : i + 1}</span>
          {l}
        </li>
      ))}
    </ol>
  );
}

function Shell(props: { children: Child }) {
  return (
    <div class="wrap stack stack-lg">
      <div class="stack stack-xs">
        <h1 class="h1">Recover your account</h1>
        <p class="sub">For when you can’t use your passkey, authenticator app or email.</p>
      </div>
      <div class="two-col">
        <div class="main">
          <Card class="stack stack-md">{props.children}</Card>
        </div>
        <div class="side">
          <Card class="stack stack-sm" tag="aside" label="Safety">
            <h2 class="h3">Nobody can skip the wait</h2>
            <p class="small">
              NaiView support can’t shorten the {RECOVERY.waitHours}-hour wait or read codes to you. If someone calls saying they’re NaiView, hang up and{' '}
              <a href="/trust/is-this-naiview">check here</a>.
            </p>
          </Card>
        </div>
      </div>
    </div>
  );
}

export function ChoosePage(props: { error?: string; value?: string; csrf: string }) {
  return (
    <Shell>
      <Steps at={0} />
      <form method="post" action="/signin/recover" class="stack stack-md" novalidate>
        <CsrfField token={props.csrf} />
        <fieldset class="fs" id="f-lost" aria-describedby={props.error ? 'e-lost' : undefined}>
          <legend class="h2">What can’t you reach?</legend>
          <div class={`radio-list ${props.error ? 'radio-list-invalid' : ''}`}>
            {LOST.map(([v, title, hint]) => (
              <label class="check">
                <input type="radio" name="lost" value={v} checked={props.value === v} />
                <span>
                  <strong>{title}</strong>
                  <br />
                  <span class="small">{hint}</span>
                </span>
              </label>
            ))}
          </div>
          {props.error ? (
            <span class="err" id="e-lost">
              <Icon name="alert" size={14} />
              {props.error}
            </span>
          ) : null}
        </fieldset>
        <Button>Continue</Button>
      </form>
    </Shell>
  );
}

/** Without our email codes there's nothing left to prove the account with, so we say so plainly. */
export function EmailLostPage() {
  return (
    <Shell>
      <Steps at={0} />
      <h2 class="h2">If you can’t reach your email</h2>
      <ol class="steps-list">
        <li>Sign in with your password or a passkey, if you added one. Then change your email from your account.</li>
        <li>No password or passkey? Get into your email again with your email provider’s own recovery. We can’t move an account to a new address without it.</li>
      </ol>
      <div class="row">
        <LinkButton href="/signin">Sign in</LinkButton>
        <LinkButton href="/signin/recover" kind="secondary">
          Back
        </LinkButton>
      </div>
    </Shell>
  );
}

/** Recovery starts from the second step, which proves the email first. */
export function SignInFirstPage(props: { lost: Exclude<Lost, 'email'> }) {
  return (
    <Shell>
      <Steps at={0} />
      <h2 class="h2">First, sign in with an email code</h2>
      <p class="p">
        {props.lost === 'taken'
          ? 'Sign in with a code sent to your email. If we ask for a second step you didn’t set up, choose Recover your account there, and we sign everyone else out at once.'
          : 'Sign in with a code sent to your email. When we ask for your second step, choose Recover your account.'}
      </p>
      <div class="row">
        <LinkButton href="/signin">Sign in</LinkButton>
        <LinkButton href="/signin/recover" kind="secondary">
          Back
        </LinkButton>
      </div>
    </Shell>
  );
}

export function QuestionPage(props: { row: Recovery; error?: { field: 'answer' | 'files'; message: string }; value?: string; csrf: string }) {
  const r = props.row;
  return (
    <Shell>
      <Steps at={1} />
      {r.lost === 'taken' ? (
        <Alert tone="ok" role="status">
          We signed out every device and removed the password and passkeys. Whoever else was in is out.
        </Alert>
      ) : null}
      <h2 class="h2">Check it’s you</h2>
      <p class="p">You already proved your email. Now answer one question about your own activity.</p>
      <form method="post" action="/signin/recover/answer" class="stack stack-md" enctype={r.owner ? 'multipart/form-data' : undefined} novalidate>
        <CsrfField token={props.csrf} />
        <SelectField
          id="answer"
          label="Which product did you review most recently?"
          options={r.choices.map((c) => [c.id, c.label])}
          value={props.value}
          error={props.error?.field === 'answer' ? props.error.message : undefined}
        />
        {r.owner ? (
          <FileField
            id="files"
            label="Proof you run the business"
            accept=".pdf,.png,.jpg,.jpeg,application/pdf,image/png,image/jpeg"
            hint={`You own a business on NaiView, so a person checks this too: a GST certificate or a letter signed by a director. PDF, PNG or JPG, under 10 MB. It takes up to ${RECOVERY.personDays} working days.`}
            error={props.error?.field === 'files' ? props.error.message : undefined}
          />
        ) : null}
        <Button>Continue</Button>
      </form>
      <CancelForm csrf={props.csrf} />
    </Shell>
  );
}

function CancelForm(props: { csrf: string; label?: string }) {
  return (
    <form method="post" action="/signin/recover/cancel">
      <CsrfField token={props.csrf} />
      <Button kind="secondary">{props.label ?? 'Cancel recovery'}</Button>
    </form>
  );
}

export function WaitPage(props: { row: Recovery; csrf: string }) {
  const due = props.row.dueAt!;
  return (
    <Shell>
      <Steps at={2} />
      <h2 class="h2">For your safety, recovery takes {RECOVERY.waitHours} hours</h2>
      <ol class="steps-list">
        <li>
          <strong>Now: request received.</strong> We emailed your address and told every device signed in to your account. Either can stop it.
        </li>
        <li>
          <strong>Waiting until {formatMoment(due)}.</strong> Nothing changes until then.
        </li>
        <li>
          <strong>Then:</strong> we remove two-step sign-in and every passkey, and sign out every device. You sign in with an email code and turn two-step sign-in on again.
        </li>
      </ol>
      <p class="small">Ref {props.row.ref}. You can close this page: we email you when it’s done.</p>
      <CancelForm csrf={props.csrf} />
    </Shell>
  );
}

export function PersonPage(props: { row: Recovery; csrf: string }) {
  return (
    <Shell>
      <Steps at={1} />
      <h2 class="h2">A person checks your request</h2>
      <p class="p">
        {props.row.owner ? 'Because you own a business on NaiView, a person checks your proof.' : 'The answer didn’t match twice, so a person checks your request instead.'} It takes up
        to {RECOVERY.personDays} working days, and we reply by email{props.row.caseRef ? ` on case ${props.row.caseRef}` : ''}. If it’s approved, the {RECOVERY.waitHours}-hour wait
        starts then.
      </p>
      <p class="small">Ref {props.row.ref}.</p>
      <CancelForm csrf={props.csrf} />
    </Shell>
  );
}

export function EndPage(props: { state: Recovery['state'] }) {
  const done = props.state === 'done';
  return (
    <Shell>
      {done ? (
        <>
          <h2 class="h2">Your account is back</h2>
          <p class="p">Sign in with a code sent to your email, then turn on two-step sign-in again so this doesn’t happen twice.</p>
        </>
      ) : (
        <>
          <h2 class="h2">{props.state === 'declined' ? 'Recovery was turned down' : 'Recovery stopped'}</h2>
          <p class="p">
            {props.state === 'declined' ? 'A person checked your request and couldn’t confirm it. We emailed you why.' : 'Nothing changed on the account.'} You can start again from
            the second step when you sign in.
          </p>
        </>
      )}
      <LinkButton href="/signin">Sign in</LinkButton>
    </Shell>
  );
}

export function GonePage(props: { message: string }) {
  return (
    <Shell>
      <Alert tone="warn">{props.message}</Alert>
      <LinkButton href="/signin">Sign in</LinkButton>
    </Shell>
  );
}

/** The “Stop recovery” link in A13 and in the account's notifications. Stopping takes a press, so mail scanners can't. */
export function StopPage(props: { row: Recovery; token: string; csrf: string; stopped?: boolean }) {
  const r = props.row;
  const open = r.state === 'asking' || r.state === 'person' || r.state === 'waiting';
  return (
    <div class="wrap wrap-narrow stack stack-lg">
      <h1 class="h1">{props.stopped ? 'Recovery stopped' : open ? 'Stop this recovery?' : 'This recovery has ended'}</h1>
      <Card class="stack stack-md">
        {props.stopped ? (
          <>
            <p class="p">Nothing changes on the account. If you didn’t ask for it, change your email password now: whoever asked could read your sign-in codes.</p>
            <LinkButton href="/signin">Sign in</LinkButton>
          </>
        ) : open ? (
          <>
            <p class="p">
              Someone asked on {formatMoment(r.createdAt)} from {r.device}.{r.dueAt ? ` It would end on ${formatMoment(r.dueAt)}.` : ''} Stop it if it wasn’t you.
            </p>
            <form method="post" action={`/signin/recover/stop/${props.token}`}>
              <CsrfField token={props.csrf} />
              <Button kind="danger">Stop recovery</Button>
            </form>
          </>
        ) : (
          <p class="p">{r.state === 'done' ? 'The wait ended and the account was recovered. If that wasn’t you, write to security@naiview.com.' : 'It was stopped or turned down. Nothing more to do.'}</p>
        )}
      </Card>
    </div>
  );
}
