/** Two-step sign-in screens (J08): choose, set up the app, save the backup codes, and give the second step. */
import { raw } from 'hono/html';
import type { Child } from 'hono/jsx';
import { plural } from '../../platform/text';
import { Alert, Button, Card, Checkbox, CsrfField, LinkButton, PasskeyButton, RadioList, TextField } from '../../views/ui';
import { AuthShell } from './views';
import type { TwoStepView } from './two-step';
import { showBackupCode, TWO_STEP, type TwoStepMethod } from './two-step-domain';

const WHEN_ASKED = [
  'Signing in on a device or browser you haven’t used, with an email code or your password',
  'Turning two-step sign-in off, making new backup codes, or removing a passkey',
];

function Page(props: { title: string; sub?: Child; children: Child }) {
  return (
    <div class="wrap wrap-narrow stack stack-lg">
      <p class="small">
        <a href="/account">Your account</a>
      </p>
      <div class="stack stack-xs">
        <h1 class="h1">{props.title}</h1>
        {props.sub ? <p class="sub">{props.sub}</p> : null}
      </div>
      {props.children}
    </div>
  );
}

/** Status when it's on, or the choice of second step when it's off. */
export function TwoStepPage(props: { view: TwoStepView; flash?: string; needed?: 'business' | 'company'; error?: string; csrf: string }) {
  const v = props.view;
  if (v.on) {
    const low = v.codesLeft <= TWO_STEP.lowCodes;
    return (
      <Page title="Two-step sign-in" sub="It’s on. A new device needs your second step after the email code or password.">
        {props.flash ? (
          <Alert tone="ok" role="status">
            {props.flash}
          </Alert>
        ) : null}
        <Card class="stack stack-md">
          <h2 class="h2">Your second step</h2>
          <p class="p">{v.method === 'app' ? 'A 6-digit code from your authenticator app.' : `Your passkey. You have ${plural(v.passkeys, 'passkey')}.`}</p>
          <p class="p">
            {plural(v.codesLeft, 'backup code')} left.{low ? ' Make new ones now, so you don’t run out.' : ''}
          </p>
          <div class="row">
            <LinkButton href="/account/two-step/check?do=codes" kind={low ? undefined : 'secondary'}>
              Make new backup codes
            </LinkButton>
            <LinkButton href="/account/two-step/check?do=off" kind="secondary">
              Turn off two-step sign-in
            </LinkButton>
          </div>
          <p class="small">Both ask for your second step first. New backup codes replace the old ones once you save them.</p>
        </Card>
        <WhenAsked />
      </Page>
    );
  }
  return (
    <Page title="Turn on two-step sign-in" sub="After the email code or password, a new device also needs something only you have.">
      {props.flash ? (
        <Alert tone="ok" role="status">
          {props.flash}
        </Alert>
      ) : null}
      {props.needed ? (
        <Alert tone="warn" title="Your business needs it">
          {props.needed === 'company'
            ? 'Your business team asks everyone for two-step sign-in. Turn it on here to open the business pages again.'
            : 'Team changes, security settings and removal requests need two-step sign-in. Turn it on here, then try again.'}
        </Alert>
      ) : null}
      {v.setup ? (
        <Alert tone="info" title="You started setting it up">
          <a href={v.setup.proved ? '/account/two-step/codes' : '/account/two-step/app'}>Carry on</a>, or choose again below.
        </Alert>
      ) : null}
      <Card class="stack stack-md">
        <form method="post" action="/account/two-step/start" class="stack stack-md" novalidate>
          <CsrfField token={props.csrf} />
          <RadioList
            id="method"
            legend="Choose your second step"
            options={[
              ['passkey', 'Passkey (recommended): your fingerprint, face or screen lock. It can’t be phished.'],
              ['app', 'Authenticator app: Google Authenticator, Microsoft Authenticator or similar. A new 6-digit code every 30 seconds.'],
            ]}
            value={v.passkeys ? 'passkey' : 'app'}
            error={props.error}
          />
          {v.passkeys ? null : (
            <p class="small">
              No passkey yet. <a href="/account#passkeys">Add one first</a> to choose it.
            </p>
          )}
          <div>
            <Button>Continue</Button>
          </div>
        </form>
        <p class="small">We don’t offer text messages for the second step: a SIM swap can redirect them.</p>
      </Card>
      <WhenAsked />
    </Page>
  );
}

function WhenAsked() {
  return (
    <Card>
      <h2 class="h2">When we ask for it</h2>
      <ul class="steps-list">
        {WHEN_ASKED.map((w) => (
          <li>{w}</li>
        ))}
      </ul>
      <p class="small">Signing in with a passkey counts as both steps, so it isn’t asked again.</p>
    </Card>
  );
}

/** Step 2 for the app: scan the QR code or type the key, then prove it with a code. */
export function AppSetupPage(props: { qr: string | null; typedKey: string; error?: string; csrf: string }) {
  return (
    <Page title="Add your authenticator app" sub="Step 2 of 3. Scan the code with your app, or type the key into it.">
      <Card class="stack stack-md">
        {props.qr ? <div>{raw(props.qr)}</div> : null}
        <div class="stack stack-xs">
          <p class="p">Can’t scan? Type this key:</p>
          <p class="p strong">
            <code>{props.typedKey}</code>
          </p>
        </div>
        <form method="post" action="/account/two-step/app" class="stack stack-md" novalidate>
          <CsrfField token={props.csrf} />
          <TextField id="code" label="6-digit code from the app" error={props.error} autocomplete="one-time-code" inputmode="numeric" maxlength={12} pattern="[0-9 ]*" class="code-field" />
          <div class="row">
            <Button>Check the code</Button>
            <a href="/account/two-step" class="small">
              Choose again
            </a>
          </div>
        </form>
      </Card>
    </Page>
  );
}

/** Step 3: the backup codes, shown while they are being saved. */
export function CodesPage(props: { method: TwoStepMethod; codes: string[]; renewing: boolean; error?: string; csrf: string }) {
  return (
    <Page
      title={props.renewing ? 'Your new backup codes' : 'Save your backup codes'}
      sub={props.renewing ? 'They replace your old codes once you say you saved them.' : `Step 3 of 3. Each code works once. Use one if you lose your ${props.method === 'app' ? 'phone' : 'passkey'}.`}
    >
      <Card class="stack stack-md">
        <ol class="steps-list">
          {props.codes.map((c) => (
            <li>
              <code>{showBackupCode(c)}</code>
            </li>
          ))}
        </ol>
        <p class="p">
          <a href="/account/two-step/codes.txt" download="naiview-backup-codes.txt">
            Download them as a text file
          </a>
          , or write them down. Keep them away from your phone.
        </p>
        <form method="post" action="/account/two-step/on" class="stack stack-md" novalidate>
          <CsrfField token={props.csrf} />
          <Checkbox id="saved" label="I saved these codes somewhere safe" error={props.error} />
          <div class="row">
            <Button>{props.renewing ? 'Use the new codes' : 'Turn on two-step sign-in'}</Button>
          </div>
        </form>
        <form method="post" action="/account/two-step/cancel">
          <CsrfField token={props.csrf} />
          <button type="submit" class="linkish">
            {props.renewing ? 'Keep my old codes' : 'Stop setting it up'}
          </button>
        </form>
      </Card>
    </Page>
  );
}

function CodeForm(props: { action: string; method: TwoStepMethod; act?: string; next?: string; remember?: boolean; error?: string; csrf: string }) {
  return (
    <form method="post" action={props.action} class="stack" novalidate>
      <CsrfField token={props.csrf} />
      {props.act ? <input type="hidden" name="do" value={props.act} /> : null}
      {props.next ? <input type="hidden" name="next" value={props.next} /> : null}
      <TextField
        id="code"
        label={props.method === 'app' ? 'Code from your app, or a backup code' : 'Backup code'}
        hint={props.method === 'app' ? 'Six digits, or a backup code like K7Q2-9TMB.' : 'Like K7Q2-9TMB. Each one works once.'}
        error={props.error}
        autocomplete="one-time-code"
        maxlength={20}
        class="code-field"
        autofocus
      />
      {props.remember ? <Checkbox id="remember" label={`Don’t ask again on this browser for ${TWO_STEP.rememberDays} days`} checked /> : null}
      <Button size="lg" block>
        Continue
      </Button>
    </form>
  );
}

/** The second step of a sign-in on a new device. */
export function SecondStepPage(props: { method: TwoStepMethod; passkeys: number; codesLeft: number; error?: string; csrf: string }) {
  return (
    <AuthShell>
      <h2 class="h2-lg">One more step</h2>
      <p class="p">This device is new to your account, so we ask for your second step.</p>
      {props.passkeys ? (
        <div class="stack stack-xs">
          <PasskeyButton mode="signin" options="/signin/passkey/options" verify="/signin/passkey" csrf={props.csrf}>
            Use your passkey
          </PasskeyButton>
        </div>
      ) : null}
      <CodeForm action="/signin/second-step" method={props.method} remember error={props.error} csrf={props.csrf} />
      <p class="small">
        {plural(props.codesLeft, 'backup code')} left. Lost your {props.method === 'app' ? 'phone' : 'passkey'} and your codes? <a href="/signin/recover">Recover your account</a>.
      </p>
      <p class="small">
        <a href="/signin">Sign in as someone else</a>
      </p>
    </AuthShell>
  );
}

const ACT_TEXT: Record<string, string> = {
  off: 'turn off two-step sign-in',
  codes: 'make new backup codes',
  passkey: 'remove this passkey',
  recent: 'make this change',
  email: 'change your sign-in email',
};
const LASTS: Record<string, string> = { recent: `It lasts ${TWO_STEP.businessHours} hours on this device.`, email: `It lasts ${TWO_STEP.changeMinutes} minutes.` };
const BACK: Record<string, string> = { passkey: '/account#passkeys', email: '/account#email' };

/** Confirm it's you with the second step, just before one change such as turning it off (section 58). */
export function CheckPage(props: { method: TwoStepMethod; passkeys: number; act: string; next: string; error?: string; csrf: string }) {
  const kind = props.act.split(':')[0]!;
  const back = kind === 'recent' ? props.next : (BACK[kind] ?? '/account/two-step');
  const lasts = LASTS[kind] ?? 'It counts for this one change.';
  return (
    <Page title="Confirm it’s you" sub={`Give your second step to ${ACT_TEXT[kind]}. ${lasts}`}>
      <Card class="stack stack-md">
        {props.passkeys ? (
          <div class="stack stack-xs">
            <PasskeyButton mode="signin" options="/signin/passkey/options" verify={`/account/two-step/passkey?do=${encodeURIComponent(props.act)}`} csrf={props.csrf} kind="secondary">
              Use your passkey
            </PasskeyButton>
          </div>
        ) : null}
        <CodeForm action="/account/two-step/check" method={props.method} act={props.act} next={kind === 'recent' ? props.next : undefined} error={props.error} csrf={props.csrf} />
        <p class="small">
          <a href={back}>Go back</a>
        </p>
      </Card>
    </Page>
  );
}
