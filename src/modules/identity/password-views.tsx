/** Screens P01 (password sign-in), P04 (reset) and the password part of P05 (account security). */
import { formatDate } from '../../platform/text';
import { Alert, Button, Card, Crumbs, CsrfField, ErrorSummary, type HumanAsk, HumanCheck, LinkButton, TextField } from '../../views/ui';
import type { FieldError } from '../../platform/forms';
import { type Audience, PASSWORD } from './domain';
import { AudienceTabs, AuthShell } from './views';

const RULES = `At least ${PASSWORD.min} characters. Spaces and any characters work, so a few words make a good one. Leave out your name, email and company.`;
const pwField = { type: 'password', maxlength: 256 } as const;
const q = (audience: Audience, next: string | null) => `?as=${audience}${next ? `&next=${encodeURIComponent(next)}` : ''}`;

export function PasswordSignInPage(props: {
  audience: Audience; next: string | null; email?: string; emailError?: string; error?: string; info?: string; human?: HumanAsk; csrf: string;
}) {
  const biz = props.audience === 'business';
  return (
    <AuthShell>
      <AudienceTabs current={props.audience} next={props.next} />
      <h2 class="h2-lg">Sign in with a password</h2>
      <p class="p">For accounts that added one. No password yet? Sign in with a code, then add one in your account.</p>
      {props.info ? (
        <Alert tone="warn" role="alert">
          {props.info}
        </Alert>
      ) : null}
      <form method="post" action="/signin/password" class="stack" novalidate>
        <CsrfField token={props.csrf} />
        <input type="hidden" name="as" value={props.audience} />
        {props.next ? <input type="hidden" name="next" value={props.next} /> : null}
        <TextField id="email" label={biz ? 'Work email' : 'Email'} type="email" value={props.email} error={props.emailError} autocomplete="username" inputmode="email" maxlength={254} autofocus={!props.email} />
        <TextField id="password" label="Password" {...pwField} error={props.error} autocomplete="current-password" autofocus={!!props.email && !props.human} />
        {props.human ? <HumanCheck {...props.human} why="There were wrong passwords for this email, so we check you’re a person first." /> : null}
        <Button size="lg" block>
          Sign in
        </Button>
      </form>
      <p class="small">
        <a href="/signin/forgot">Forgot password?</a> · <a href={`/signin${q(props.audience, props.next)}`}>Email me a code instead</a> ·{' '}
        <a href={`/signin/passkey${q(props.audience, props.next)}`}>Use a passkey</a>
      </p>
      <p class="small">After 5 wrong passwords, password sign-in pauses for 15 minutes. Codes still work.</p>
    </AuthShell>
  );
}

export function ForgotPage(props: { email?: string; error?: string; sentTo?: string; human?: HumanAsk; csrf: string }) {
  return (
    <AuthShell>
      <h2 class="h2-lg">{props.sentTo ? 'Check your email' : 'Reset your password'}</h2>
      {props.sentTo ? (
        <>
          <Alert tone="ok" role="status">
            If an account uses {props.sentTo}, we sent a link to it. The link works once, for 30 minutes.
          </Alert>
          <p class="p">We show this message for every email, so nobody can use this page to find out who has an account.</p>
          <LinkButton href="/signin/password" kind="secondary">
            Back to sign in
          </LinkButton>
        </>
      ) : (
        <>
          <p class="p">Enter the email you sign in with. If it has an account, we’ll send a link to choose a new password.</p>
          <form method="post" action="/signin/forgot" class="stack" novalidate>
            <CsrfField token={props.csrf} />
            <TextField id="email" label="Email" type="email" value={props.email} error={props.error} autocomplete="email" inputmode="email" maxlength={254} autofocus={!props.human} />
            {props.human ? <HumanCheck {...props.human} why="Lots of reset links are being asked for right now, so we check you’re a person first." /> : null}
            <Button size="lg" block>
              Send reset link
            </Button>
          </form>
          <p class="small">
            <a href="/signin/password">Back to sign in</a>
          </p>
        </>
      )}
    </AuthShell>
  );
}

export function ResetPage(props: { token: string; masked: string; error?: string; csrf: string }) {
  return (
    <AuthShell>
      <h2 class="h2-lg">Choose a new password</h2>
      <p class="p">For {props.masked}</p>
      <form method="post" action={`/signin/reset/${props.token}`} class="stack" novalidate>
        <CsrfField token={props.csrf} />
        <TextField id="password" label="New password" {...pwField} hint={RULES} error={props.error} autocomplete="new-password" autofocus />
        <p class="small">When you save, we sign out every device and email you.</p>
        <Button size="lg" block>
          Save new password
        </Button>
      </form>
    </AuthShell>
  );
}

export function ResetEnded() {
  return (
    <AuthShell>
      <h2 class="h2-lg">This link has stopped working</h2>
      <p class="p">Reset links work once, for 30 minutes, and a newer link ends older ones. Ask for a new one; it takes a minute.</p>
      <LinkButton href="/signin/forgot">Send a new link</LinkButton>
    </AuthShell>
  );
}

export function ResetDone(props: { signedOut: number }) {
  return (
    <AuthShell>
      <h2 class="h2-lg">Password changed</h2>
      <Alert tone="ok" role="status">
        {props.signedOut === 0
          ? 'Sign in with your new password. We emailed you to confirm.'
          : `We signed out ${props.signedOut === 1 ? '1 device' : `${props.signedOut} devices`} and emailed you. Sign in with your new password.`}
      </Alert>
      <LinkButton href="/signin/password">Sign in</LinkButton>
    </AuthShell>
  );
}

/** Your account › Password: add one (after an email code), or change or remove it (with the current one). */
export function PasswordPage(props: { setAt: Date | null; leaked: boolean; errors: FieldError[]; removeError?: string; csrf: string }) {
  const err = (f: string) => props.errors.find((e) => e.field === f)?.message;
  return (
    <div class="wrap wrap-narrow">
      <Crumbs items={[{ name: 'Your account', href: '/account' }, { name: 'Password' }]} />
      <div class="stack-sm stack">
        <h1 class="h1">Password</h1>
        <p class="sub">{props.setAt ? `Set on ${formatDate(props.setAt)}. You can sign in with it or with an email code.` : 'You sign in with a code we email you. A password is optional.'}</p>
      </div>
      <ErrorSummary errors={props.errors} />
      {props.leaked ? (
        <Alert tone="warn" title="Change your password today">
          It’s on a list of passwords leaked from another website, so anyone with that list could try it here. Choose one you don’t use anywhere else.
        </Alert>
      ) : null}
      {props.setAt ? (
        <>
          <Card label="Change password">
            <h2 class="h2">Change password</h2>
            <p class="p">Changing it signs out your other devices.</p>
            <form method="post" action="/account/password/change" class="stack" novalidate>
              <CsrfField token={props.csrf} />
              <TextField id="current" label="Current password" {...pwField} error={err('current')} autocomplete="current-password" />
              <TextField id="password" label="New password" {...pwField} hint={RULES} error={err('password')} autocomplete="new-password" />
              <div class="row">
                <Button>Save new password</Button>
              </div>
            </form>
            <p class="small">
              Forgot it? <a href="/signin/forgot">Reset it by email</a>.
            </p>
          </Card>
          <Card label="Remove password">
            <h2 class="h2">Remove password</h2>
            <p class="p">You’ll sign in with an email code only.</p>
            <form method="post" action="/account/password/remove" class="stack" novalidate>
              <CsrfField token={props.csrf} />
              <TextField id="remove_current" name="current" label="Current password" {...pwField} error={props.removeError} autocomplete="current-password" />
              <div class="row">
                <Button kind="secondary">Remove password</Button>
              </div>
            </form>
          </Card>
        </>
      ) : (
        <Card label="Add a password">
          <h2 class="h2">Add a password</h2>
          <p class="p">We’ll email you a code to confirm it’s you before the password works.</p>
          <form method="post" action="/account/password/add" class="stack" novalidate>
            <CsrfField token={props.csrf} />
            <TextField id="password" label="New password" {...pwField} hint={RULES} error={err('password')} autocomplete="new-password" />
            <div class="row">
              <Button>Add password</Button>
            </div>
          </form>
        </Card>
      )}
      <p class="small">We store only a scrambled version (Argon2id), check new passwords against known data leaks without sending them anywhere, and never ask for your password by email or phone.</p>
    </div>
  );
}
