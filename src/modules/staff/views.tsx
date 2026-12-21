/** Staff sign-in and onboarding (screens A01 and J07). */
import type { Child } from 'hono/jsx';
import { formatDate } from '../../platform/text';
import { Alert, Button, CsrfField, Icon, LinkButton, Logo, RadioList, TextField } from '../../views/ui';
import { ROLE_NAME, type StaffRole } from './domain';

const ROLE_JOB: Record<StaffRole, string> = {
  moderator: 'standard reviews and reports',
  senior_moderator: 'high-risk reviews and proofs',
  trust_lead: 'appeals, bans and policy',
  support: 'support cases',
  admin: 'team, roles and settings',
};

function Steps(props: { labels: string[]; at: number }) {
  return (
    <ol class="stepper" aria-label="Steps">
      {props.labels.map((l, i) => (
        <li class={i <= props.at ? 'on' : undefined} aria-current={i === props.at ? 'step' : undefined}>
          <span class="dot">{i < props.at ? <Icon name="check" size={14} /> : i + 1}</span>
          {l}
        </li>
      ))}
    </ol>
  );
}

const SIGNIN_STEPS = ['Company account', 'Passkey', 'Role'];

export function SigninFrame(props: { adminHost: string; siteHost: string; children: Child }) {
  return (
    <div class="auth">
      <div class="auth-intro">
        <Logo sub="Trust desk" />
        <h1 class="h1">NaiView team sign-in</h1>
        <p class="lead">
          {props.adminHost} is a separate site from {props.siteHost}, behind Cloudflare Access. Staff accounts can never write reviews or own a
          business listing.
        </p>
        <ul class="checklist">
          <li>
            <Icon name="check" size={16} />
            Google Workspace single sign-on
          </li>
          <li>
            <Icon name="check" size={16} />
            Passkey on every sign-in
          </li>
          <li>
            <Icon name="check" size={16} />
            Role picked per session
          </li>
          <li>
            <Icon name="check" size={16} />
            Two passkeys per person
          </li>
        </ul>
      </div>
      <div class="auth-card card">{props.children}</div>
    </div>
  );
}

/** Step 1 here on a developer's computer, where no Cloudflare Access stands in front of the desk. */
export function DevAccountStep(props: { csrf: string; staffDomain: string; next: string; error?: string; value?: string }) {
  return (
    <>
      <Steps labels={SIGNIN_STEPS} at={0} />
      <h2 class="h3">Sign in to the Trust desk</h2>
      <p class="sub">Only {props.staffDomain} Google Workspace accounts. Personal Gmail is refused.</p>
      <Alert tone="info">This computer has no Cloudflare Access, so type the company address it would have checked. Production never shows this step.</Alert>
      <form method="post" action="/signin/account" class="stack">
        <CsrfField token={props.csrf} />
        <input type="hidden" name="next" value={props.next} />
        <TextField id="email" label="Company email" type="email" autocomplete="username" value={props.value} error={props.error} required maxlength={254} />
        <Button block>Continue</Button>
      </form>
    </>
  );
}

function OtherAccount(props: { csrf: string; dev: boolean }) {
  return props.dev ? (
    <form method="post" action="/signin/account/clear">
      <CsrfField token={props.csrf} />
      <Button kind="ghost" size="sm">
        Use another account
      </Button>
    </form>
  ) : null;
}

function PasskeyButton(props: { mode: 'signin' | 'register'; options: string; verify: string; children: Child }) {
  return (
    <>
      <button type="button" class="btn btn-block" data-passkey={props.mode} data-options={props.options} data-verify={props.verify}>
        <Icon name="key" size={17} />
        {props.children}
      </button>
      <p class="err" role="alert" data-passkey-error hidden></p>
      <noscript>
        <Alert tone="warn">Passkeys need JavaScript. Turn it on for this site.</Alert>
      </noscript>
    </>
  );
}

export function PasskeyStep(props: { csrf: string; email: string; dev: boolean; welcome: boolean }) {
  return (
    <>
      <Steps labels={SIGNIN_STEPS} at={1} />
      {props.welcome ? (
        <Alert tone="ok" role="status">
          Your two passkeys are saved. Sign in with either one.
        </Alert>
      ) : null}
      <h2 class="h3">Use your passkey</h2>
      <p class="sub">Signed in to Google Workspace as {props.email}.</p>
      <PasskeyButton mode="signin" options="/signin/passkey/options" verify="/signin/passkey">
        Use passkey
      </PasskeyButton>
      <OtherAccount csrf={props.csrf} dev={props.dev} />
    </>
  );
}

export function NoAccount(props: { csrf: string; email: string; invited: boolean; dev: boolean }) {
  return (
    <>
      <Steps labels={SIGNIN_STEPS} at={1} />
      {props.invited ? (
        <Alert tone="warn" title="Your account isn’t set up yet">
          Open the invitation link from your email and add your two passkeys.
        </Alert>
      ) : (
        <Alert tone="warn" title={`There’s no staff account for ${props.email}`}>
          Ask a trust lead to invite you.
        </Alert>
      )}
      <OtherAccount csrf={props.csrf} dev={props.dev} />
    </>
  );
}

export function RoleStep(props: { csrf: string; roles: StaffRole[]; current: StaffRole | null; next: string; error?: string }) {
  return (
    <>
      <Steps labels={SIGNIN_STEPS} at={2} />
      <h2 class="h3">Pick a role for this session</h2>
      <p class="sub">What you see on the desk depends on it. You can switch later.</p>
      <form method="post" action="/signin/role" class="stack">
        <CsrfField token={props.csrf} />
        <input type="hidden" name="next" value={props.next} />
        <RadioList
          id="role"
          legend="Role"
          options={props.roles.map((r) => [r, `${ROLE_NAME[r]}: ${ROLE_JOB[r]}`])}
          value={props.current ?? undefined}
          error={props.error}
        />
        <Button block>Continue</Button>
      </form>
    </>
  );
}

const ONBOARD_STEPS = ['Invitation', 'Company account', 'Passkeys'];

export function Onboarding(props: {
  token: string;
  name: string;
  roles: StaffRole[];
  expiresAt: Date | null;
  passkeys: { label: string; createdAt: Date }[];
  needed: number;
}) {
  const left = Math.max(0, props.needed - props.passkeys.length);
  return (
    <>
      <Steps labels={ONBOARD_STEPS} at={2} />
      <h2 class="h3">Welcome, {props.name}</h2>
      <p class="sub">
        You’re invited to the NaiView Trust desk as {props.roles.map((r) => ROLE_NAME[r]).join(', ')}.
        {props.expiresAt ? ` The invitation is open until ${formatDate(props.expiresAt)}.` : ''}
      </p>
      <h3 class="h3">Add two passkeys</h3>
      <p class="sub">If you lose one, the other gets you in. SMS codes and authenticator apps are not allowed for staff.</p>
      {props.passkeys.length ? (
        <ul class="checklist">
          {props.passkeys.map((p) => (
            <li>
              <Icon name="check" size={16} />
              {p.label}, added {formatDate(p.createdAt)}
            </li>
          ))}
        </ul>
      ) : null}
      <PasskeyButton mode="register" options={`/onboarding/${props.token}/passkey/options`} verify={`/onboarding/${props.token}/passkey`}>
        {props.passkeys.length ? 'Add your second passkey' : 'Add a passkey'}
      </PasskeyButton>
      <p class="small muted">
        {left === props.needed ? 'Staff accounts need two.' : `${left} more to go. Use a different device or a security key.`}
      </p>
    </>
  );
}

export function InviteProblem(props: { title: string; children: Child; signinLink?: boolean }) {
  return (
    <>
      <Steps labels={ONBOARD_STEPS} at={0} />
      <Alert tone="warn" title={props.title}>
        {props.children}
      </Alert>
      {props.signinLink ? (
        <LinkButton href="/signin" kind="secondary">
          Go to the Trust desk sign-in
        </LinkButton>
      ) : null}
    </>
  );
}
