/** Security incidents (X06): the list, opening one, and one incident's page with every clock. */
import type { FieldError } from '../../platform/forms';
import { formatDate, formatMoment, num } from '../../platform/text';
import { currentZone, zoneLabel } from '../../platform/zone';
import { Alert, Button, Card, Chip, CsrfField, ErrorSummary, errFor, LinkButton, RadioList, SelectField, TextArea, TextField, type Tone } from '../../views/ui';
import {
  type AssessForm,
  BREACH,
  certInDraft,
  closeBlock,
  clocksOf,
  INCIDENT,
  type IncidentFile,
  type IncidentLine,
  incidentRef,
  needsReview,
  type NoticeForm,
  type OpenForm,
  openParties,
  PARTY_NAME,
  reviewDue,
  type SecurityIncident,
  SEVERITIES,
  sevName,
  STATE_NAME,
  type StepForm,
} from '../safety';

const SEV_TONE: Record<SecurityIncident['severity'], Tone> = { sev1: 'bad', sev2: 'warn', sev3: 'neutral', sev4: 'neutral' };
const STATE_TONE: Record<SecurityIncident['state'], Tone> = { open: 'bad', contained: 'teal', closed: 'neutral' };
const SEV_OPTIONS: [string, string][] = SEVERITIES.map(([k, n, what]) => [k, `${n}: ${what}`]);
const backHint = () => `Leave it blank for now. In ${zoneLabel(currentZone())} time, up to ${INCIDENT.backdateDays} days back.`;

function Chips(props: { x: SecurityIncident }) {
  return (
    <span class="row">
      <Chip tone={SEV_TONE[props.x.severity]}>{sevName(props.x.severity)}</Chip>
      <Chip tone={STATE_TONE[props.x.state]}>{STATE_NAME[props.x.state]}</Chip>
    </span>
  );
}

export function SecurityIncidentsPage(props: { items: IncidentLine[]; counts: { active: number; closed: number }; show: 'active' | 'closed'; now: Date }) {
  const tabs = [
    { show: 'active', label: 'Open', n: props.counts.active, href: '/security-incidents' },
    { show: 'closed', label: 'Closed', n: props.counts.closed, href: '/security-incidents?show=closed' },
  ];
  return (
    <>
      <div class="desk-head">
        <div>
          <h1 class="h1">Security incidents</h1>
          <p class="sub">Each incident, who is on it and the legal clocks it starts. CERT-In wants a report within {INCIDENT.certInHours} hours of noticing.</p>
        </div>
        <LinkButton href="/security-incidents/new" icon="plus">
          Open an incident
        </LinkButton>
      </div>
      <nav aria-label="Show" class="desk-filters">
        {tabs.map((t) => (
          <a href={t.href} class="desk-filter" aria-current={t.show === props.show ? 'true' : undefined}>
            {t.label} <span class="desk-filter-n">{num(t.n)}</span>
          </a>
        ))}
      </nav>
      {props.items.length === 0 ? (
        <Card>
          <p class="p">{props.show === 'active' ? 'No open incidents.' : `Nothing closed yet. Each incident is deleted 3 years after it closes.`}</p>
        </Card>
      ) : (
        <ul class="stack scam-list">
          {props.items.map((x) => {
            const certIn = clocksOf(x, props.now)[0]!;
            return (
              <li>
                <Card>
                  <div class="row row-between">
                    <h2 class="h3">
                      <a href={`/security-incidents/${x.number}`}>
                        {incidentRef(x.number)}: {x.title}
                      </a>
                    </h2>
                    <Chips x={x} />
                  </div>
                  <p class="small">
                    Noticed {formatMoment(x.noticedAt)} · Lead: {x.lead}
                    {x.state !== 'closed' ? (
                      <>
                        {' '}
                        · CERT-In: <Chip tone={certIn.tone}>{certIn.status}</Chip>
                      </>
                    ) : null}
                  </p>
                </Card>
              </li>
            );
          })}
        </ul>
      )}
      <p class="small">{props.show === 'active' ? 'Oldest first: their clocks end soonest.' : 'Newest first.'} The 100 first are shown.</p>
    </>
  );
}

export function OpenIncidentPage(props: { form: OpenForm; errors: FieldError[]; csrf: string }) {
  const f = props.form;
  const e = props.errors;
  return (
    <>
      <div class="desk-head">
        <div>
          <h1 class="h1">Open an incident</h1>
          <p class="sub">Open it as soon as you notice. The CERT-In clock starts when someone noticed, not when this page is saved.</p>
        </div>
      </div>
      <Card>
        <form method="post" action="/security-incidents/new" class="stack" novalidate>
          <CsrfField token={props.csrf} />
          <ErrorSummary errors={e} />
          <TextField id="title" label="Short name" hint="Like “Flood of sign-in code requests from one network”." value={f.title} maxlength={INCIDENT.titleMax} error={errFor(e, 'title')} />
          <RadioList id="severity" legend="Severity" options={SEV_OPTIONS} value={f.severity} error={errFor(e, 'severity')} />
          <TextField id="noticed" type="datetime-local" label="When it was noticed" optional hint={backHint()} value={f.noticed} error={errFor(e, 'noticed')} />
          <TextArea
            id="summary"
            label="What happened"
            hint={`${INCIDENT.summaryMin} to ${INCIDENT.summaryMax} characters. What you see and what you know so far. Leave out members’ names and emails.`}
            value={f.summary}
            maxlength={INCIDENT.summaryMax}
            minChars={INCIDENT.summaryMin}
            error={errFor(e, 'summary')}
          />
          <RadioList
            id="breach"
            legend="Was personal data breached?"
            hint="Yes starts the Data Protection Board and affected-people clocks. You can change it later."
            options={BREACH}
            value={f.breach}
            error={errFor(e, 'breach')}
          />
          <div class="row">
            <Button>Open the incident</Button>
            <a href="/security-incidents">Cancel</a>
          </div>
        </form>
      </Card>
    </>
  );
}

export type FileForm = 'step' | 'assess' | 'notice' | 'roles' | 'close';
export interface FileValues {
  step?: StepForm;
  assess?: AssessForm;
  notice?: NoticeForm;
  roles?: { lead: string; comms: string; scribe: string };
  review?: string;
}

export function IncidentFilePage(props: {
  file: IncidentFile;
  now: Date;
  team: [string, string][];
  csrf: string;
  form?: FileForm;
  values: FileValues;
  errors: FieldError[];
  done?: string;
}) {
  const { x, steps, names } = props.file;
  const errs = (f: FileForm) => (props.form === f ? props.errors : []);
  const who = (id: string | null) => (id ? (names.get(id) ?? 'Former team member') : 'Nobody yet');
  const clocks = clocksOf(x, props.now);
  const parties = openParties(x);
  const live = x.state !== 'closed';
  const due = reviewDue(x);
  const block = x.state === 'contained' ? closeBlock(x, props.now) : null;
  return (
    <>
      <div class="desk-head">
        <div>
          <p class="small">
            <a href="/security-incidents">Security incidents</a>
          </p>
          <h1 class="h1">Incident {incidentRef(x.number)}</h1>
          <p class="sub">One page for the whole incident: what happened, who is doing what, and every legal clock.</p>
        </div>
        <LinkButton href="#certin" kind="secondary" icon="file">
          CERT-In report text
        </LinkButton>
      </div>
      {props.done ? (
        <Alert tone="ok" role="status">
          {props.done}
        </Alert>
      ) : null}

      <div class="desk-grid">
        <div class="stack">
          <Card tag="section" label="Summary">
            <Chips x={x} />
            <p class="small">
              Noticed {formatMoment(x.noticedAt)} · Incident lead: {who(x.leadId)}
            </p>
            <h2 class="h2">{x.title}</h2>
            <p class="p pre">{x.summary}</p>
            {x.impact ? (
              <>
                <h3 class="h3">Impact</h3>
                <p class="p pre">{x.impact}</p>
              </>
            ) : null}
          </Card>

          <Card tag="section" label="Timeline">
            <h2 class="h2" id="timeline">
              Timeline
            </h2>
            <ul class="risk-list">
              {steps.map((s) => (
                <li>
                  <span>
                    <span class="small">
                      <time datetime={s.at.toISOString()}>{formatMoment(s.at)}</time> ·{' '}
                    </span>
                    <span class="strong">{s.step}</span>
                    {s.detail ? <span class="line pre">{s.detail}</span> : null}
                  </span>
                </li>
              ))}
            </ul>
            {live ? (
              <details open={props.form === 'step' ? true : undefined}>
                <summary class="strong">Add to the timeline</summary>
                <form method="post" action={`/security-incidents/${x.number}/step`} class="stack" novalidate>
                  <CsrfField token={props.csrf} />
                  <ErrorSummary errors={errs('step')} />
                  <TextField id="step" label="Step" hint="Like “Network blocked for code requests”." value={props.values.step?.step ?? ''} maxlength={INCIDENT.stepMax} error={errFor(errs('step'), 'step')} />
                  <TextField id="detail" label="Detail" optional value={props.values.step?.detail ?? ''} maxlength={INCIDENT.detailMax} error={errFor(errs('step'), 'detail')} />
                  <TextField id="at" type="datetime-local" label="When it happened" optional hint={backHint()} value={props.values.step?.at ?? ''} error={errFor(errs('step'), 'at')} />
                  <div>
                    <Button kind="secondary">Add</Button>
                  </div>
                </form>
              </details>
            ) : null}
          </Card>

          {x.state === 'open' ? (
            <Card tag="section" label="Contain">
              <h2 class="h2">Contained?</h2>
              <p class="small">Mark it once the harm has stopped. {needsReview(x.severity) ? `A ${sevName(x.severity)} then needs a blameless review within ${INCIDENT.reviewDays} days.` : ''}</p>
              <form method="post" action={`/security-incidents/${x.number}/contain`}>
                <CsrfField token={props.csrf} />
                <Button>Mark it contained</Button>
              </form>
            </Card>
          ) : null}
          {x.state === 'contained' ? (
            <Card tag="section" label="Close">
              <h2 class="h2">Blameless review and close</h2>
              <p class="small">
                {needsReview(x.severity) && due ? `Due ${formatDate(due)}. ` : 'Optional for SEV3 and SEV4. '}What happened, why, and what changes so it can’t happen again. Name systems and steps, not people.
              </p>
              {block && props.form !== 'close' ? (
                <Alert tone="warn">{block}</Alert>
              ) : null}
              <form method="post" action={`/security-incidents/${x.number}/close`} class="stack" novalidate>
                <CsrfField token={props.csrf} />
                <ErrorSummary errors={errs('close')} />
                <TextArea
                  id="review"
                  label="Review"
                  optional={!needsReview(x.severity)}
                  hint={`${INCIDENT.reviewMin} to ${num(INCIDENT.reviewMax)} characters.`}
                  value={props.values.review ?? ''}
                  maxlength={INCIDENT.reviewMax}
                  minChars={needsReview(x.severity) ? INCIDENT.reviewMin : undefined}
                  rows={6}
                  error={errFor(errs('close'), 'review')}
                />
                <div class="row">
                  <Button>Close the incident</Button>
                  <Button kind="secondary" formaction={`/security-incidents/${x.number}/reopen`}>
                    It’s back: reopen
                  </Button>
                </div>
              </form>
            </Card>
          ) : null}
          {x.state === 'closed' ? (
            <Card tag="section" label="Blameless review">
              <h2 class="h2">Blameless review</h2>
              <p class="small">Closed {x.closedAt ? formatMoment(x.closedAt) : ''}. Deleted 3 years later.</p>
              <p class="p pre">{x.review ?? 'No review written.'}</p>
            </Card>
          ) : null}

          <Card tag="section" label="CERT-In report text">
            <h2 class="h2" id="certin">
              CERT-In report text
            </h2>
            <p class="small">CERT-In publishes how to report, and its form, on cert-in.org.in. Copy this into it, send it, then record it under Clocks. Times are in India time.</p>
            <label class="label" for="certin-text">
              Report text
            </label>
            <textarea id="certin-text" class="input code" rows={14} readonly>
              {certInDraft(x, steps, who(x.leadId))}
            </textarea>
          </Card>
        </div>

        <div class="stack">
          <Card tag="section" label="Clocks">
            <h2 class="h2" id="clocks">
              Clocks
            </h2>
            <ul class="risk-list">
              {clocks.map((k) => (
                <li>
                  <span>
                    <span class="strong">{PARTY_NAME[k.party]}</span>
                    <span class="small line">{k.due}</span>
                    {k.note ? <span class="small line">{k.note}</span> : null}
                  </span>
                  <Chip tone={k.tone}>{k.status}</Chip>
                </li>
              ))}
            </ul>
            {live && parties.length ? (
              <details open={props.form === 'notice' ? true : undefined}>
                <summary class="strong">Record who you told</summary>
                <form method="post" action={`/security-incidents/${x.number}/notice`} class="stack" novalidate>
                  <CsrfField token={props.csrf} />
                  <ErrorSummary errors={errs('notice')} />
                  <SelectField id="party" label="Who" options={parties.map((p) => [p, PARTY_NAME[p]])} value={props.values.notice?.party ?? parties[0]} error={errFor(errs('notice'), 'party')} />
                  <RadioList
                    id="how"
                    legend="Result"
                    options={[
                      ['told', 'We told them'],
                      ['skipped', 'Not needed'],
                    ]}
                    value={props.values.notice?.how ?? 'told'}
                    error={errFor(errs('notice'), 'how')}
                  />
                  <TextField id="notice-at" type="datetime-local" label="When you told them" optional hint={backHint()} value={props.values.notice?.at ?? ''} error={errFor(errs('notice'), 'notice-at')} />
                  <TextArea
                    id="note"
                    label="How, or why not"
                    hint={`${INCIDENT.noteMin} to ${INCIDENT.noteMax} characters. Like “Form sent, their reference CERTIn-1234” or “No EU or UK residents affected”.`}
                    value={props.values.notice?.note ?? ''}
                    maxlength={INCIDENT.noteMax}
                    minChars={INCIDENT.noteMin}
                    rows={2}
                    error={errFor(errs('notice'), 'note')}
                  />
                  <div>
                    <Button kind="secondary">Save</Button>
                  </div>
                </form>
              </details>
            ) : null}
            <p class="small">
              The 72-hour clocks follow India’s DPDP Rules and the GDPR (approx.; confirm with a lawyer). Every SEV1 and SEV2 gets a blameless review within {INCIDENT.reviewDays} days of being contained.
            </p>
          </Card>

          <Card tag="section" label="Roles">
            <h2 class="h2">Roles</h2>
            <dl class="kv">
              <div>
                <dt>Incident lead</dt>
                <dd>{who(x.leadId)}</dd>
              </div>
              <div>
                <dt>Communications</dt>
                <dd>{who(x.commsId)}</dd>
              </div>
              <div>
                <dt>Notes</dt>
                <dd>{who(x.scribeId)}</dd>
              </div>
            </dl>
            {live ? (
              <details open={props.form === 'roles' ? true : undefined}>
                <summary class="strong">Change roles</summary>
                <form method="post" action={`/security-incidents/${x.number}/roles`} class="stack" novalidate>
                  <CsrfField token={props.csrf} />
                  <ErrorSummary errors={errs('roles')} />
                  <SelectField id="lead" label="Incident lead" options={props.team} value={props.values.roles?.lead ?? x.leadId} error={errFor(errs('roles'), 'lead')} />
                  <SelectField id="comms" label="Communications" optional placeholder="Nobody" options={props.team} value={props.values.roles?.comms ?? x.commsId ?? ''} />
                  <SelectField id="scribe" label="Notes" optional placeholder="Nobody" options={props.team} value={props.values.roles?.scribe ?? x.scribeId ?? ''} />
                  <div>
                    <Button kind="secondary">Save roles</Button>
                  </div>
                </form>
              </details>
            ) : null}
          </Card>

          {live ? (
            <Card tag="section" label="Severity and impact">
              <h2 class="h2">Severity and impact</h2>
              <details open={props.form === 'assess' ? true : undefined}>
                <summary class="strong">Change severity, breach or impact</summary>
                <form method="post" action={`/security-incidents/${x.number}/assess`} class="stack" novalidate>
                  <CsrfField token={props.csrf} />
                  <ErrorSummary errors={errs('assess')} />
                  <RadioList id="severity" legend="Severity" options={SEV_OPTIONS} value={props.values.assess?.severity ?? x.severity} error={errFor(errs('assess'), 'severity')} />
                  <RadioList
                    id="breach"
                    legend="Was personal data breached?"
                    hint="Yes starts the 72-hour clocks from now, unless they already run."
                    options={BREACH}
                    value={props.values.assess?.breach ?? x.breach}
                    error={errFor(errs('assess'), 'breach')}
                  />
                  <TextArea
                    id="impact"
                    label="Impact"
                    optional
                    hint="Accounts entered, people affected, cost. Counts, not names."
                    value={props.values.assess?.impact ?? x.impact}
                    maxlength={INCIDENT.impactMax}
                    rows={3}
                    error={errFor(errs('assess'), 'impact')}
                  />
                  <div>
                    <Button kind="secondary">Save</Button>
                  </div>
                </form>
              </details>
            </Card>
          ) : null}
        </div>
      </div>
    </>
  );
}
