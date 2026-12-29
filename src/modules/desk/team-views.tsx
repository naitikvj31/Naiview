/** The admin's Team page (A05, O05): who works on the desk, what each role can do, and the changes only an admin makes. */
import { formatDate, formatDayMonth, formatMoment, listText, plural } from '../../platform/text';
import { Alert, Button, Card, Chip, CsrfField, ErrorSummary, errFor, Icon, SelectField, TextField } from '../../views/ui';
import { DESK } from '../reviews';
import { type InviteErrors, type InviteForm, quarterDue, quarterOf, ROLE_NAME, ROLES, STAFF, type StaffRole, type TeamLine } from '../staff';
import { WHO_CAN } from './shell';

const ROLE_HINT: Record<StaffRole, string> = {
  moderator: 'Decides reviews in the queue.',
  senior_moderator: 'Also decides high-risk reviews and appeals.',
  trust_lead: 'Also suspends listings and reads the audit log.',
  support: 'Reads scam reports and help feedback.',
  admin: 'Adds staff and changes roles. Can’t decide reviews.',
  sales: 'Sells plans. Never sees reviews waiting, reports or cases.',
  sales_manager: 'Also sets the target and approves discounts.',
};

const STATE: Record<TeamLine['state'], { label: string; tone: 'ok' | 'warn' | 'bad' | 'neutral' }> = {
  active: { label: 'Active', tone: 'ok' },
  invited: { label: 'Invited', tone: 'warn' },
  suspended: { label: 'Suspended', tone: 'bad' },
  left: { label: 'Left', tone: 'neutral' },
};

const roleList = (roles: StaffRole[]) => roles.map((r) => ROLE_NAME[r]).join(', ');

export interface NewLink {
  name: string;
  email: string;
  url: string;
}

/** Shown once, right after the link is made. Only a keyed hash of it is stored. */
function LinkMade(props: { link: NewLink }) {
  return (
    <Alert tone="ok" role="status" title={`Sign-in link for ${props.link.name}`}>
      <p>
        Send it to them yourself. It works once, for {STAFF.inviteDays} days, and only when they open it signed in as {props.link.email}. You won’t see it
        again.
      </p>
      <label class="visually-hidden" for="f-link">
        Link for {props.link.name}
      </label>
      <input id="f-link" class="input" readonly value={props.link.url} />
    </Alert>
  );
}

function RoleChoices(props: { picked: string[]; error?: string; legend: string }) {
  return (
    <fieldset class="fs choices" id="f-roles" aria-describedby={props.error ? 'e-roles' : undefined}>
      <legend>{props.legend}</legend>
      {ROLES.map((r) => (
        <label class="check">
          <input type="checkbox" name="roles" value={r} checked={props.picked.includes(r)} />
          <span>
            <span class="strong">{ROLE_NAME[r]}</span>
            <br />
            <span class="small">{ROLE_HINT[r]}</span>
          </span>
        </label>
      ))}
      {props.error ? (
        <span class="err" id="e-roles">
          <Icon name="alert" size={14} />
          {props.error}
        </span>
      ) : null}
    </fieldset>
  );
}

export function TeamPage(props: {
  lines: TeamLine[];
  form: InviteForm;
  errors: InviteErrors;
  domain: string;
  csrf: string;
  link?: NewLink;
  done?: string;
  now: Date;
}) {
  const { lines, form, errors } = props;
  const current = lines.filter((l) => l.state !== 'left');
  const left = lines.filter((l) => l.state === 'left');
  const joined = current.filter((l) => l.state === 'active');
  const due = formatDate(quarterDue(props.now));
  return (
    <>
      <div class="desk-head">
        <div>
          <h1 class="h1">Team</h1>
          <p class="sub">Who works on the desk and what each role can do. Every change here is in the audit log.</p>
        </div>
      </div>
      {props.done ? (
        <Alert tone="info" role="status">
          {props.done}
        </Alert>
      ) : null}
      {props.link ? <LinkMade link={props.link} /> : null}
      <ErrorSummary errors={errors} />
      <Card class="stack stack-sm" label="Quarterly access review">
        <h2 class="h3">Quarterly access review</h2>
        <p class="p">
          People confirmed: <span class="strong">{joined.filter((l) => l.confirmed).length} of {joined.length}</span> · due {due}
        </p>
        <p class="small">Open each person and confirm they still need their roles, or change or remove the ones they don’t. Nobody confirms their own access.</p>
      </Card>
      <h2 class="h3">People ({current.length})</h2>
      <div class="tbl-wrap">
        <table class="tbl tbl-cards">
          <thead>
            <tr>
              <th scope="col">Person</th>
              <th scope="col">Roles</th>
              <th scope="col">Passkeys</th>
              <th scope="col">Last sign-in</th>
              <th scope="col">Access review</th>
              <th scope="col">State</th>
              <th scope="col">
                <span class="visually-hidden">Action</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {current.map((l) => (
              <tr>
                <td data-label="Person">
                  <span class="strong">{l.name}</span>
                  <br />
                  <span class="small">{l.email}</span>
                </td>
                <td data-label="Roles">{roleList(l.roles)}</td>
                <td data-label="Passkeys">{l.state === 'invited' ? `${l.passkeys} of ${STAFF.passkeysNeeded}` : l.passkeys < STAFF.passkeysNeeded ? `${l.passkeys}: add another` : l.passkeys}</td>
                <td data-label="Last sign-in">{l.lastSignin ? formatMoment(l.lastSignin) : 'Not yet'}</td>
                <td data-label="Access review">{l.state !== 'active' ? '—' : l.confirmed ? `Done, ${formatDayMonth(l.confirmed.at)}` : `Due ${due}`}</td>
                <td data-label="State">
                  <span>
                    <Chip tone={STATE[l.state].tone}>{STATE[l.state].label}</Chip>
                    {l.state === 'invited' ? (
                      <>
                        <br />
                        <span class="small">{l.inviteUntil ? `Link open until ${formatDate(l.inviteUntil)}` : 'Link expired'}</span>
                      </>
                    ) : null}
                  </span>
                </td>
                <td data-label="Action">
                  <a href={`/team/${l.id}`}>
                    Manage<span class="visually-hidden"> {l.name}</span>
                  </a>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {left.length ? <p class="small">{plural(left.length, 'person', 'people')} left the team: {left.map((l) => l.name).join(', ')}. Add them again to bring them back.</p> : null}
      <div class="desk-grid">
        <Card class="stack stack-md" label="Add person">
          <h2 class="h3">Add person</h2>
          <form method="post" action="/team" class="stack stack-md" novalidate>
            <CsrfField token={props.csrf} />
            <TextField id="name" label="Full name" value={form.name} maxlength={60} autocomplete="off" error={errFor(errors, 'name')} hint="Colleagues see this name on the desk." />
            <TextField id="email" label="Work email" type="email" value={form.email} maxlength={254} autocomplete="off" error={errFor(errors, 'email')} hint={`An @${props.domain} address. They sign in with it.`} />
            <RoleChoices picked={form.roles} error={errFor(errors, 'roles')} legend="Roles" />
            <div>
              <Button icon="plus">Make a sign-in link</Button>
            </div>
          </form>
        </Card>
        <Card class="stack stack-sm" label="Rules that no role can skip">
          <h2 class="h3">Rules that no role can skip</h2>
          <ul class="checklist">
            <li>
              <Icon name="check" size={16} />
              <span>Staff sign in through the company account and add {STAFF.passkeysNeeded} passkeys before the desk opens.</span>
            </li>
            <li>
              <Icon name="check" size={16} />
              <span>No one changes their own roles or removes themselves.</span>
            </li>
            <li>
              <Icon name="check" size={16} />
              <span>Admins manage access but can’t decide reviews.</span>
            </li>
            <li>
              <Icon name="check" size={16} />
              <span>No one holds a sales role and a review or support role at once.</span>
            </li>
            <li>
              <Icon name="check" size={16} />
              <span>A staff account can’t write reviews or own a listing.</span>
            </li>
            <li>
              <Icon name="check" size={16} />
              <span>A desk session ends after {STAFF.idleMinutes} idle minutes or {STAFF.maxHours} hours.</span>
            </li>
          </ul>
        </Card>
      </div>
      <h2 class="h3">Who can do what</h2>
      <div class="tbl-wrap">
        <table class="tbl tbl-cards">
          <thead>
            <tr>
              <th scope="col">Permission</th>
              {ROLES.map((r) => (
                <th scope="col">{ROLE_NAME[r]}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {WHO_CAN.map(([what, who]) => (
              <tr>
                <td data-label="Permission">
                  <span class="strong">{what}</span>
                </td>
                {ROLES.map((r) => (
                  <td data-label={ROLE_NAME[r]}>
                    {who.includes(r) ? (
                      <>
                        <Icon name="check" size={16} />
                        <span class="visually-hidden">Yes</span>
                      </>
                    ) : (
                      <>
                        <span aria-hidden="true">—</span>
                        <span class="visually-hidden">No</span>
                      </>
                    )}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

/** Support cases someone holds, and who could take them when they leave. */
export type HeldCases = { count: number; people: { id: string; name: string }[] };

export function MemberPage(props: { line: TeamLine; you: boolean; picked: string[]; error?: string; csrf: string; link?: NewLink; done?: string; held: HeldCases; now: Date }) {
  const { line: l } = props;
  const gone = l.state === 'left';
  return (
    <>
      <p class="small">
        <a href="/team">Team</a>
      </p>
      <div class="desk-head">
        <div>
          <h1 class="h1">{l.name}</h1>
          <p class="sub">
            {l.email} · <Chip tone={STATE[l.state].tone}>{STATE[l.state].label}</Chip>
          </p>
        </div>
      </div>
      {props.done ? (
        <Alert tone="info" role="status">
          {props.done}
        </Alert>
      ) : null}
      {props.error ? (
        <Alert tone="bad" role="alert">
          {props.error}
        </Alert>
      ) : null}
      {props.link ? <LinkMade link={props.link} /> : null}
      {props.you ? (
        <Alert tone="info">This is you. Another admin changes your access, so no one can give themselves more.</Alert>
      ) : gone ? (
        <Alert tone="info">Left the team. Their sessions, passkeys and links are gone; the audit log keeps what they did. Add them again to bring them back.</Alert>
      ) : (
        <div class="desk-grid">
          <Card class="stack stack-md" label="Roles">
            <h2 class="h3">Roles</h2>
            <form method="post" action={`/team/${l.id}/roles`} class="stack stack-md" novalidate>
              <CsrfField token={props.csrf} />
              <RoleChoices picked={props.picked} legend={`Roles for ${l.name}`} />
              <p class="small">If you take away the role they are working in, they pick another on their next page.</p>
              <div>
                <Button>Save roles</Button>
              </div>
            </form>
          </Card>
          <div class="stack stack-md">
            <Card class="stack stack-sm" label="Access review">
              <h2 class="h3">Access review</h2>
              {l.state !== 'active' ? (
                <p class="p">Reviewed once they join the desk.</p>
              ) : l.confirmed ? (
                <p class="p">
                  Confirmed for {quarterOf(props.now).replace('-', ' ')} by {l.confirmed.by} on {formatDate(l.confirmed.at)}.
                </p>
              ) : (
                <>
                  <p class="p">
                    Due {formatDate(quarterDue(props.now))}. Do they still need {listText(l.roles.map((r) => ROLE_NAME[r]))}? If not, change their roles or remove access.
                  </p>
                  <form method="post" action={`/team/${l.id}/confirm`}>
                    <CsrfField token={props.csrf} />
                    <Button kind="secondary">They still need these roles</Button>
                  </form>
                </>
              )}
            </Card>
            <Card class="stack stack-sm" label="Sign-in">
              <h2 class="h3">Sign-in</h2>
              <p class="p">
                {plural(l.passkeys, 'passkey')} · last sign-in {l.lastSignin ? formatMoment(l.lastSignin) : 'not yet'}
              </p>
              <p class="small">
                {l.state === 'invited'
                  ? 'A new link closes the old one.'
                  : 'For a lost phone or security key: their passkeys and sessions end, and they set up again with the new link.'}
              </p>
              <form method="post" action={`/team/${l.id}/link`}>
                <CsrfField token={props.csrf} />
                <Button kind="secondary" icon="key">
                  {l.state === 'invited' ? 'Make a new link' : 'Reset passkeys'}
                </Button>
              </form>
            </Card>
            <Card class="stack stack-sm" label="Remove access">
              <h2 class="h3">Remove access</h2>
              <p class="small">Every session ends at once. Passkeys and open links go. Reviews they had open go back to the queue within {DESK.claimMinutes} minutes.</p>
              <form method="post" action={`/team/${l.id}/remove`} class="stack stack-sm">
                <CsrfField token={props.csrf} />
                {props.held.count ? (
                  <SelectField
                    id="cases"
                    label={`Their ${plural(props.held.count, 'open support case')} go to`}
                    options={props.held.people.map((p) => [p.id, p.name] as [string, string])}
                    placeholder="Back to the queue"
                    hint="We email whoever takes them."
                  />
                ) : null}
                <label class="check">
                  <input type="checkbox" name="confirm" value="yes" required />
                  <span>Remove {l.name}’s access now</span>
                </label>
                <div>
                  <Button kind="danger" icon="trash">
                    Remove access
                  </Button>
                </div>
              </form>
            </Card>
          </div>
        </div>
      )}
    </>
  );
}
