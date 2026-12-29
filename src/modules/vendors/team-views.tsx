/** Screen S11, team part: the business's people, invites and join requests, one person's page, the invite and handover links. */
import type { FieldError } from '../../platform/forms';
import { formatDate, formatMoment } from '../../platform/text';
import { Alert, Button, Card, Chip, Crumbs, CsrfField, ErrorSummary, errFor, LinkButton, RadioList, SelectField, TextField } from '../../views/ui';
import { PLANS } from '../billing';
import { GIVEN_ROLES, type GivenRole, ROLE_HELP, ROLE_NAMES, ROLE_TABLE, TEAM, type TeamInviteForm, type VendorRole } from './domain';
import type { HandoverLanding, InviteLanding, TeamView } from './team';

const ROLE_OPTIONS: [string, string][] = GIVEN_ROLES.map((r) => [r, ROLE_NAMES[r]]);
const ROLE_CHOICES: [string, string][] = GIVEN_ROLES.map((r) => [r, `${ROLE_NAMES[r]}: ${ROLE_HELP[r].toLowerCase()}`]);

function RoleTable() {
  const roles: VendorRole[] = ['owner', 'admin', 'editor', 'analyst', 'billing'];
  return (
    <div class="tbl-wrap">
      <table class="tbl">
        <thead>
          <tr>
            <th scope="col">Can</th>
            {roles.map((r) => (
              <th scope="col">{ROLE_NAMES[r]}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {ROLE_TABLE.map(([what, who]) => (
            <tr>
              <th scope="row">{what}</th>
              {roles.map((r) => (
                <td>{who.includes(r) ? 'Yes' : <span aria-label="No">—</span>}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function TeamPage(props: {
  vendor: { id: string; name: string; domain: string };
  me: { id: string; role: VendorRole };
  canManage: boolean;
  view: TeamView;
  form: TeamInviteForm;
  errors: FieldError[];
  flash?: string;
  refused?: string;
  csrf: string;
}) {
  const { vendor: v, view, form: f, errors: e } = props;
  const base = `/business/team/${v.id}`;
  const h = view.handover;
  return (
    <div class="wrap">
      <Crumbs items={[{ name: 'Your listings', href: '/business' }, { name: 'Team' }]} />
      <div class="stack stack-sm">
        <h1 class="h1">Team</h1>
        <p class="sub">
          People at {v.name} who use this business account. Everyone signs in with a work email at {v.domain}.
        </p>
        <p class="small">
          {view.seatsUsed} of {view.seats} places used, people and open invites together.
        </p>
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
      ) : null}
      {h ? (
        <Card label="Handover waiting">
          <h2 class="h2">Handover waiting</h2>
          <p class="p">
            {h.to === props.me.id
              ? `${h.fromName} offered you ownership of ${v.name}. Open the link in your email to accept it by ${formatDate(h.expiresAt)}.`
              : `${h.toName} becomes the owner of ${v.name} if they accept by ${formatDate(h.expiresAt)}. Nothing changes until then.`}
          </p>
          {props.me.role === 'owner' ? (
            <form method="post" action={`${base}/offer/cancel`}>
              <CsrfField token={props.csrf} />
              <Button size="sm" kind="secondary">
                Cancel the handover
              </Button>
            </form>
          ) : null}
        </Card>
      ) : null}
      {props.canManage && view.requests.length ? (
        <Card label="Asking to join">
          <h2 class="h2">Asking to join ({view.requests.length})</h2>
          <p class="p">They signed in with a work email at {v.domain}. Choose a role to let them in, or turn the request down.</p>
          <ul class="team-list stack">
            {view.requests.map((r) => (
              <li>
                <form method="post" action={`${base}/requests/${r.id}/approve`} class="stack stack-sm">
                  <CsrfField token={props.csrf} />
                  <span>
                    <span class="strong">{r.name}</span> · {r.local}@ · <span class="small">asked {formatDate(r.at)}</span>
                  </span>
                  <SelectField id={`role-${r.id}`} name="role" label={`Role for ${r.name}`} options={ROLE_OPTIONS} value="editor" />
                  <div class="row">
                    <Button size="sm">Let {r.name} in</Button>
                    <Button size="sm" kind="secondary" formaction={`${base}/requests/${r.id}/decline`}>
                      Turn down
                    </Button>
                  </div>
                </form>
              </li>
            ))}
          </ul>
        </Card>
      ) : null}
      {props.canManage ? (
        <Card label="Invite a teammate">
          <div class="stack stack-xs">
            <h2 class="h2">Invite a teammate</h2>
            <p class="p">We email them a link that works once, for {TEAM.inviteDays} days, and only for that address.</p>
          </div>
          <ErrorSummary errors={e} />
          <form method="post" action={`${base}/invite`} class="stack" novalidate>
            <CsrfField token={props.csrf} />
            <TextField id="first_name" label="First name" hint="Used in the email: “Hi Priya”." value={f.firstName} error={errFor(e, 'first_name')} maxlength={40} autocomplete="off" />
            <TextField id="email" label="Work email" type="email" hint={`At ${v.domain}.`} value={f.email} error={errFor(e, 'email')} maxlength={254} inputmode="email" autocomplete="off" />
            <RadioList id="role" legend="Role" options={ROLE_CHOICES} value={f.role} error={errFor(e, 'role')} />
            <div class="row">
              <Button icon="mail">Send invite</Button>
            </div>
          </form>
        </Card>
      ) : (
        <Alert tone="info">Only the owner and admins can add or remove people.</Alert>
      )}
      <section class="stack stack-sm" aria-label="People">
        <h2 class="h2">People ({view.members.length})</h2>
        <div class="tbl-wrap">
          <table class="tbl tbl-cards">
            <thead>
              <tr>
                <th scope="col">Person</th>
                <th scope="col">Role</th>
                <th scope="col">Last active</th>
                <th scope="col">
                  <span class="visually-hidden">Action</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {view.members.map((m) => (
                <tr>
                  <td data-label="Person">
                    <span class="strong">{m.name}</span>
                    <br />
                    <span class="small">{m.local}@</span>
                  </td>
                  <td data-label="Role">
                    <Chip tone={m.role === 'owner' ? 'teal' : 'neutral'}>{ROLE_NAMES[m.role]}</Chip>
                  </td>
                  <td data-label="Last active">{m.lastSeenAt ? formatMoment(m.lastSeenAt) : 'Not yet'}</td>
                  <td data-label="Action">
                    <a href={`${base}/people/${m.id}`}>
                      {props.canManage && m.role !== 'owner' ? 'Manage' : 'View'}
                      <span class="visually-hidden"> {m.name}</span>
                    </a>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
      {view.invites.length ? (
        <Card label="Invites waiting">
          <h2 class="h2">Invites waiting ({view.invites.length})</h2>
          <ul class="team-list stack stack-sm">
            {view.invites.map((i) => (
              <li class="row row-between">
                <span>
                  <span class="strong">{i.firstName}</span> · {i.local}@ · {ROLE_NAMES[i.role]} · <span class="small">works until {formatDate(i.expiresAt)}</span>
                </span>
                {props.canManage ? (
                  <form method="post" action={`${base}/invites/${i.id}/cancel`}>
                    <CsrfField token={props.csrf} />
                    <Button size="sm" kind="secondary">
                      Cancel<span class="visually-hidden"> the invite to {i.firstName}</span>
                    </Button>
                  </form>
                ) : null}
              </li>
            ))}
          </ul>
        </Card>
      ) : null}
      <Card label="Plan and billing">
        <h2 class="h2">Plan and billing</h2>
        <p class="p">
          {v.name} is on the {PLANS[view.plan].name} plan: {view.seats} team places. {props.me.role === 'owner' || props.me.role === 'billing' ? 'Change it, and find invoices, on the billing page.' : 'The owner and the Billing role manage it.'}
        </p>
        {props.me.role === 'owner' || props.me.role === 'billing' ? (
          <div>
            <LinkButton href={`/business/billing/${v.id}`} kind="secondary" icon="file">
              Billing and invoices
            </LinkButton>
          </div>
        ) : null}
      </Card>
      <Card label="Company security">
        <h2 class="h2">Company security</h2>
        <p class="p">Company domains, a second step for everyone and how long people stay signed in.</p>
        <div>
          <LinkButton href={`/business/security/${v.id}`} kind="secondary" icon="lock">
            Company security
          </LinkButton>
        </div>
      </Card>
      <Card label="Support access">
        <h2 class="h2">Support access</h2>
        <p class="p">NaiView support can’t see {v.name}’s account unless an owner allows it, for a set time, and every page they open is listed.</p>
        <div>
          <LinkButton href={`/business/support-access/${v.id}`} kind="secondary" icon="shield">
            Support access
          </LinkButton>
        </div>
      </Card>
      <Card label="Agencies">
        <h2 class="h2">Agencies</h2>
        <p class="p">Let a marketing agency send invites, reply to reviews or read reports for {v.name}. It doesn’t use a place on your team.</p>
        <div>
          <LinkButton href={`/business/agencies/${v.id}`} kind="secondary" icon="users">
            Agency access
          </LinkButton>
        </div>
      </Card>
      <section class="stack stack-sm" aria-label="What each role can do">
        <h2 class="h2">What each role can do</h2>
        <RoleTable />
        <p class="small">To hand {v.name} to a new owner, open an admin’s name and choose Make them the owner.</p>
      </section>
    </div>
  );
}

export function TeamPersonPage(props: {
  vendor: { id: string; name: string };
  person: { id: string; name: string; local: string; role: VendorRole; since: Date; lastSeenAt: Date | null };
  canChange: boolean;
  /** The viewer owns the business and this is someone else. */
  isOwner: boolean;
  error?: string;
  csrf: string;
}) {
  const { vendor: v, person: p } = props;
  const base = `/business/team/${v.id}`;
  return (
    <div class="wrap">
      <Crumbs items={[{ name: 'Your listings', href: '/business' }, { name: 'Team', href: base }, { name: p.name }]} />
      <div class="stack stack-sm">
        <h1 class="h1">{p.name}</h1>
        <p class="sub">
          {p.local}@ · {ROLE_NAMES[p.role]} at {v.name} since {formatDate(p.since)} · {p.lastSeenAt ? `last active ${formatMoment(p.lastSeenAt)}` : 'not active yet'}
        </p>
      </div>
      {props.error ? (
        <Alert tone="bad" role="alert">
          {props.error}
        </Alert>
      ) : null}
      {props.canChange ? (
        <>
          <Card label="Role">
            <form method="post" action={`${base}/people/${p.id}/role`} class="stack">
              <CsrfField token={props.csrf} />
              <RadioList id="role" legend="Role" options={ROLE_CHOICES} value={p.role} />
              <div class="row">
                <Button>Change role</Button>
              </div>
            </form>
          </Card>
          <Card label="Remove from the team">
            <h2 class="h2">Remove from the team</h2>
            <p class="p">
              {p.name} loses access to {v.name} at once and gets an email. Their own NaiView account and reviews stay.
            </p>
            <form method="post" action={`${base}/people/${p.id}/remove`}>
              <CsrfField token={props.csrf} />
              <Button kind="danger">Remove {p.name}</Button>
            </form>
          </Card>
        </>
      ) : (
        <Alert tone="info">{p.role === 'owner' ? 'The owner’s place can’t be changed here.' : 'Only the owner and admins can change roles. Nobody changes their own.'}</Alert>
      )}
      {props.isOwner && p.role !== 'owner' ? (
        <Card label="Hand the business over">
          <h2 class="h2">Hand the business over</h2>
          {p.role === 'admin' ? (
            <>
              <p class="p">
                {p.name} becomes the owner of {v.name}, and you become an admin. We email you a code to confirm, then they get a link to accept. Nothing changes until they do.
              </p>
              <form method="post" action={`${base}/people/${p.id}/owner`}>
                <CsrfField token={props.csrf} />
                <Button kind="secondary">Make {p.name} the owner</Button>
              </form>
            </>
          ) : (
            <p class="p">Only an admin can become the owner. Make {p.name} an admin first.</p>
          )}
        </Card>
      ) : null}
      <LinkButton href={base} kind="secondary">
        Back to the team
      </LinkButton>
    </div>
  );
}

/** More than one business: pick which team. */
export function TeamChooser(props: { teams: { id: string; name: string; domain: string }[]; page?: 'security' | 'agencies' }) {
  const [title, open] = props.page === 'security' ? ['Company security', 'Open security'] : props.page === 'agencies' ? ['Agencies', 'Open agencies'] : ['Your teams', 'Open team'];
  return (
    <div class="wrap">
      <h1 class="h1">{title}</h1>
      <div class="cards">
        {props.teams.map((t) => (
          <Card>
            <span class="strong">{t.name}</span>
            <span class="small">{t.domain}</span>
            <LinkButton href={`/business/${props.page ?? 'team'}/${t.id}`} size="sm">
              {open}
              <span class="visually-hidden"> {t.name}</span>
            </LinkButton>
          </Card>
        ))}
      </div>
    </div>
  );
}

const ENDED: Record<Exclude<InviteLanding['state'], 'open'>, (i: InviteLanding) => string> = {
  used: () => 'This invite was already used. If it was you, open your business account.',
  expired: (i) => `This invite ended on ${formatDate(i.expiresAt)}. Ask ${i.business} for a new one.`,
  cancelled: (i) => `${i.business} cancelled this invite. Ask them for a new one if you still need access.`,
};

/** The invited person's page. Joining takes a press of the button, so a mail scanner opening the link changes nothing. */
export function JoinPage(props: { invite: InviteLanding; signedIn: boolean; forYou: boolean; next: string; csrf: string }) {
  const i = props.invite;
  const role = ROLE_NAMES[i.role as GivenRole];
  return (
    <div class="wrap wrap-narrow">
      <Card>
        <div class="stack">
          <h1 class="h1">Join {i.business}</h1>
          {i.state !== 'open' ? (
            <>
              <Alert tone="warn">{ENDED[i.state](i)}</Alert>
              <LinkButton href="/business">Open your business account</LinkButton>
            </>
          ) : !props.signedIn ? (
            <>
              <p class="p">
                Hi {i.firstName}, you’re invited to the {i.business} team on NaiView as {role}. Sign in with {i.masked} to accept. The invite works until {formatDate(i.expiresAt)}.
              </p>
              <LinkButton href={`/signin?as=business&next=${encodeURIComponent(props.next)}`}>Sign in to accept</LinkButton>
            </>
          ) : !props.forYou ? (
            <>
              <Alert tone="warn">This invite is for {i.masked}. Sign out, then sign in with that email to accept it.</Alert>
              <LinkButton href="/account" kind="secondary">
                Your account
              </LinkButton>
            </>
          ) : (
            <form method="post" action={props.next} class="stack">
              <CsrfField token={props.csrf} />
              <p class="p">
                Hi {i.firstName}, you’re invited to the {i.business} team as {role}: {ROLE_HELP[i.role as GivenRole].toLowerCase()}.
              </p>
              <div class="row">
                <Button>Join {i.business}</Button>
              </div>
            </form>
          )}
        </div>
      </Card>
    </div>
  );
}

const OFFER_ENDED: Record<Exclude<HandoverLanding['state'], 'open'>, (o: HandoverLanding) => string> = {
  used: () => 'This offer was already accepted.',
  expired: (o) => `This offer ended on ${formatDate(o.expiresAt)}. Ask ${o.fromName} to send a new one.`,
  cancelled: (o) => `This offer no longer stands. Ask ${o.fromName} if you still need it.`,
};

/** The admin's page. Accepting takes a press of the button, so a mail scanner opening the link changes nothing. */
export function HandoverPage(props: { offer: HandoverLanding; signedIn: boolean; forYou: boolean; next: string; csrf: string }) {
  const o = props.offer;
  return (
    <div class="wrap wrap-narrow">
      <Card>
        <div class="stack">
          <h1 class="h1">Become the owner of {o.business}</h1>
          {o.state !== 'open' ? (
            <>
              <Alert tone="warn">{OFFER_ENDED[o.state](o)}</Alert>
              <LinkButton href="/business">Open your business account</LinkButton>
            </>
          ) : !props.signedIn ? (
            <>
              <p class="p">
                {o.fromName} wants to make you the owner of {o.business}. Sign in with your work email to accept. The offer ends on {formatDate(o.expiresAt)}.
              </p>
              <LinkButton href={`/signin?as=business&next=${encodeURIComponent(props.next)}`}>Sign in to accept</LinkButton>
            </>
          ) : !props.forYou ? (
            <>
              <Alert tone="warn">This offer is for someone else on the {o.business} team. Only they can accept it.</Alert>
              <LinkButton href="/account" kind="secondary">
                Your account
              </LinkButton>
            </>
          ) : (
            <form method="post" action={props.next} class="stack">
              <CsrfField token={props.csrf} />
              <p class="p">
                {o.fromName} wants to make you the owner of {o.business}. You’ll run the team and the business pages, and only you can hand it over again. {o.fromName} becomes an admin.
              </p>
              <div class="row">
                <Button>Accept ownership</Button>
              </div>
            </form>
          )}
        </div>
      </Card>
    </div>
  );
}
