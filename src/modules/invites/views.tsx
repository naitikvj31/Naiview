/** Review invite pages: boards 28–33 on the needs canvas. */
import type { Child } from 'hono/jsx';
import { mayOpen } from '../../platform/acting';
import type { FieldError } from '../../platform/forms';
import { formatDate, num, plural } from '../../platform/text';
import { StatusPage } from '../../views/errors';
import { Alert, Button, Card, Checkbox, Chip, CsrfField, errFor, ErrorSummary, Icon, type IconName, LinkButton, LogoTile, SelectField, Stat, TextField, type Tone } from '../../views/ui';
import { PLANS, type PlanId } from '../billing';
import type { ListingRow } from '../catalog';
import { INVITE, MSG } from './domain';
import type { Check, LinkView } from './service';

const STATUS: Record<LinkView['status'], [string, Tone]> = {
  sent: ['Sent', 'neutral'],
  opened: ['Opened', 'blue'],
  open: ['Sent', 'neutral'],
  used: ['Used', 'ok'],
  ended: ['Ended', 'neutral'],
  cancelled: ['Cancelled', 'bad'],
};

const DAYS: [string, string][] = [30, 21, 14, 7, 3, 1].map((d) => [String(d), plural(d, 'day')]);

export interface OneForm {
  firstName: string;
  email: string;
  days: string;
  consent: boolean;
}

function Bullets(props: { items: string[] }) {
  return (
    <div class="prose small-list">
      <ul>
        {props.items.map((t) => (
          <li>{t}</li>
        ))}
      </ul>
    </div>
  );
}

const share = (part: number, all: number) => (all ? `${Math.round((part / all) * 100)}% of sent` : 'none sent yet');

function Back(props: { href: string; children: Child }) {
  return (
    <a href={props.href} class="small">
      ← {props.children}
    </a>
  );
}

export function InvitesPage(props: {
  listing: ListingRow;
  canEdit: boolean;
  links: LinkView[];
  stats: { sent: number; opened: number; used: number; ended: number };
  use: { left: number; next: Date; limit: number; plan: PlanId };
  /** What stops new invites now, and until when: a review ring's pause (O04) or a closed collection (G17). */
  stop: { kind: 'closed' | 'paused'; until: Date } | null;
  form: OneForm;
  errors: FieldError[];
  refused?: string;
  fileError?: string;
  flash?: string;
  csrf: string;
}) {
  const { listing: l, stats: s, form: f, errors: e } = props;
  const base = `/business/listings/${l.slug}/invites`;
  return (
    <div class="wrap">
      <div class="stack stack-sm">
        <Back href={`/business/listings/${l.slug}`}>{l.name} dashboard</Back>
        <h1 class="h1">Invite customers</h1>
        <p class="sub">Give us your customers’ emails. NaiView sends each one a link that works once, from its own address. Reviews that come from it show “Invited by the business”.</p>
        {mayOpen(`/business/listings/${l.slug}/print`) ? (
        <>
        <p class="small">
          Meeting customers in person? <a href={`/business/listings/${l.slug}/print`}>Print a QR code</a> for packaging, your counter or invoices, or make a{' '}
          <a href={`/business/listings/${l.slug}/review-links`}>review link</a> that counts opens and reviews.
        </p>
        <p class="small">
          Write your own <a href={`${base}/message`}>message and reminder</a> for the emails.
        </p>
        </>
        ) : (
          <p class="small">The emails use {l.companyName}’s own message.</p>
        )}
      </div>
      {props.flash ? (
        <Alert tone="ok" role="status">
          {props.flash}
        </Alert>
      ) : null}
      {props.refused ? (
        <Alert tone="bad" role="alert">
          {props.refused}
        </Alert>
      ) : props.stop ? (
        <Alert tone="warn" title={props.stop.kind === 'closed' ? 'Review collection is closed' : 'Review invites are paused'}>
          {MSG[props.stop.kind](formatDate(props.stop.until))}
        </Alert>
      ) : null}
      <Alert tone="info">
        {PLANS[props.use.plan].name} plan: {num(props.use.limit)} invites a month. <strong>{num(props.use.left)} left</strong> until {formatDate(props.use.next)}.
      </Alert>
      <div class="cards cards-stats">
        <Stat label="Invites sent" value={s.sent} note="last 30 days" />
        <Stat label="Opened" value={s.opened} note={share(s.opened, s.sent)} />
        <Stat label="Reviews written" value={s.used} note={share(s.used, s.sent)} />
        <Stat label="Ended unused" value={s.ended} note="you can send a new one" />
      </div>
      {props.canEdit ? (
        <div class="cards">
          <Card label="Invite one customer">
            <div class="stack stack-xs">
              <h2 class="h2">Invite one customer</h2>
              <p class="p">One link for one person. It works once, then stops.</p>
            </div>
            <ErrorSummary errors={e} />
            <form method="post" action={base} class="stack" novalidate>
              <CsrfField token={props.csrf} />
              <TextField id="first_name" label="First name" hint="Used in the email: “Hi Riya”." value={f.firstName} error={errFor(e, 'first_name')} maxlength={40} autocomplete="off" />
              <TextField
                id="email"
                label="Email"
                type="email"
                hint="The link is tied to this email. Anyone else who opens it reviews as themselves, and it doesn’t count as invited."
                value={f.email}
                error={errFor(e, 'email')}
                maxlength={254}
                inputmode="email"
                autocomplete="off"
              />
              <SelectField id="days" label="Link works for" hint="1 to 30 days." options={DAYS} value={f.days} error={errFor(e, 'days')} />
              <Checkbox id="consent" label={`This person bought or used ${l.name}, and agreed to hear from us`} checked={f.consent} error={errFor(e, 'consent')} />
              <div class="row">
                <Button icon="mail">Send invite</Button>
                <Button kind="secondary" formaction={`${base}/test`}>
                  Send me a test
                </Button>
              </div>
            </form>
          </Card>
          <Card label="Invite many at once">
            <div class="stack stack-xs">
              <h2 class="h2">Invite many at once</h2>
              <p class="p">A CSV file with a first name and an email on each row. Up to {num(INVITE.rowsMax)} rows.</p>
            </div>
            <form method="post" action={`${base}/check`} class="stack form-fill" enctype="multipart/form-data" novalidate>
              <CsrfField token={props.csrf} />
              <div class="field">
                <label for="f-file">CSV file</label>
                <input
                  id="f-file"
                  name="file"
                  type="file"
                  class="input"
                  accept=".csv,text/csv"
                  aria-invalid={props.fileError ? 'true' : undefined}
                  aria-describedby={props.fileError ? 'e-file' : undefined}
                />
                {props.fileError ? (
                  <span class="err" id="e-file">
                    <Icon name="alert" size={14} />
                    {props.fileError}
                  </span>
                ) : null}
              </div>
              <a href="/invites-template.csv" download class="strong">
                Download a template
              </a>
              <Bullets
                items={[
                  'Nothing is sent until you see the check.',
                  'Skipped: anyone with an open invite, anyone who had 2 invites in the last 30 days, or who asked for no invites.',
                  'Invite everyone on the list, or a random sample. Picking only happy customers is review gating, and it’s banned.',
                ]}
              />
              <div class="row">
                <Button icon="upload">Check the file</Button>
              </div>
            </form>
          </Card>
        </div>
      ) : (
        <Alert tone="info">Your role can see invites but not send them. An owner, admin or editor can.</Alert>
      )}
      <Card label="Your invites">
        <h2 class="h2">Your invites</h2>
        {props.links.length === 0 ? (
          <p class="p">No invites yet. The first one you send shows here.</p>
        ) : (
          <>
          <div class="tbl-wrap invite-table">
            <table class="tbl">
              <thead>
                <tr>
                  <th>Customer</th>
                  <th>Sent</th>
                  <th>Ends</th>
                  <th>Status</th>
                  <th class="num">
                    <span class="visually-hidden">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {props.links.map((k) => {
                  const [label, tone] = STATUS[k.status];
                  return (
                    <tr>
                      <td>
                        <span class="strong">{k.firstName}</span>
                        <div class="small">{k.email}</div>
                      </td>
                      <td class="nowrap">{formatDate(k.createdAt)}</td>
                      <td class="nowrap">{k.status === 'cancelled' ? '—' : formatDate(k.expiresAt)}</td>
                      <td>
                        <Chip tone={tone}>{label}</Chip>
                      </td>
                      <td class="num">{props.canEdit ? <Actions link={k} base={base} size="sm" csrf={props.csrf} /> : null}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <ul class="invite-list">
            {props.links.map((k) => {
              const [label, tone] = STATUS[k.status];
              return (
                <li>
                  <div class="row row-between row-top">
                    <div class="stack stack-xs">
                      <span class="strong">{k.firstName}</span>
                      <span class="small">{k.email}</span>
                    </div>
                    <Chip tone={tone}>{label}</Chip>
                  </div>
                  <span class="small">
                    Sent {formatDate(k.createdAt)}
                    {k.status === 'cancelled' ? '' : ` · ends ${formatDate(k.expiresAt)}`}
                  </span>
                  {props.canEdit ? <Actions link={k} base={base} csrf={props.csrf} /> : null}
                </li>
              );
            })}
          </ul>
          </>
        )}
        <p class="small">You see Sent, Opened, Used or Ended, never the stars. One reminder goes {INVITE.remindAfterDays} days after the invite to anyone who hasn’t opened it.</p>
      </Card>
      <Card label="How invite links stay safe">
        <h2 class="h2">How invite links stay safe</h2>
        <Bullets
          items={[
            'Each link carries a random code. NaiView keeps only a hash of it.',
            'It works once, for one customer and one product.',
            'It never signs anyone in. The customer signs in with an emailed code, like everyone else.',
            'Nobody gets more than 2 invite emails in 30 days, from all businesses together.',
            'Every email has a one-tap way to stop invites from every business.',
          ]}
        />
      </Card>
    </div>
  );
}

/** Resend and Cancel for a link that still works. */
function Actions(props: { link: LinkView; base: string; size?: 'sm'; csrf: string }) {
  const k = props.link;
  if (k.status !== 'sent' && k.status !== 'opened') return null;
  return (
    <div class="row row-sm row-end invite-actions">
      {k.resendsLeft > 0 ? (
        <form method="post" action={`${props.base}/${k.id}/resend`}>
          <CsrfField token={props.csrf} />
          <Button kind="secondary" size={props.size}>{`Resend (${k.resendsLeft} left)`}</Button>
        </form>
      ) : null}
      <form method="post" action={`${props.base}/${k.id}/cancel`}>
        <CsrfField token={props.csrf} />
        <Button kind="secondary" size={props.size} class="btn-text-bad">
          Cancel
        </Button>
      </form>
    </div>
  );
}

const SHOWN_PROBLEMS = 20;

export function CheckPage(props: { listing: ListingRow; check: Check; errors: FieldError[]; refused?: string; csrf: string }) {
  const { listing: l, check: k } = props;
  const base = `/business/listings/${l.slug}/invites`;
  const notInvited = k.stopped + k.full + k.open + k.duplicates;
  const going = Math.min(k.ready, k.left);
  const why = [
    k.duplicates ? `${num(k.duplicates)} twice in the file` : '',
    k.stopped ? `${num(k.stopped)} asked for no invites` : '',
    k.open ? `${num(k.open)} ${k.open === 1 ? 'has' : 'have'} an open invite` : '',
    k.full ? `${num(k.full)} had 2 invites in 30 days` : '',
  ].filter(Boolean);
  const more = Math.max(0, k.problems.length - SHOWN_PROBLEMS);
  const first = k.sample?.firstName ?? 'Riya';
  return (
    <div class="wrap">
      <div class="stack stack-sm">
        <Back href={base}>Invite customers</Back>
        <h1 class="h1">Check and send</h1>
        <p class="sub">
          {k.fileName} · {plural(k.rows, 'row')}
        </p>
      </div>
      {k.problems.length ? (
        <Alert tone="bad" title={`${plural(k.problems.length, 'row')} need${k.problems.length === 1 ? 's' : ''} fixing. Fix them in your file and check it again, or send without them.`}>
          <ul>
            {k.problems.slice(0, SHOWN_PROBLEMS).map((p) => (
              <li>
                Row {p.row}: {p.message}
              </li>
            ))}
            {more ? <li>And {num(more)} more.</li> : null}
          </ul>
        </Alert>
      ) : null}
      <div class="cards cards-stats">
        <Stat label="Rows in file" value={k.rows} note="header row not counted" />
        <Stat label="Need fixing" value={k.problems.length} note={k.problems.length ? 'see above' : 'none'} />
        <Stat label="Not invited" value={notInvited} note={why.join(', ') || 'none'} />
        <Stat label="Will be invited" value={going} note={`uses ${num(going)} of ${num(k.left)} left this month`} />
      </div>
      {k.ready > k.left && k.left > 0 ? (
        <Alert tone="warn">
          Your plan has {num(k.left)} invites left this month, and this file has {plural(k.ready, 'person', 'people')}. We’ll invite a random {num(k.left)} of them, so the sample stays fair. The
          rest can go after {formatDate(k.next)}.
        </Alert>
      ) : null}
      <Card label="What they get">
        <div class="stack stack-xs">
          <h2 class="h2">What they get</h2>
          <p class="p">The same words for everyone. One reminder after {INVITE.remindAfterDays} days if they haven’t opened it.</p>
        </div>
        <div class="preview stack" aria-label="Email preview">
          <div class="stack stack-xs">
            <span class="strong">NaiView for {l.companyName}</span>
            {k.sample ? <span class="small">to {k.sample.email}</span> : null}
          </div>
          <p class="h3">How’s {l.name} working for you?</p>
          <p class="p">
            Hi {first}, {l.companyName} asked us to invite you to review {l.name}. Tell other buyers what works and what doesn’t. It takes about 5 minutes.
          </p>
          <span class="btn btn-primary preview-btn">Write your review</span>
          <p class="small">
            The link is yours alone and works until {formatDate(k.expires)}. {l.companyName} can’t see or change your review before it’s published.
          </p>
          <p class="small">{l.companyName} asked NaiView to send this · Stop review invites</p>
        </div>
      </Card>
      <Card label="Before you send">
        <h2 class="h2">Before you send</h2>
        {props.refused ? (
          <Alert tone="bad" role="alert">
            {props.refused}
          </Alert>
        ) : null}
        <ErrorSummary errors={props.errors} />
        <form method="post" action={`${base}/check/${k.id}/send`} class="stack" novalidate>
          <CsrfField token={props.csrf} />
          <Checkbox id="bought" label={`These people bought or used ${l.name}`} error={errFor(props.errors, 'bought')} />
          <Checkbox
            id="everyone"
            label="We’re inviting everyone in this file, not only happy customers"
            hint="Choosing only happy customers is review gating. It breaks NaiView’s rules and consumer law."
            error={errFor(props.errors, 'everyone')}
          />
          <Checkbox id="permission" label="We have permission to email them about our service" error={errFor(props.errors, 'permission')} />
          <Checkbox id="no_reward" label="We’re not offering anything in return for a review" error={errFor(props.errors, 'no_reward')} />
          <div class="row row-between">
            <LinkButton href={base} kind="secondary">
              Back
            </LinkButton>
            {going > 0 ? <Button icon="mail">{`Send ${plural(going, 'invite')}`}</Button> : null}
          </div>
        </form>
      </Card>
    </div>
  );
}

// ---- The customer's side ----------------------------------------------------------------------------------

export function LinkPage(props: { listing: ListingRow; masked: string; expires: Date; test: boolean; signedIn: boolean; code: string; error?: string; csrf: string }) {
  const { listing: l } = props;
  return (
    <div class="wrap wrap-confirm">
      <Card label="Your review invite">
        <div class="row">
          <LogoTile name={l.name} color={l.logoColor} logo={l.logo} />
          <h1 class="h2-lg grow">
            {l.companyName} asked for your review of {l.name}
          </h1>
        </div>
        <p class="p">
          This link is for {props.masked}. It works once and ends on {formatDate(props.expires)}.
        </p>
        <div class="chips">
          <Chip tone="blue">Invited by the business</Chip>
          <Chip icon="clock">About 5 minutes</Chip>
        </div>
        <Bullets
          items={[
            `${l.companyName} never sees your stars before your review is published.`,
            'Your email and any proof stay private.',
            'Your review shows “Invited by the business”, so buyers know you were asked.',
          ]}
        />
        {props.test ? (
          <Alert tone="warn">This is a test link. It shows what your customers see, and it can’t start a review.</Alert>
        ) : (
          <>
            {props.error ? (
              <Alert tone="bad" role="alert">
                {props.error}
              </Alert>
            ) : null}
            <form method="post" action={`/r/${props.code}/start`}>
              <CsrfField token={props.csrf} />
              <Button size="lg" block iconRight="arrow">
                Start my review
              </Button>
            </form>
            <p class="small">{props.signedIn ? 'This link never signs anyone in on its own.' : `First we send a 6-digit code to ${props.masked}. This link never signs anyone in on its own.`}</p>
            <form method="post" action={`/r/${props.code}/not-mine`}>
              <CsrfField token={props.csrf} />
              <button type="submit" class="linkish">
                This isn’t my link
              </button>
            </form>
          </>
        )}
      </Card>
    </div>
  );
}

/** Every other state a link can be in: one message, a way on. */
export interface LinkStateProps {
  icon: IconName;
  tone?: 'bad' | 'warn' | 'teal';
  title: string;
  text: string;
  actions: Child;
}

export function LinkState(props: LinkStateProps) {
  return (
    <StatusPage icon={props.icon} tone={props.tone} title={props.title} actions={props.actions}>
      <p class="sub">{props.text}</p>
    </StatusPage>
  );
}

export function StopPage(props: { token: string; done: boolean }) {
  return props.done ? (
    <LinkState icon="check" tone="teal" title="Review invites stopped" text="No business can send you one through NaiView now. Nothing else changes." actions={<LinkButton href="/">Go to NaiView</LinkButton>} />
  ) : (
    <LinkState
      icon="mail"
      tone="teal"
      title="Stop review invites?"
      text="No business will be able to send you a review invite through NaiView. You can still write reviews on your own."
      actions={
        <form method="post" action={`/invites/stop/${props.token}`}>
          <Button>Stop review invites</Button>
        </form>
      }
    />
  );
}

/** Board 33: review invites in your account. The button in E06 opens this. */
export function AccountInvitesPage(props: { stoppedOn: Date | null; csrf: string }) {
  const off = props.stoppedOn !== null;
  const back = (
    <LinkButton href="/account#emails" kind="secondary">
      Back to your account
    </LinkButton>
  );
  return (
    <LinkState
      icon="mail"
      tone="teal"
      title={off ? 'Review invites are off' : 'Review invites are on'}
      text={
        off
          ? `You stopped them on ${formatDate(props.stoppedOn!)}. No business can send you one through NaiView.`
          : `A business can invite you to review a product you bought from it. Nobody gets more than ${INVITE.perPersonIn30Days} invite emails in 30 days, and each one has a link to stop them.`
      }
      actions={
        <>
          <form method="post" action="/account/invites">
            <CsrfField token={props.csrf} />
            <input type="hidden" name="invites" value={off ? 'on' : 'off'} />
            <Button kind={off ? 'primary' : 'secondary'}>{off ? 'Turn invites back on' : 'Stop review invites'}</Button>
          </form>
          {back}
        </>
      }
    />
  );
}
