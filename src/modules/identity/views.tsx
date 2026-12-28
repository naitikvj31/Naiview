/** Screens U01 (sign in, code, new account) and U02 (account). */
import type { Child } from 'hono/jsx';
import type { Lang } from '../../platform/deps';
import type { FieldError } from '../../platform/forms';
import type { Viewer } from '../../platform/http/context';
import { formatDate, formatMoment, num, plural } from '../../platform/text';
import {
  Alert, Button, Card, Checkbox, Chip, CsrfField, ErrorSummary, errFor, type HumanAsk, HumanCheck, Icon, type IconName, KeyValue, LinkButton, Logo, PasskeyButton, RadioList, Segmented, TextArea, TextField,
} from '../../views/ui';
import { StatusPage } from '../../views/errors';
import type { LockState } from './appeals';
import type { BanState } from './bans';
import { type Audience, type BusinessRole, LOCK_APPEAL, RETENTION, SIGN_IN_HISTORY, SIGNED_IN_WITH, type SignInMethod } from './domain';
import type { EmailTopic } from './service';
import type { NoteKind, NoteRow } from './notes';
import type { PasskeyView } from './passkeys';
import type { SignInList } from './sign-in-history';
import type { TwoStepView } from './two-step';

const EMAIL_LANGUAGES: [Lang, string][] = [
  ['en', 'English'],
  ['hi', 'हिन्दी (Hindi)'],
];

export function AuthShell(props: { children: Child }) {
  return (
    <div class="auth">
      <div class="auth-intro">
        <Logo />
        <h1 class="h1">Sign in or create an account</h1>
        <p class="sub">Use a 6-digit code sent to your email. Business accounts use an email at the company’s own domain.</p>
        <ul class="checklist">
          <li>
            <Icon name="check" /> Buyers and reviewers: write reviews and follow their checks
          </li>
          <li>
            <Icon name="check" /> Businesses: claim your listing, reply to reviews and manage website buttons
          </li>
          <li>
            <Icon name="check" /> The same steps create a new account
          </li>
        </ul>
        <p class="small">
          <a href="/join">See how each role joins</a>
        </p>
      </div>
      <Card class="auth-card">{props.children}</Card>
    </div>
  );
}

export function AudienceTabs(props: { current: Audience | 'team'; next: string | null }) {
  const q = props.next ? `&next=${encodeURIComponent(props.next)}` : '';
  const tabs: [Audience | 'team', string, string][] = [
    ['member', 'Buyer or reviewer', `/signin?as=member${q}`],
    ['business', 'Business', `/signin?as=business${q}`],
    ['team', 'NaiView team', '/signin?as=team'],
  ];
  return (
    <nav class="auth-tabs" aria-label="Who are you?">
      {tabs.map(([k, label, href]) => (
        <a href={href} aria-current={props.current === k ? 'page' : undefined}>
          {label}
        </a>
      ))}
    </nav>
  );
}

/** Shown only when the route asks for it: too many tries from one network, or from everywhere at once. */
export function SignInPage(props: {
  audience: Audience | 'team'; next: string | null; email?: string; error?: string; info?: string; csrf: string; human?: HumanAsk;
}) {
  if (props.audience === 'team') {
    return (
      <AuthShell>
        <AudienceTabs current="team" next={props.next} />
        <h2 class="h2-lg">NaiView team</h2>
        <p class="p">
          NaiView staff don’t sign in here. Their desk is a separate site that opens only with a company account and a passkey. Nobody from
          NaiView will ever ask you for a sign-in code.
        </p>
        <LinkButton href="/signin" kind="secondary">
          Back to sign in
        </LinkButton>
      </AuthShell>
    );
  }
  const biz = props.audience === 'business';
  return (
    <AuthShell>
      <AudienceTabs current={props.audience} next={props.next} />
      <h2 class="h2-lg">{biz ? 'Sign in to your business account' : 'Sign in or create an account'}</h2>
      <p class="p">{biz ? 'Use your work email, for example you@yourcompany.com. We send a 6-digit code.' : 'Use your email address. We send a 6-digit code.'}</p>
      {props.info ? <Alert tone="info">{props.info}</Alert> : null}
      <form method="post" action="/signin" class="stack" novalidate>
        <CsrfField token={props.csrf} />
        <input type="hidden" name="as" value={props.audience} />
        {props.next ? <input type="hidden" name="next" value={props.next} /> : null}
        <TextField
          id="email"
          label={biz ? 'Work email' : 'Email'}
          type="email"
          value={props.email}
          error={props.error}
          autocomplete="email"
          inputmode="email"
          maxlength={254}
          placeholder="you@company.com"
          autofocus={!props.human}
        />
        {props.human ? <HumanCheck {...props.human} why="Lots of codes are being asked for right now, so we check you’re a person first." /> : null}
        <Button size="lg" block>
          Send code
        </Button>
      </form>
      <p class="small">
        <a href={`/signin/password?as=${props.audience}${props.next ? `&next=${encodeURIComponent(props.next)}` : ''}`}>Sign in with a password instead</a> ·{' '}
        <a href={`/signin/passkey?as=${props.audience}${props.next ? `&next=${encodeURIComponent(props.next)}` : ''}`}>Use a passkey</a>
      </p>
      <p class="small">You can ask for 5 codes an hour. Nobody from NaiView will ever call to ask you for one.</p>
    </AuthShell>
  );
}

export function CodePage(props: { masked: string; error?: string; info?: string; resendAt: Date; note?: string; csrf: string }) {
  return (
    <AuthShell>
      <h2 class="h2-lg">Enter your code</h2>
      <p class="p" role="status">
        {props.info ?? `We sent a 6-digit code to ${props.masked}. It works for 10 minutes.`}
      </p>
      {props.note ? <Alert tone="warn">{props.note}</Alert> : null}
      <form method="post" action="/signin/code" class="stack" novalidate>
        <CsrfField token={props.csrf} />
        <TextField
          id="code"
          label="6-digit code"
          error={props.error}
          autocomplete="one-time-code"
          inputmode="numeric"
          maxlength={12}
          pattern="[0-9 ]*"
          class="code-field"
          autofocus
        />
        <Button size="lg" block>
          Continue
        </Button>
      </form>
      <form method="post" action="/signin/resend" class="row">
        <CsrfField token={props.csrf} />
        <button type="submit" class="linkish" data-wait-until={String(props.resendAt.getTime())}>
          Resend code
        </button>
        <a href="/signin" class="small">
          Use a different email
        </a>
      </form>
    </AuthShell>
  );
}

export interface DetailsValues {
  name: string;
  display: string;
  company: string;
  website: string;
  terms: boolean;
  adult: boolean;
  newsletter: boolean;
}

/** Changing the name and how it shows on reviews after the account is made (K05). */
export function NamePage(props: { name: string; display: string; errors: FieldError[]; csrf: string }) {
  return (
    <div class="wrap wrap-narrow stack stack-lg">
      <p class="small">
        <a href="/account">Your account</a>
      </p>
      <div class="stack stack-xs">
        <h1 class="h1">Your name</h1>
        <p class="sub">Buyers see it on your reviews in the style you choose. Your email is never shown.</p>
      </div>
      <ErrorSummary errors={props.errors} />
      <Card>
        <form method="post" action="/account/name" class="stack" novalidate>
          <CsrfField token={props.csrf} />
          <TextField
            id="name"
            label="Your name"
            hint="2 to 60 characters. We use your full name for our checks, even when reviews show only initials."
            value={props.name}
            error={errFor(props.errors, 'name')}
            autocomplete="name"
            maxlength={80}
          />
          <Segmented
            id="display"
            legend="How your name shows on reviews"
            value={props.display}
            error={errFor(props.errors, 'display')}
            options={[
              ['full', 'Full name'],
              ['first_initial', 'First name and initial'],
              ['initials', 'Initials'],
            ]}
          />
          <p class="small">Reviews you already sent keep the name they went out with. If your public profile is on, it lists the reviews written under the name you choose here.</p>
          <div>
            <Button>Save</Button>
          </div>
        </form>
      </Card>
    </div>
  );
}

export function DetailsPage(props: { audience: Audience; values: DetailsValues; errors: FieldError[]; next: string; csrf: string; summaryTitle?: string }) {
  const v = props.values;
  const e = props.errors;
  return (
    <AuthShell>
      <h2 class="h2-lg">A few details</h2>
      <p class="p">Your email is never shown. Choose how your name appears on reviews.</p>
      <ErrorSummary errors={e} title={props.summaryTitle} />
      <form method="post" action="/account/details" class="stack" novalidate>
        <CsrfField token={props.csrf} />
        <input type="hidden" name="next" value={props.next} />
        <input type="hidden" name="as" value={props.audience} />
        <TextField id="name" label="Your name" value={v.name} error={errFor(e, 'name')} autocomplete="name" maxlength={80} />
        <Segmented
          id="display"
          legend="How your name shows on reviews"
          value={v.display}
          error={errFor(e, 'display')}
          options={[
            ['full', 'Full name'],
            ['first_initial', 'First name and initial'],
            ['initials', 'Initials'],
          ]}
        />
        {props.audience === 'business' ? (
          <>
            <TextField id="company" label="Company name" value={v.company} error={errFor(e, 'company')} autocomplete="organization" maxlength={100} />
            <TextField id="website" label="Company website" value={v.website} error={errFor(e, 'website')} placeholder="yourcompany.com" maxlength={200} autocomplete="url" />
          </>
        ) : null}
        <Checkbox
          id="terms"
          checked={v.terms}
          error={errFor(e, 'terms')}
          label={
            <>
              I agree to the <a href="/terms">Terms</a> and the <a href="/privacy">Privacy Policy</a>.
            </>
          }
        />
        <Checkbox id="adult" checked={v.adult} error={errFor(e, 'adult')} label="I am 18 or older." />
        <Checkbox id="news" checked={v.newsletter} label="Email me NaiView news: a monthly newsletter and our transparency report every six months. (Optional; you can stop it any time.)" />
        <Button size="lg" block>
          Create my account
        </Button>
      </form>
    </AuthShell>
  );
}

/** Security checkup (P05): what protects the account now, and the next thing to do. Only facts we hold. */
function SecurityCheckup(props: { passkeys: number; passwordSetAt: Date | null; passwordLeaked: boolean; devices: number; twoStep: TwoStepView }) {
  const items: [done: boolean, text: Child][] = [
    [true, 'Your email is confirmed. Every sign-in code and security email goes there.'],
    props.passkeys
      ? [true, `${props.passkeys === 1 ? 'A passkey is' : `${props.passkeys} passkeys are`} set up. Passkeys can’t be phished.`]
      : [false, <>No passkey yet. <a href="#passkeys">Add one</a>: it signs you in with your fingerprint, face or screen lock, and can’t be phished.</>],
    props.twoStep.on
      ? [true, <><a href="/account/two-step">Two-step sign-in</a> is on. {plural(props.twoStep.codesLeft, 'backup code')} left.</>]
      : [false, <><a href="/account/two-step">Turn on two-step sign-in</a>: a new device then needs your passkey or an app code too.</>],
    props.passwordLeaked
      ? [false, <>Your password is on a list leaked from another website. <a href="/account/password">Change it today</a>.</>]
      : props.passwordSetAt
        ? [true, `Password set on ${formatDate(props.passwordSetAt)}. Changing it signs out your other devices.`]
        : [true, 'No password, so there is none to steal. You sign in with an email code or a passkey.'],
    props.devices > 1
      ? [false, <>Signed in on {props.devices} devices. <a href="#devices">Check they’re all yours</a>.</>]
      : [true, 'Signed in on this device only.'],
  ];
  return (
    <Card label="Security checkup">
      <h2 class="h2">Security checkup</h2>
      <ul class="checks">
        {items.map(([done, text]) => (
          <li>
            <Icon name={done ? 'check' : 'plus'} size={16} />
            <span>
              {done ? null : <span class="visually-hidden">To do: </span>}
              {text}
            </span>
          </li>
        ))}
      </ul>
    </Card>
  );
}

export function AccountPage(props: {
  viewer: Viewer;
  sessions: { id: string; createdAt: Date; lastSeenAt: Date; userAgent: string | null; signInMethod: SignInMethod | null }[];
  /** `business` decides whether the new review box shows, and how it starts when the person hasn't chosen. */
  emails: { replies: boolean; reviews: boolean | null; weekly: boolean; drafts: boolean; answers: boolean; follows: boolean; news: boolean; business: BusinessRole; /** Null while Hindi is off: then there is nothing to choose. */ language: Lang | null };
  /** The name the public profile shows. */
  profileName: string;
  passwordSetAt: Date | null;
  passwordLeaked: boolean;
  passkeys: PasskeyView[];
  twoStep: TwoStepView;
  /** A move to a new email that is waiting (A09). */
  emailChange: { newMasked: string; dueAt: Date } | null;
  /** Notifications not read yet (R05). */
  unread: number;
  history: SignInList;
  flash?: string;
  csrf: string;
}) {
  const v = props.viewer;
  return (
    <div class="wrap wrap-narrow">
      {props.flash ? <Alert tone="ok" role="status">{props.flash}</Alert> : null}
      {v.deleteAt ? <DeleteWaiting at={v.deleteAt} csrf={props.csrf} /> : null}
      <div class="stack-sm stack">
        <h1 class="h1">Your account</h1>
        <p class="sub">Signed in as {v.emailMasked}. Your email is never shown on NaiView.</p>
      </div>
      <div class="two-col">
        <div class="main">
          <Card>
            <h2 class="h2">Profile</h2>
            <KeyValue
              rows={[
                ['Name', v.displayName ?? '—'],
                ['Name on reviews', v.displayStyle === 'full' ? 'Full name' : v.displayStyle === 'initials' ? 'Initials' : 'First name and initial'],
                ['Member since', formatDate(v.createdAt)],
                ['Sign-in check', v.verificationLevel >= 1 ? 'Email confirmed' : 'Not confirmed'],
              ]}
            />
            <p class="p">
              <a href="/account/name">Change your name or how it shows</a>
            </p>
          </Card>
          <Card>
            <h2 class="h2" id="profile">
              Public profile
            </h2>
            {v.profileHandle ? (
              <>
                <p class="p">
                  On. Anyone with the link sees your name as “{props.profileName}”, when you joined, and the reviews you wrote under that name. Your name on
                  those reviews links to it. Search engines are asked not to list it.
                </p>
                <p class="p">
                  <a href={`/reviewers/${v.profileHandle}`}>See your profile</a>
                </p>
                <form method="post" action="/account/profile">
                  <CsrfField token={props.csrf} />
                  <input type="hidden" name="on" value="no" />
                  <Button kind="secondary">Turn it off</Button>
                </form>
              </>
            ) : (
              <>
                <p class="p">
                  Off. Turn it on to show your name as “{props.profileName}”, when you joined, and the reviews you wrote under that name, with their helpful
                  votes. Reviews you posted anonymously or under another name never show. Your email, company and proof files are never on it.
                </p>
                <form method="post" action="/account/profile">
                  <CsrfField token={props.csrf} />
                  <input type="hidden" name="on" value="yes" />
                  <Button kind="secondary">Turn on my public profile</Button>
                </form>
              </>
            )}
          </Card>
          <Card>
            <h2 class="h2" id="devices">
              Signed-in devices
            </h2>
            <p class="p">Sign out of any device you don’t recognise.</p>
            <div class="tbl-wrap">
              <table class="tbl">
                <thead>
                  <tr>
                    <th>Device</th>
                    <th>Last active</th>
                    <th>
                      <span class="visually-hidden">Action</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {props.sessions.map((s) => (
                    <tr>
                      <td>
                        {s.userAgent ?? 'A browser'}
                        {s.id === v.sessionId ? <span class="small"> · this device</span> : null}
                        {s.signInMethod ? <div class="small">Signed in with {SIGNED_IN_WITH[s.signInMethod]}</div> : null}
                      </td>
                      <td>{formatDate(s.lastSeenAt)}</td>
                      <td class="num">
                        {s.id === v.sessionId ? null : (
                          <form method="post" action={`/account/sessions/${s.id}/end`}>
                            <CsrfField token={props.csrf} />
                            <Button kind="secondary" size="sm">
                              Sign out
                            </Button>
                          </form>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {props.sessions.length > 1 ? (
              <form method="post" action="/account/sessions/end-others">
                <CsrfField token={props.csrf} />
                <Button kind="secondary" icon="logout">
                  Sign out everywhere else
                </Button>
              </form>
            ) : null}
          </Card>
          <SignInHistory history={props.history} />
          <Card>
            <h2 class="h2" id="email">
              Email
            </h2>
            {props.emailChange ? (
              <>
                <p class="p">
                  Moving to {props.emailChange.newMasked} on {formatMoment(props.emailChange.dueAt)}. Until then, codes and emails still go to {v.emailMasked}, and
                  we sent it a link to cancel.
                </p>
                <form method="post" action="/account/email/cancel">
                  <CsrfField token={props.csrf} />
                  <Button kind="secondary">Cancel the move</Button>
                </form>
              </>
            ) : (
              <>
                <p class="p">{v.emailMasked}. Sign-in codes and NaiView emails go here.</p>
                <p class="p">
                  <a href="/account/email">Change your email</a>
                </p>
              </>
            )}
          </Card>
          <Card>
            <h2 class="h2" id="password">
              Password
            </h2>
            <p class="p">
              {props.passwordSetAt
                ? `Set on ${formatDate(props.passwordSetAt)}. You can sign in with it or with an email code.`
                : 'None. You sign in with a code we email you. Add a password if you’d rather type one.'}
            </p>
            <p class="p">
              <a href="/account/password">{props.passwordSetAt ? 'Change or remove your password' : 'Add a password'}</a>
            </p>
          </Card>
          <PasskeysCard passkeys={props.passkeys} csrf={props.csrf} />
          <Card>
            <h2 class="h2" id="emails">
              Emails
            </h2>
            <p class="p">Emails about your sign-in, your reviews and your reports always come, because they matter for your account.</p>
            <form method="post" action="/account/emails" class="stack">
              <CsrfField token={props.csrf} />
              <Checkbox id="replies" checked={props.emails.replies} label="Email me when a business replies to my review" />
              <Checkbox id="drafts" checked={props.emails.drafts} label="Remind me once about a review I saved as a draft" />
              <Checkbox id="answers" checked={props.emails.answers} label="Email me when my question gets an answer, or my answer helps someone" />
              <Checkbox id="follows" checked={props.emails.follows} label="Email me what’s new in the questions and categories I follow, once a day at most" />
              <Checkbox id="news" checked={props.emails.news} label="Email me NaiView news: a monthly newsletter and our transparency report every six months" />
              {props.emails.language ? <RadioList id="language" legend="Language of your emails" options={EMAIL_LANGUAGES} value={props.emails.language} /> : null}
              {props.emails.business ? (
                <>
                  <Checkbox id="reviews" checked={props.emails.reviews ?? props.emails.business === 'lead'} label="Email me about each new review of my business’s products" />
                  <Checkbox id="weekly" checked={props.emails.weekly} label="Email me a summary of my business’s products each Monday" />
                </>
              ) : null}
              <div>
                <Button kind="secondary">Save email choices</Button>
              </div>
            </form>
            <p class="p">
              <a href="/account/follows">Questions and categories you follow</a>: see them or stop following.
            </p>
            <p class="p">
              <a href="/account/invites">Review invites from businesses</a>: turn them on or off.
            </p>
          </Card>
        </div>
        <div class="side">
          <SecurityCheckup passkeys={props.passkeys.length} passwordSetAt={props.passwordSetAt} passwordLeaked={props.passwordLeaked} devices={props.sessions.length} twoStep={props.twoStep} />
          <Card>
            <h2 class="h2">Your activity</h2>
            <LinkButton href="/account/notifications" kind="secondary" icon="info" block>
              {props.unread ? `Notifications, ${props.unread} new` : 'Notifications'}
            </LinkButton>
            <LinkButton href="/account/reviews" kind="secondary" icon="star" block>
              My reviews
            </LinkButton>
            <LinkButton href="/account/shortlist" kind="secondary" icon="list" block>
              Your shortlist
            </LinkButton>
            <LinkButton href="/account/suggestions" kind="secondary" icon="star" block>
              Suggestions for you
            </LinkButton>
            <LinkButton href="/account/requests" kind="secondary" icon="mail" block>
              My requests to businesses
            </LinkButton>
            <LinkButton href="/business" kind="secondary" icon="box" block>
              My business listings
            </LinkButton>
            <LinkButton href="/account/privacy" kind="secondary" icon="lock" block>
              Your data and privacy
            </LinkButton>
            <LinkButton href="/support/cases" kind="secondary" icon="chat" block>
              Help and support
            </LinkButton>
            <form method="post" action="/signout">
              <CsrfField token={props.csrf} />
              <Button kind="ghost" icon="logout" block>
                Sign out
              </Button>
            </form>
          </Card>
        </div>
      </div>
    </div>
  );
}

/** Sign-in history (X07): each sign-in and each confirmation of the last 7 days, newest first. */
function SignInHistory(props: { history: SignInList }) {
  const { lines, cut } = props.history;
  const title = `Sign-in history, last ${SIGN_IN_HISTORY.days} days`;
  return (
    <Card label={title}>
      <h2 class="h2">{title}</h2>
      {lines.length ? (
        <div class="tbl-wrap">
          <table class="tbl tbl-cards">
            <thead>
              <tr>
                <th scope="col">When</th>
                <th scope="col">Device</th>
                <th scope="col">Place</th>
                <th scope="col">How</th>
                <th scope="col">Result</th>
              </tr>
            </thead>
            <tbody>
              {lines.map((l) => {
                const [day, time] = formatMoment(l.at).split(', ');
                return (
                  <tr>
                    <td data-label="When" class="strong">
                      {/* It breaks only between the date and the time. On phones the cell is a flex row, and the outer span keeps the space. */}
                      <span>
                        <span class="nowrap">{day},</span> <span class="nowrap">{time}</span>
                      </span>
                    </td>
                    <td data-label="Device">{l.device}</td>
                    <td data-label="Place">{l.place}</td>
                    <td data-label="How">{l.how}</td>
                    <td data-label="Result">
                      {l.result.kind === 'confirmed' ? (
                        <span>
                          <Chip tone="ok">Confirmed it’s you</Chip>
                          {l.result.what ? ` to ${l.result.what}` : null}
                        </span>
                      ) : l.result.kind === 'new_browser' ? (
                        <Chip tone="warn">Signed in · new browser</Chip>
                      ) : (
                        <Chip tone="ok">Signed in</Chip>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : (
        <p class="p">Nothing in the last {SIGN_IN_HISTORY.days} days.</p>
      )}
      <p class="small">
        {cut ? `Showing the newest ${SIGN_IN_HISTORY.rows}. ` : null}Places show only the country. We delete sign-ins {RETENTION.endedSessionDays} days after they end.
      </p>
    </Card>
  );
}

function PasskeysCard(props: { passkeys: PasskeyView[]; csrf: string }) {
  return (
    <Card>
      <h2 class="h2" id="passkeys">
        Passkeys
      </h2>
      <p class="p">
        {props.passkeys.length
          ? 'Sign in with your fingerprint, face or screen lock. Email codes still work.'
          : 'None. A passkey lets you sign in with your fingerprint, face or screen lock, with no code to wait for. It stays on your device; we never see your fingerprint or face.'}
      </p>
      {props.passkeys.length ? (
        <div class="tbl-wrap">
          <table class="tbl">
            <thead>
              <tr>
                <th>Made on</th>
                <th>Last used</th>
                <th>
                  <span class="visually-hidden">Action</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {props.passkeys.map((p) => (
                <tr>
                  <td>
                    {p.name}
                    <span class="small"> · added {formatDate(p.createdAt)}</span>
                  </td>
                  <td>{p.lastUsedAt ? formatDate(p.lastUsedAt) : 'Not yet'}</td>
                  <td class="num">
                    <form method="post" action={`/account/passkeys/${p.id}/remove`}>
                      <CsrfField token={props.csrf} />
                      <Button kind="secondary" size="sm">
                        Remove
                      </Button>
                    </form>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
      <div>
        <PasskeyButton mode="register" options="/account/passkeys/options" verify="/account/passkeys" csrf={props.csrf} kind="secondary">
          Add a passkey
        </PasskeyButton>
      </div>
      <p class="small">We email a code first, so only you can add one.</p>
    </Card>
  );
}

export function PasskeySignInPage(props: { audience: Audience; next: string | null; csrf: string }) {
  const q = `?as=${props.audience}${props.next ? `&next=${encodeURIComponent(props.next)}` : ''}`;
  return (
    <AuthShell>
      <AudienceTabs current={props.audience} next={props.next} />
      <h2 class="h2-lg">Sign in with a passkey</h2>
      <p class="p">Your device asks for your fingerprint, face or screen lock. Nothing else to type.</p>
      <PasskeyButton mode="signin" options="/signin/passkey/options" verify={`/signin/passkey${props.audience === 'business' ? '?as=business' : ''}`} csrf={props.csrf}>
        Sign in with a passkey
      </PasskeyButton>
      <p class="small">
        No passkey yet? <a href={`/signin${q}`}>Email me a code</a> · <a href={`/signin/password${q}`}>Use a password</a>
      </p>
      <p class="small">Add a passkey from your account page once you’re signed in.</p>
    </AuthShell>
  );
}

/** Opened from A02. The link alone only asks; the button signs out every device. */
export function SecurePage(props: { token: string; csrf: string; done: number | null; removed?: string; twoStep?: boolean }) {
  return props.done !== null ? (
    <StatusPage icon="check" tone="teal" title="Every device is signed out" actions={<LinkButton href="/signin">Sign in</LinkButton>}>
      <p class="sub">
        {props.done === 0 ? 'No device was signed in.' : `We signed out ${props.done === 1 ? '1 device' : `${props.done} devices`}.`}
        {props.removed ? ` We removed ${props.removed}.` : ''} Sign back in with a new code. We emailed you what to check next.
      </p>
      {props.twoStep ? (
        <p class="sub">
          Two-step sign-in stays on. If someone else turned it on, sign in and choose <a href="/signin/recover">Recover your account</a> at the second step.
        </p>
      ) : null}
    </StatusPage>
  ) : (
    <StatusPage icon="lock" tone="warn" title="Sign out every device?">
      <p class="sub">
        Anyone signed in to your account, on any device, will be signed out, and your password and passkeys will be removed in case someone else added them. You
        can sign back in with a code sent to your email.
      </p>
      <form method="post" action={`/account/secure/${props.token}`}>
        <CsrfField token={props.csrf} />
        <Button>Sign out every device</Button>
      </form>
    </StatusPage>
  );
}

export function ThisWasMePage() {
  return (
    <StatusPage icon="check" tone="teal" title="Thanks for checking" actions={<LinkButton href="/account" kind="secondary">Your account</LinkButton>}>
      <p class="sub">Nothing more to do. If you see a sign-in you don’t know later, use “Secure my account” in that email.</p>
    </StatusPage>
  );
}

export const STOP_TITLE: Record<EmailTopic, string> = { replies: 'Stop reply emails', reviews: 'Stop new review emails', weekly: 'Stop weekly summaries', drafts: 'Stop draft reminders', answers: 'Stop answer emails', follows: 'Stop emails about what you follow', news: 'Stop NaiView news' };
export const STOPPED_TITLE: Record<EmailTopic, string> = { replies: 'Reply emails stopped', reviews: 'New review emails stopped', weekly: 'Weekly summaries stopped', drafts: 'Draft reminders stopped', answers: 'Answer emails stopped', follows: 'Emails about what you follow stopped', news: 'NaiView news stopped' };
const STOP_TEXT: Record<EmailTopic, { ask: string; done: string }> = {
  replies: {
    ask: 'We email you when a business replies to one of your reviews. Emails about your sign-in, your reviews and your reports still come.',
    done: 'We won’t email you when a business replies to your reviews. Replies still show under your reviews, and you can turn these emails back on in your account.',
  },
  reviews: {
    ask: 'We email you each time a product of your business gets a new review. Emails about your sign-in and your business’s account still come.',
    done: 'We won’t email you about new reviews. They still show on your business pages, and you can turn these emails back on in your account.',
  },
  weekly: {
    ask: 'We email you each Monday with your products’ new reviews, rating and replies waiting. Emails about your sign-in and your business’s account still come.',
    done: 'We won’t send you weekly summaries. Your dashboard still has the numbers, and you can turn them back on in your account.',
  },
  drafts: {
    ask: 'We email you once when a review you saved as a draft has waited 3 days. Emails about your sign-in, your reviews and your reports still come.',
    done: 'We won’t remind you about drafts. They stay saved for 30 days, and you can turn reminders back on in your account.',
  },
  answers: {
    ask: 'We email you when someone answers your question, and when an asker marks your answer as the one that helped. Emails about your sign-in, your posts and your reports still come.',
    done: 'We won’t email you about answers. The questions still show them on NaiView, and you can turn these emails back on in your account.',
  },
  follows: {
    ask: 'We email you what’s new in the questions and categories you follow, once a day at most. Emails about your sign-in, your posts and your reports still come.',
    done: 'We won’t email you about what you follow. You still follow the same questions and categories, and you can turn these emails back on in your account.',
  },
  news: {
    ask: 'We email you a monthly newsletter and our transparency report every six months. Emails about your sign-in, your reviews and your reports still come.',
    done: 'We won’t send you NaiView news. Our transparency reports stay on the site, and you can turn news back on in your account.',
  },
};

/** The page a one-click stop link opens (C12 and G01 footers). A link only shows the question; the button changes the choice. */
export function EmailStopPage(props: { topic: EmailTopic; done: boolean; token: string }) {
  const text = STOP_TEXT[props.topic];
  return props.done ? (
    <StatusPage icon="check" tone="teal" title="You won’t get these emails" actions={<LinkButton href="/account#emails" kind="secondary">Email choices</LinkButton>}>
      <p class="sub">{text.done}</p>
    </StatusPage>
  ) : (
    <StatusPage icon="mail" tone="teal" title={`${STOP_TITLE[props.topic]}?`}>
      <p class="sub">{text.ask}</p>
      <form method="post" action={`/emails/stop/${props.token}`}>
        <Button>{STOP_TITLE[props.topic]}</Button>
      </form>
    </StatusPage>
  );
}

/** While a delete waits: the date, and the way back (section 59). Shown on the account and privacy pages. */
export function DeleteWaiting(props: { at: Date; keepNote?: string; csrf: string }) {
  return (
    <Alert tone="warn" title={`Your account will be deleted on ${formatDate(props.at)}`}>
      {props.keepNote ? <p>{props.keepNote}</p> : null}
      <form method="post" action="/account/delete/cancel" class="alert-action">
        <CsrfField token={props.csrf} />
        <Button>Keep my account</Button>
      </form>
    </Alert>
  );
}

/**
 * Confirm it's you (screen Y01, section 58): a fresh code before one risky change. The box names the change, so a
 * code can't be talked out of someone for something else.
 */
export function ConfirmPage(props: {
  about: string;
  detail: string;
  masked: string;
  action: string;
  resendAction: string;
  cancelHref: string;
  button: { label: string; icon: IconName; kind?: 'primary' | 'danger' };
  resendAt: Date;
  error?: string;
  info?: string;
  csrf: string;
  why?: string;
  /** Replaces the closing line, when the code doesn't come from the account's own inbox. */
  note?: string;
}) {
  return (
    <div class="wrap wrap-confirm">
      <div class="stack-sm stack">
        <h1 class="h1">Confirm it’s you</h1>
        <p class="sub">{props.why ?? 'We ask again before anything that takes your data out or deletes it.'}</p>
      </div>
      <Card>
        <div class="confirm-what">
          <span class="confirm-icon">
            <Icon name="lock" size={20} />
          </span>
          <div class="stack-xs stack">
            <span class="p">You’re about to</span>
            <strong class="confirm-title">{props.about}</strong>
            <span class="p">{props.detail}</span>
          </div>
        </div>
        <p class="p" role="status">
          {props.info ?? `We sent a 6-digit code to ${props.masked}. It works for 10 minutes.`}
        </p>
        <form method="post" action={props.action} class="stack" novalidate>
          <CsrfField token={props.csrf} />
          <TextField id="code" label="6-digit code" error={props.error} autocomplete="one-time-code" inputmode="numeric" maxlength={12} pattern="[0-9 ]*" class="code-field" autofocus />
          <Button size="lg" block kind={props.button.kind ?? 'primary'} icon={props.button.icon}>
            {props.button.label}
          </Button>
        </form>
        <form method="post" action={props.resendAction} class="row">
          <CsrfField token={props.csrf} />
          <button type="submit" class="linkish" data-wait-until={String(props.resendAt.getTime())}>
            Resend code
          </button>
          <a href={props.cancelHref}>Cancel</a>
        </form>
      </Card>
      <p class="small">
        {props.note ?? 'Someone using your signed-in browser can’t do this without the code from your inbox. Didn’t ask for it? Cancel, then sign out everywhere else from your account.'}
      </p>
    </div>
  );
}

/** What a locked member sees after signing in (Z03, J10): the reason, their appeal, and the way to their data. */
export function LockedPage(props: { state: LockState | null; csrf: string; sent?: boolean }) {
  const st = props.state;
  const a = st?.appeal ?? null;
  return (
    <div class="wrap wrap-narrow">
      <StatusPage
        icon="lock"
        tone="bad"
        title="Your account is locked"
        actions={
          <>
            {st?.canAppeal ? <LinkButton href="/account/appeal">Appeal</LinkButton> : null}
            <LinkButton href="/account/privacy" kind="secondary">
              Your data
            </LinkButton>
            <form method="post" action="/signout">
              <CsrfField token={props.csrf} />
              <Button kind="ghost">Sign out</Button>
            </form>
          </>
        }
      >
        {props.sent ? (
          <Alert tone="ok" role="status">
            Appeal sent. We’ve emailed you a copy.
          </Alert>
        ) : null}
        <p class="p">
          {st ? `Our Trust team locked it on ${formatDate(st.at)}: ${st.reason}` : 'Our Trust team locked it.'}
        </p>
        <p class="p">You can’t write or change reviews while it is locked. You can still read NaiView, and download or delete your data.</p>
        {!st ? null : st.canAppeal ? (
          <p class="p">Think we got this wrong? You can appeal once, until {formatDate(st.appealBy)}. A trust lead who didn’t lock it decides within 5 working days.</p>
        ) : a && !a.outcome ? (
          <p class="p">
            Your appeal {a.ref} is with a trust lead who didn’t lock your account. You’ll have an answer by {formatDate(a.dueAt)}.
          </p>
        ) : a?.outcome === 'kept' ? (
          <>
            <p class="p">Your appeal {a.ref} was decided on {a.decidedAt ? formatDate(a.decidedAt) : ''}. The decision stands:</p>
            <p class="p pre">{a.answer}</p>
            <p class="small">This was your one appeal, so the decision is final.</p>
          </>
        ) : (
          <p class="p">The 30 days to appeal ended on {formatDate(st.appealBy)}.</p>
        )}
      </StatusPage>
    </div>
  );
}

/** A banned account (B14): why and since when, and its one appeal on the same page. */
export function BannedPage(props: { state: BanState; deletion: { at: Date; keepHref: string } | null; token: string; body: string; errors: FieldError[]; sent: boolean; csrf: string }) {
  const st = props.state;
  const a = st.appeal;
  return (
    <div class="wrap wrap-narrow stack stack-lg">
      <StatusPage icon="lock" tone="bad" title="Your account is banned">
        {props.sent ? (
          <Alert tone="ok" role="status">
            Appeal sent. We’ve emailed you a copy.
          </Alert>
        ) : null}
        <p class="p">{st.at && st.reasonText ? `Two people on our Trust team banned it on ${formatDate(st.at)}, because ${st.reasonText}` : 'Our Trust team banned it.'}</p>
        <p class="p">You can’t sign in or post on NaiView. To get a copy of your data or have it deleted, email privacy@naiview.com. We’ll send a link to this account’s email address to check it’s you.</p>
        {props.deletion ? (
          <p class="p">
            Your account is set to be deleted on {formatDate(props.deletion.at)}
            {a && !a.outcome ? ', or once your appeal is decided if that is later' : ''}. <a href={props.deletion.keepHref}>Keep my account</a>
          </p>
        ) : null}
        {st.canAppeal && st.appealBy ? (
          <p class="p">Think we got this wrong? You can appeal once, until {formatDate(st.appealBy)}. A trust lead who had no part in the ban decides within 5 working days.</p>
        ) : a && !a.outcome ? (
          <p class="p">Your appeal is with a trust lead who had no part in the ban. You’ll have an answer by {formatDate(a.dueAt)}.</p>
        ) : a?.outcome === 'kept' ? (
          <>
            <p class="p">Your appeal was decided on {a.decidedAt ? formatDate(a.decidedAt) : ''}. The decision stands:</p>
            <p class="p pre">{a.answer}</p>
            <p class="small">This was your one appeal, so the decision is final.</p>
          </>
        ) : st.appealBy ? (
          <p class="p">The 30 days to appeal ended on {formatDate(st.appealBy)}.</p>
        ) : null}
        {st.ref ? <p class="small">Decision {st.ref}</p> : null}
      </StatusPage>
      {st.canAppeal ? (
        <form method="post" action={`/account/ban/${props.token}`} class="stack" novalidate>
          <CsrfField token={props.csrf} />
          <ErrorSummary errors={props.errors} />
          <TextArea
            id="body"
            label="What did we get wrong?"
            hint={`Say what happened and add what would help us check. ${LOCK_APPEAL.min} to ${num(LOCK_APPEAL.max)} characters.`}
            value={props.body}
            error={errFor(props.errors, 'body')}
            rows={6}
            maxlength={LOCK_APPEAL.max}
            minChars={LOCK_APPEAL.min}
          />
          <div class="row">
            <Button>Send appeal</Button>
          </div>
        </form>
      ) : null}
    </div>
  );
}

/** One appeal per lock (J10): the reason as the trust lead wrote it, and the person’s answer. */
export function LockAppealPage(props: { state: LockState; body: string; errors: FieldError[]; csrf: string }) {
  return (
    <div class="wrap wrap-narrow stack stack-lg">
      <div>
        <h1 class="h1">Appeal the lock</h1>
        <p class="sub">You can appeal once, until {formatDate(props.state.appealBy)}. A trust lead who didn’t lock your account decides within 5 working days.</p>
      </div>
      <ErrorSummary errors={props.errors} />
      <Card>
        <KeyValue rows={[['Locked', formatDate(props.state.at)], ['Reason', props.state.reason]]} />
      </Card>
      <form method="post" action="/account/appeal" class="stack">
        <CsrfField token={props.csrf} />
        <TextArea
          id="body"
          label="What did we get wrong?"
          hint={`Say what happened and add what would help us check, such as how your company uses the products. ${LOCK_APPEAL.min} to ${num(LOCK_APPEAL.max)} characters.`}
          value={props.body}
          error={errFor(props.errors, 'body')}
          rows={6}
          maxlength={LOCK_APPEAL.max}
          minChars={LOCK_APPEAL.min}
        />
        <div class="row">
          <Button>Send appeal</Button>
          <LinkButton href="/account" kind="ghost">
            Cancel
          </LinkButton>
        </div>
      </form>
    </div>
  );
}

export function NotificationsPage(props: { notes: NoteRow[]; show: NoteKind | null; unread: number; flash?: string; csrf: string }) {
  const tabs: [string, string, boolean][] = [
    ['/account/notifications', 'All', !props.show],
    ['/account/notifications?show=reviews', 'Reviews', props.show === 'reviews'],
    ['/account/notifications?show=account', 'Account', props.show === 'account'],
  ];
  return (
    <div class="wrap wrap-narrow">
      {props.flash ? (
        <Alert tone="ok" role="status">
          {props.flash}
        </Alert>
      ) : null}
      <div class="row row-between">
        <div class="stack stack-sm">
          <h1 class="h1">Notifications</h1>
          <p class="sub">News about your reviews and your account, kept for 6 months. The emails still come.</p>
        </div>
        {props.unread ? (
          <form method="post" action="/account/notifications/read">
            <CsrfField token={props.csrf} />
            <Button kind="secondary" size="sm">
              Mark all as read
            </Button>
          </form>
        ) : null}
      </div>
      <Card label="Your notifications">
        <nav class="auth-tabs" aria-label="Show">
          {tabs.map(([href, label, on]) => (
            <a href={href} aria-current={on ? 'page' : undefined}>
              {label}
            </a>
          ))}
        </nav>
        {props.notes.length ? (
          <ul class="stack">
            {props.notes.map((n) => (
              <li class="row row-between">
                <a href={n.href} class={n.readAt ? 'grow' : 'grow strong'}>
                  {n.text}
                  <span class="small muted"> {formatMoment(n.createdAt)}</span>
                </a>
                {n.readAt ? null : <Chip tone="teal">New</Chip>}
              </li>
            ))}
          </ul>
        ) : (
          <p class="p">Nothing here yet. When a review goes live, a business replies or someone signs in to your account, it shows here.</p>
        )}
      </Card>
    </div>
  );
}
