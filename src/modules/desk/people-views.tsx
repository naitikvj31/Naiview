/** People and accounts (Z02, Z03): find a member, sign them out everywhere, lock or unlock the account, ask to ban it. */
import type { FieldError } from '../../platform/forms';
import { formatDate, formatMoment, num, plural } from '../../platform/text';
import { Alert, Button, Card, Chip, CsrfField, ErrorSummary, errFor, KeyValue, LinkButton, RadioList, TextArea, TextField } from '../../views/ui';
import { BAN, BAN_REASONS, type BanLine, type PersonLine, type PersonView } from '../identity';
import { type DeskRecovery, RECOVERY } from '../privacy';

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
          <h1 class="h1">People and accounts</h1>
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
      <p class="small">There is no “see password” or “set password” here. Support can only send a reset link, from the person’s page.</p>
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

const LOST_TEXT: Record<DeskRecovery['lost'], string> = {
  second_step: 'They lost their passkey or authenticator app, and their backup codes.',
  taken: 'They said someone else is using the account. We signed out every device and removed the password and passkeys.',
};

/** Account recovery (J09). A person may start the wait or turn it down; nothing here ends the wait early. */
function RecoveryCard(props: { r: DeskRecovery; id: string; forms: PersonForms; csrf: string }) {
  const r = props.r;
  const f = props.forms;
  return (
    <Card class="stack stack-sm" label="Account recovery">
      <h2 class="h3">Account recovery {r.ref}</h2>
      <p class="small">
        Asked {formatMoment(r.createdAt)}. {LOST_TEXT[r.lost]}
        {r.caseRef ? ` Case ${r.caseRef}.` : ''}
      </p>
      {r.state === 'waiting' && r.dueAt ? (
        <p class="small">In the {RECOVERY.waitHours}-hour wait until {formatMoment(r.dueAt)}. Only the account’s email or devices can stop it, and nobody can end it early.</p>
      ) : r.state === 'asking' ? (
        <p class="small">They haven’t answered the question yet.</p>
      ) : (
        <>
          <p class="small">
            {r.owner ? 'They own a business: check the proof file on the case against the business’s GST or director details.' : 'They answered the activity question wrong twice.'} Never read codes to
            anyone or ask for them.
          </p>
          <ReasonForm
            action={`/people/${props.id}/recovery/wait`}
            id="recover-reason"
            label="Why it checks out (for the audit log)"
            hint={`${REASON.min} to ${REASON.max} characters.`}
            button={`Start the ${RECOVERY.waitHours}-hour wait`}
            kind="secondary"
            value={f.form === 'recover' ? f.reason : ''}
            error={f.form === 'recover' ? f.error : undefined}
            csrf={props.csrf}
          />
          <ReasonForm
            action={`/people/${props.id}/recovery/decline`}
            id="decline-reason"
            label="Why it doesn’t (sent to them on the case)"
            hint="Write it to them, plainly: “the GST certificate names a different business.”"
            button="Turn recovery down"
            kind="danger"
            value={f.form === 'decline' ? f.reason : ''}
            error={f.form === 'decline' ? f.error : undefined}
            csrf={props.csrf}
          />
        </>
      )}
    </Card>
  );
}

export interface PersonForms {
  form: 'signout' | 'lock' | 'unlock' | 'reset' | 'recover' | 'decline' | 'ban' | '';
  reason: string;
  error?: string;
  /** The ban form's own fields: a reason from the list and the note. */
  ban?: { reason: string; note: string; errors: FieldError[] };
}

function LockCard(props: { id: string; locked: boolean; forms: PersonForms; csrf: string }) {
  const f = props.forms;
  return (
    <Card class="stack stack-sm" label={props.locked ? 'Unlock' : 'Lock account'}>
      <h2 class="h3">{props.locked ? 'Unlock' : 'Lock account'}</h2>
      {props.locked ? (
        <ReasonForm
          action={`/people/${props.id}/unlock`}
          id="unlock-reason"
          label="Reason (for the audit log)"
          hint="Say what changed."
          button="Unlock account"
          kind="secondary"
          value={f.form === 'unlock' ? f.reason : ''}
          error={f.form === 'unlock' ? f.error : undefined}
          csrf={props.csrf}
        />
      ) : (
        <>
          <p class="small">
            Every session ends. After signing in they see only the reason below and their data page. Their live reviews stay; remove one from the queue if it breaks the
            rules.
          </p>
          <ReasonForm
            action={`/people/${props.id}/lock`}
            id="lock-reason"
            label="Reason (shown to them)"
            hint="Write it to them, plainly: “several reviews came from one network and named products you sell.”"
            button="Lock account"
            kind="danger"
            value={f.form === 'lock' ? f.reason : ''}
            error={f.form === 'lock' ? f.error : undefined}
            csrf={props.csrf}
          />
        </>
      )}
    </Card>
  );
}

/** Banning (B14): a trust lead asks here, and a different trust lead approves it on the ban's own page. */
function BanCard(props: { p: PersonView; ban: BanLine | null; forms: PersonForms; csrf: string }) {
  const b = props.ban;
  const f = props.forms.ban ?? { reason: '', note: '', errors: [] };
  if (b) {
    return (
      <Card class="stack stack-sm" label="Ban">
        <h2 class="h3">Ban</h2>
        <p class="small">
          {b.state === 'waiting'
            ? `Ban ${b.ref} waits for a second trust lead. Nothing changes until one approves it.`
            : `${b.ref}: banned${b.decidedAt ? ` on ${formatDate(b.decidedAt)}` : ''}. ${b.appealOutcome === 'kept' ? 'Their appeal was turned down.' : b.appealedAt ? 'Their appeal waits for a trust lead who had no part in the ban.' : b.appealBy ? `Last day to appeal: ${formatDate(b.appealBy)}.` : ''}`}
        </p>
        <div>
          <LinkButton href={`/bans/${b.publicId}`} kind="secondary">
            Open {b.ref}
          </LinkButton>
        </div>
      </Card>
    );
  }
  return (
    <Card class="stack stack-sm" label="Ban">
      <h2 class="h3">Ban</h2>
      <p class="small">
        Another trust lead must approve it. Then every session ends, they can’t sign in, and their email offers one appeal. Their published reviews stay; remove one from the queue if it
        breaks the rules.
      </p>
      <ErrorSummary errors={f.errors} />
      <form method="post" action={`/people/${props.p.id}/ban`} class="stack stack-sm" novalidate>
        <CsrfField token={props.csrf} />
        <RadioList id="banReason" legend="Why" options={Object.entries(BAN_REASONS)} value={f.reason} error={errFor(f.errors, 'banReason')} />
        <TextArea
          id="banNote"
          label="What you found (only trust leads see it)"
          hint={`${BAN.noteMin} to ${num(BAN.noteMax)} characters. Name the reviews, the cluster or the case.`}
          rows={4}
          maxlength={BAN.noteMax}
          value={f.note}
          error={errFor(f.errors, 'banNote')}
        />
        <div>
          <Button kind="danger">Ask to ban</Button>
        </div>
      </form>
    </Card>
  );
}

export function PersonPage(props: { person: PersonView; live: number; canLock: boolean; ban: BanLine | null; recovery: DeskRecovery | null; forms: PersonForms; csrf: string; done?: string }) {
  const { person: p, forms } = props;
  const locked = p.state === 'suspended';
  const banned = p.state === 'banned';
  const err = (f: PersonForms['form']) => (forms.form === f ? forms.error : undefined);
  const val = (f: PersonForms['form']) => (forms.form === f ? forms.reason : '');
  return (
    <>
      <p class="small">
        <a href="/people">People and accounts</a>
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
      {banned ? (
        <Alert tone="bad" title={props.ban?.decidedAt ? `Banned on ${formatDate(props.ban.decidedAt)}` : 'Banned'}>
          <p>They can’t sign in. Their published reviews stay up, and they can ask for their data at privacy@naiview.com.</p>
          <p>
            <a href={`/privacy-requests/new?person=${p.id}`}>Log a request they emailed</a>
          </p>
        </Alert>
      ) : null}
      <div class="desk-grid">
        <div class="stack stack-md">
          {props.recovery ? <RecoveryCard r={props.recovery} id={p.id} forms={forms} csrf={props.csrf} /> : null}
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
            {banned ? (
              <p class="small">The account is banned, so no reset link can go.</p>
            ) : p.hasPassword ? (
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
          <div class="stack stack-md">
            {banned ? null : <LockCard id={p.id} locked={locked} forms={forms} csrf={props.csrf} />}
            <BanCard p={p} ban={props.ban} forms={forms} csrf={props.csrf} />
          </div>
        ) : (
          <Card class="stack stack-sm" label="Lock account">
            <h2 class="h3">Lock account</h2>
            <p class="small">Only a trust lead can lock, unlock or ban an account.</p>
          </Card>
        )}
      </div>
    </>
  );
}
