/** People and accounts (Z02, Z03): find a member, sign them out everywhere, lock or unlock the account. */
import { formatDate, formatMoment, plural } from '../../platform/text';
import { Alert, Button, Card, Chip, CsrfField, KeyValue, TextArea, TextField } from '../../views/ui';
import type { PersonLine, PersonView } from '../identity';

export const REASON = { min: 10, max: 240 } as const;

const STATE: Record<PersonLine['state'], { label: string; tone: 'ok' | 'warn' | 'bad' }> = {
  active: { label: 'Active', tone: 'ok' },
  pending_details: { label: 'Details not finished', tone: 'warn' },
  suspended: { label: 'Locked', tone: 'bad' },
  banned: { label: 'Banned', tone: 'bad' },
};

export function PeoplePage(props: { q: string; lines: PersonLine[] | null; csrf: string }) {
  return (
    <>
      <div class="desk-head">
        <div>
          <h1 class="h1">People</h1>
          <p class="sub">Find a member to help them or stop abuse. Addresses stay partly hidden, and every action needs a reason and is logged.</p>
        </div>
      </div>
      <form method="post" action="/people" role="search" class="row desk-search">
        <CsrfField token={props.csrf} />
        <TextField id="q" label="Name or full email address" value={props.q} maxlength={254} class="grow" autocomplete="off" />
        <Button kind="secondary">Search</Button>
      </form>
      {props.lines === null ? (
        <Card>
          <p class="p">Search by part of a name, or by the whole address. Addresses are stored encrypted, so part of one can’t be searched.</p>
        </Card>
      ) : props.lines.length === 0 ? (
        <Card>
          <p class="p">Nobody matches “{props.q}”. Try the name they write under, or the exact address they sign in with.</p>
        </Card>
      ) : (
        <div class="tbl-wrap desk-table">
          <table class="tbl tbl-cards">
            <thead>
              <tr>
                <th scope="col">Person</th>
                <th scope="col">Joined</th>
                <th scope="col">State</th>
                <th scope="col">
                  <span class="visually-hidden">Action</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {props.lines.map((p) => (
                <tr>
                  <td data-label="Person">
                    <span class="strong">{p.name ?? 'No name yet'}</span>
                    <br />
                    <span class="small">{p.emailMasked}</span>
                  </td>
                  <td data-label="Joined">{formatDate(p.createdAt)}</td>
                  <td data-label="State">
                    <Chip tone={STATE[p.state].tone}>{STATE[p.state].label}</Chip>
                  </td>
                  <td data-label="Action">
                    <a href={`/people/${p.id}`}>
                      Open<span class="visually-hidden"> {p.name ?? p.emailMasked}</span>
                    </a>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p class="small">There is no way to see or set a password here: members sign in with one-time codes, and no password is stored.</p>
    </>
  );
}

function ReasonForm(props: { action: string; id: string; label: string; hint: string; button: string; kind: 'secondary' | 'danger'; value: string; error?: string; csrf: string }) {
  return (
    <form method="post" action={props.action} class="stack stack-sm" novalidate>
      <CsrfField token={props.csrf} />
      <TextArea id={props.id} name="reason" label={props.label} rows={3} maxlength={REASON.max} value={props.value} error={props.error} hint={props.hint} />
      <div>
        <Button kind={props.kind}>{props.button}</Button>
      </div>
    </form>
  );
}

export interface PersonForms {
  form: 'signout' | 'lock' | 'unlock' | 'reset' | '';
  reason: string;
  error?: string;
}

export function PersonPage(props: { person: PersonView; live: number; canLock: boolean; forms: PersonForms; csrf: string; done?: string }) {
  const { person: p, forms } = props;
  const locked = p.state === 'suspended';
  const err = (f: PersonForms['form']) => (forms.form === f ? forms.error : undefined);
  const val = (f: PersonForms['form']) => (forms.form === f ? forms.reason : '');
  return (
    <>
      <p class="small">
        <a href="/people">People</a>
      </p>
      <div class="desk-head">
        <div>
          <h1 class="h1">{p.name ?? 'No name yet'}</h1>
          <p class="sub">
            {p.emailMasked} · <Chip tone={STATE[p.state].tone}>{STATE[p.state].label}</Chip>
          </p>
        </div>
      </div>
      {props.done ? (
        <Alert tone="info" role="status">
          {props.done}
        </Alert>
      ) : null}
      {locked ? (
        <Alert tone="bad" title={`Locked on ${p.lockedAt ? formatDate(p.lockedAt) : 'an unknown date'}`}>
          <p>They see this reason when they sign in: “{p.lockReason}”. They can still download or delete their data.</p>
        </Alert>
      ) : null}
      <div class="desk-grid">
        <div class="stack stack-md">
          <Card class="stack stack-sm" label="Account">
            <h2 class="h3">Account</h2>
            <KeyValue
              rows={[
                ['Joined', formatDate(p.createdAt)],
                ['Email domain', p.emailDomain],
                ...(p.emailMove ? ([['Email move', `To ${p.emailMove.toDomain} on ${formatMoment(p.emailMove.dueAt)}. Locking the account cancels it.`]] as [string, string][]) : []),
                ...(p.companyName ? ([['Company', p.companyName]] as [string, string][]) : []),
                ['Live reviews', String(props.live)],
                ['Signed in on', plural(p.liveSessions, 'device')],
                ['Last seen', p.lastSeenAt ? formatMoment(p.lastSeenAt) : 'Never'],
                ...(p.deleteAt ? ([['Deletion', `They asked; it runs on ${formatDate(p.deleteAt)}`]] as [string, string][]) : []),
              ]}
            />
          </Card>
          <Card class="stack stack-sm" label="Password">
            <h2 class="h3">Password</h2>
            {p.hasPassword ? (
              <>
                <p class="small">There is no “see password” or “set password” here. Send the reset link they could ask for themselves; it goes to their own address.</p>
                <ReasonForm
                  action={`/people/${p.id}/reset`}
                  id="reset-reason"
                  label="Reason (for the audit log)"
                  hint={`${REASON.min} to ${REASON.max} characters. Name the support case if there is one.`}
                  button="Send reset link"
                  kind="secondary"
                  value={val('reset')}
                  error={err('reset')}
                  csrf={props.csrf}
                />
              </>
            ) : (
              <p class="small">They sign in with an email code, so there is no password to reset.</p>
            )}
          </Card>
          <Card class="stack stack-sm" label="Sign out everywhere">
            <h2 class="h3">Sign out everywhere</h2>
            <p class="small">For a lost phone or a shared computer. They sign in again with a new code sent to their address.</p>
            <ReasonForm
              action={`/people/${p.id}/signout`}
              id="signout-reason"
              label="Reason (for the audit log)"
              hint={`${REASON.min} to ${REASON.max} characters. Name the support case if there is one.`}
              button="Sign out everywhere"
              kind="secondary"
              value={val('signout')}
              error={err('signout')}
              csrf={props.csrf}
            />
          </Card>
        </div>
        {props.canLock ? (
          <Card class="stack stack-sm" label={locked ? 'Unlock' : 'Lock account'}>
            <h2 class="h3">{locked ? 'Unlock' : 'Lock account'}</h2>
            {locked ? (
              <ReasonForm
                action={`/people/${p.id}/unlock`}
                id="unlock-reason"
                label="Reason (for the audit log)"
                hint="Say what changed."
                button="Unlock account"
                kind="secondary"
                value={val('unlock')}
                error={err('unlock')}
                csrf={props.csrf}
              />
            ) : (
              <>
                <p class="small">
                  Every session ends. After signing in they see only the reason below and their data page. Their live reviews stay; remove one from the queue if it
                  breaks the rules.
                </p>
                <ReasonForm
                  action={`/people/${p.id}/lock`}
                  id="lock-reason"
                  label="Reason (shown to them)"
                  hint="Write it to them, plainly: “several reviews came from one network and named products you sell.”"
                  button="Lock account"
                  kind="danger"
                  value={val('lock')}
                  error={err('lock')}
                  csrf={props.csrf}
                />
              </>
            )}
          </Card>
        ) : (
          <Card class="stack stack-sm" label="Lock account">
            <h2 class="h3">Lock account</h2>
            <p class="small">Only a trust lead can lock or unlock an account.</p>
          </Card>
        )}
      </div>
    </>
  );
}
