/** Company security (Y04): what the owner sets for everyone on the team, and what the rest of the team sees. */
import type { FieldError } from '../../platform/forms';
import { formatDate } from '../../platform/text';
import { Alert, Button, Card, Checkbox, Chip, Crumbs, CsrfField, ErrorSummary, errFor, KeyValue, LinkButton, TextField } from '../../views/ui';
import type { DomainLine, SecurityView } from './security';
import { SECURITY, type SecurityForm } from './security-rules';

const STATE: Record<DomainLine['state'], { label: string; tone: 'ok' | 'warn' | 'bad' }> = {
  claimed: { label: 'Proved', tone: 'ok' },
  proved: { label: 'Proved', tone: 'ok' },
  waiting: { label: 'Waiting for DNS', tone: 'warn' },
  not_found: { label: 'Record not found', tone: 'bad' },
};

function how(d: DomainLine): string {
  if (d.state === 'claimed') return `Work email · ${formatDate(d.since)}`;
  if (d.state === 'proved') return `DNS record · ${formatDate(d.since)}`;
  if (d.state === 'waiting') return 'We check every hour for 72 hours. DNS changes can take up to 48 hours.';
  return 'We didn’t find the record for 72 hours. Add it, then check again.';
}

function DomainRow(props: { d: DomainLine; base: string; isOwner: boolean; csrf: string }) {
  const { d } = props;
  const s = STATE[d.state];
  return (
    <li class="stack stack-sm">
      <div class="row row-between">
        <span>
          <span class="strong">{d.domain}</span> <Chip tone={s.tone}>{s.label}</Chip>
          <br />
          <span class="small">{how(d)}</span>
        </span>
        {props.isOwner && d.id ? (
          <span class="row">
            {d.state !== 'proved' ? (
              <form method="post" action={`${props.base}/domains/${d.id}/check`}>
                <CsrfField token={props.csrf} />
                <Button size="sm" kind="secondary">
                  Check now<span class="visually-hidden"> for {d.domain}</span>
                </Button>
              </form>
            ) : null}
            <form method="post" action={`${props.base}/domains/${d.id}/remove`}>
              <CsrfField token={props.csrf} />
              <Button size="sm" kind="secondary">
                Remove<span class="visually-hidden"> {d.domain}</span>
              </Button>
            </form>
          </span>
        ) : null}
      </div>
      {d.record && d.state !== 'proved' ? (
        <KeyValue
          rows={[
            ['Type', 'TXT'],
            ['Name', d.domain],
            ['Value', <code>{d.record}</code>],
          ]}
        />
      ) : null}
    </li>
  );
}

export function CompanySecurityPage(props: {
  vendor: { id: string; name: string };
  view: SecurityView;
  isOwner: boolean;
  owners: string[];
  form: SecurityForm;
  errors: FieldError[];
  domain: string;
  domainError?: string;
  flash?: string;
  refused?: string;
  csrf: string;
}) {
  const { vendor: v, view, form } = props;
  const base = `/business/security/${v.id}`;
  const without = view.people - view.withStep;
  const values = view.values;
  return (
    <div class="wrap">
      <Crumbs items={[{ name: 'Your listings', href: '/business' }, { name: 'Team', href: `/business/team/${v.id}` }, { name: 'Company security' }]} />
      <div class="stack stack-sm">
        <h1 class="h1">Company security</h1>
        <p class="sub">Domains, a second step for everyone, and how long people stay signed in at {v.name}.</p>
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
      <ErrorSummary errors={props.errors} />
      <div class="two-col">
        <div class="main">
          <Card label="Company domains">
            <h2 class="h2">Company domains</h2>
            <p class="p">People with an email at these domains belong to {v.name}: they can ask to join, and you can invite them.</p>
            <ul class="team-list stack">
              {view.domains.map((d) => (
                <DomainRow d={d} base={base} isOwner={props.isOwner} csrf={props.csrf} />
              ))}
            </ul>
            {props.isOwner ? (
              <form method="post" action={`${base}/domains`} class="stack stack-sm" novalidate>
                <CsrfField token={props.csrf} />
                <TextField
                  id="domain"
                  label="Add a domain"
                  hint="One your company owns. You’ll add a DNS record to prove it."
                  value={props.domain}
                  error={props.domainError}
                  maxlength={253}
                  autocomplete="off"
                  inputmode="url"
                />
                <div>
                  <Button kind="secondary">Add domain</Button>
                </div>
              </form>
            ) : null}
          </Card>

          {props.isOwner ? (
            <form method="post" action={base} class="stack" novalidate>
              <CsrfField token={props.csrf} />
              <Card label="Second step for everyone">
                <h2 class="h2">Second step for everyone</h2>
                <Checkbox
                  id="everyone_step"
                  label="Require a passkey or authenticator app for every teammate"
                  checked={form.everyoneStep}
                  hint={`${view.withStep} of ${view.people} ${view.people === 1 ? 'person uses' : 'people use'} one already.${without > 0 ? ` ${view.withStep === 0 ? (without === 1 ? 'They get' : 'They all get') : without === 1 ? 'The other person gets' : `The other ${without} get`} ${SECURITY.stepGraceDays} days from their next visit to add one.` : ''}`}
                />
              </Card>
              <Card label="Sessions">
                <h2 class="h2">Sessions</h2>
                <p class="p">For everyone on the team, on every NaiView page.</p>
                <TextField id="days" label="Stay signed in for" hint="Days, 1 to 30. Leave empty for NaiView’s usual 30." value={form.days} error={errFor(props.errors, 'days')} inputmode="numeric" maxlength={4} autocomplete="off" />
                <TextField id="idle" label="Sign out after no activity" hint="Minutes, 15 to 240. Leave empty for no limit." value={form.idle} error={errFor(props.errors, 'idle')} inputmode="numeric" maxlength={4} autocomplete="off" />
              </Card>
              <div class="stack stack-sm">
                <div>
                  <Button>Save security settings</Button>
                </div>
                <p class="small">Saving asks you to confirm it’s you, emails the owners and goes in the audit log.</p>
              </div>
            </form>
          ) : (
            <Card label="Rules for the team">
              <h2 class="h2">Rules for the team</h2>
              <KeyValue
                rows={[
                  ['Second step for everyone', values.everyoneStep ? 'Required' : 'Not required'],
                  ['Stay signed in for', values.days ? `${values.days} ${values.days === 1 ? 'day' : 'days'}` : 'NaiView’s usual 30 days'],
                  ['Sign out after no activity', values.idle ? `${values.idle} minutes` : 'No limit'],
                ]}
              />
              <p class="small">Only an owner can change these: {props.owners.join(', ') || 'the owner'}.</p>
            </Card>
          )}

          <Card label="Single sign-on and allowed networks">
            <h2 class="h2">
              Single sign-on and allowed networks <Chip tone="blue">Scale plan</Chip>
            </h2>
            <p class="p">
              Sign-in through Google Workspace, Microsoft Entra ID or SAML, and the dashboard working only from your office networks, come with the Scale plan, $1,000 a month. Paid plans
              aren’t open yet.
            </p>
            <div>
              <LinkButton href="/for-businesses#plans" kind="secondary">
                See plans
              </LinkButton>
            </div>
          </Card>
        </div>
        <aside class="side stack" aria-label="Why these matter">
          <Card>
            <h2 class="h3">Why these matter</h2>
            <ul class="stack stack-sm small">
              <li>Domains: a person who leaves can’t take the company’s reviews and replies with them.</li>
              <li>Second step for everyone: one stolen password can’t open the business pages.</li>
              <li>Sessions: a laptop left open signs itself out.</li>
            </ul>
            <p class="small">Changes need an owner and their second step.</p>
            <div>
              <LinkButton href={`/business/support-access/${v.id}`} kind="secondary" icon="shield">
                Support access
              </LinkButton>
            </div>
          </Card>
        </aside>
      </div>
    </div>
  );
}
