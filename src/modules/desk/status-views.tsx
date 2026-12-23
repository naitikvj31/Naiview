/** The desk side of NaiView status (Q03): post problems and planned maintenance, update them, write the review. */
import type { FieldError } from '../../platform/forms';
import { formatDate, formatMoment } from '../../platform/text';
import { addWorkingDays, currentZone, zoneLabel } from '../../platform/zone';
import { Alert, Button, Card, Chip, CsrfField, ErrorSummary, errFor, Icon, KeyValue, LinkButton, RadioList, SelectField, TextArea, TextField } from '../../views/ui';
import {
  IMPACTS,
  type Incident,
  type IncidentForm,
  LEVEL_NAME,
  levelOf,
  type MaintenanceForm,
  PARTS,
  phaseOf,
  STATES,
  STATUS,
  type StatusData,
  TONE,
  type Update,
  type UpdateForm,
  incidentRef,
  partsText,
  Updates,
} from '../status';

const reviewDue = (x: Incident) => addWorkingDays(x.endsAt!, STATUS.reviewWorkingDays);

function Row(props: { x: Incident; now: Date }) {
  const x = props.x;
  let chip;
  if (x.kind === 'maintenance') {
    const phase = phaseOf(x, props.now);
    chip = <Chip tone={phase === 'now' ? 'blue' : 'neutral'}>{phase === 'now' ? 'In progress' : phase === 'coming' ? 'Coming up' : 'Done'}</Chip>;
  } else if (x.state !== 'resolved') chip = <Chip tone={TONE[levelOf(x)]}>{LEVEL_NAME[levelOf(x)]}</Chip>;
  else if (x.review) chip = <Chip tone="ok">Review written</Chip>;
  else {
    const due = reviewDue(x);
    chip = (
      <Chip tone={due < props.now ? 'bad' : 'warn'} icon={due < props.now ? 'alert' : undefined}>
        Review due {formatDate(due)}
      </Chip>
    );
  }
  return (
    <tr>
      <td>
        <a href={`/incidents/${x.id}`}>{x.title}</a>
        <div class="small">
          {incidentRef(x.id)} · {partsText(x)}
        </div>
      </td>
      <td>{formatMoment(x.startsAt)}</td>
      <td>{chip}</td>
    </tr>
  );
}

function Table(props: { title: string; items: Incident[]; now: Date; empty: string }) {
  return (
    <Card tag="section" label={props.title}>
      <h2 class="h2">{props.title}</h2>
      {props.items.length ? (
        <div class="tbl-wrap">
          <table class="tbl">
            <thead>
              <tr>
                <th>What people see</th>
                <th>Starts</th>
                <th>Now</th>
              </tr>
            </thead>
            <tbody>
              {props.items.map((x) => (
                <Row x={x} now={props.now} />
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p class="p">{props.empty}</p>
      )}
    </Card>
  );
}

export function IncidentsPage(props: { data: StatusData; now: Date; publicUrl: string; done?: string }) {
  const now = props.now;
  const items = props.data.items;
  const live = items.filter((x) => (x.kind === 'incident' ? x.state !== 'resolved' : phaseOf(x, now) === 'now'));
  const coming = items.filter((x) => x.kind === 'maintenance' && phaseOf(x, now) === 'coming');
  const past = items.filter((x) => (x.kind === 'incident' ? x.state === 'resolved' : phaseOf(x, now) === 'done'));
  return (
    <>
      <div class="desk-head">
        <div>
          <h1 class="h1">Status page</h1>
          <p class="sub">
            Post every problem people would notice, as soon as you know. It shows on <a href={props.publicUrl}>the public status page</a> and in its feed.
          </p>
        </div>
        <div class="row">
          <LinkButton href="/incidents/new" icon="alert">
            Post a problem
          </LinkButton>
          <LinkButton href="/incidents/new?kind=maintenance" kind="secondary" icon="calendar">
            Plan maintenance
          </LinkButton>
        </div>
      </div>
      {props.done ? (
        <Alert tone="ok" role="status">
          {props.done}
        </Alert>
      ) : null}
      <Table title="Happening now" items={live} now={now} empty="Nothing. The page says all systems are working." />
      <Table title="Coming up" items={coming} now={now} empty="No planned maintenance." />
      <Table title={`Last ${STATUS.days} days`} items={past} now={now} empty="Nothing went wrong." />
      <p class="small">Each fixed problem needs a written review within {STATUS.reviewWorkingDays} working days: what happened and what you changed.</p>
    </>
  );
}

const PART_OPTIONS = PARTS.map(([k, n]) => [k, n] as [string, string]);

function PartsField(props: { value: string[]; error?: string }) {
  return (
    <fieldset class="fs" id="f-parts" aria-describedby={props.error ? 'e-parts' : undefined}>
      <legend>Parts of NaiView affected</legend>
      <div class={`radio-list ${props.error ? 'radio-list-invalid' : ''}`}>
        {PART_OPTIONS.map(([k, n]) => (
          <label class="check">
            <input type="checkbox" name="parts" value={k} checked={props.value.includes(k)} />
            <span>{n}</span>
          </label>
        ))}
      </div>
      {props.error ? (
        <span class="err" id="e-parts">
          <Icon name="alert" size={14} />
          {props.error}
        </span>
      ) : null}
    </fieldset>
  );
}

export function NewIncidentPage(props: { kind: 'incident' | 'maintenance'; form: IncidentForm | MaintenanceForm; errors: FieldError[]; csrf: string }) {
  const f = props.form;
  const e = props.errors;
  const zone = zoneLabel(currentZone());
  const incident = props.kind === 'incident';
  return (
    <>
      <div class="desk-head">
        <div>
          <h1 class="h1">{incident ? 'Post a problem' : 'Plan maintenance'}</h1>
          <p class="sub">
            {incident
              ? 'It goes on the public status page at once. Say what people notice, not the cause.'
              : `Post it at least ${STATUS.noticeHours} hours ahead. It doesn’t count against uptime.`}
          </p>
        </div>
      </div>
      <Card>
        <form method="post" action={`/incidents/new?kind=${props.kind}`} class="stack" novalidate>
          <CsrfField token={props.csrf} />
          <ErrorSummary errors={e} />
          <TextField
            id="title"
            label="What people see"
            hint={incident ? 'Like “Widgets are slower than usual”.' : 'Like “Database upgrade”.'}
            value={f.title}
            maxlength={STATUS.titleMax}
            error={errFor(e, 'title')}
          />
          <PartsField value={f.parts} error={errFor(e, 'parts')} />
          {incident ? (
            <>
              <RadioList id="impact" legend="How bad is it?" options={IMPACTS} value={(f as IncidentForm).impact} error={errFor(e, 'impact')} />
              <TextField
                id="started"
                type="datetime-local"
                label="When it started"
                optional
                hint={`Leave it blank for now. In ${zone} time, up to ${STATUS.backdateDays} days back.`}
                value={(f as IncidentForm).started}
                error={errFor(e, 'started')}
              />
            </>
          ) : (
            <>
              <TextField id="starts" type="datetime-local" label="Starts" hint={`In ${zone} time.`} value={(f as MaintenanceForm).starts} error={errFor(e, 'starts')} />
              <TextField id="ends" type="datetime-local" label="Ends" hint={`${STATUS.maxMaintenanceHours} hours at most.`} value={(f as MaintenanceForm).ends} error={errFor(e, 'ends')} />
            </>
          )}
          <TextArea
            id="body"
            label={incident ? 'First update' : 'What stops and what keeps working'}
            hint={`${STATUS.bodyMin} to ${STATUS.bodyMax} characters. Everyone can read it.`}
            value={f.body}
            maxlength={STATUS.bodyMax}
            minChars={STATUS.bodyMin}
            error={errFor(e, 'body')}
          />
          <div class="row">
            <Button>{incident ? 'Post it' : 'Plan it'}</Button>
            <a href="/incidents">Cancel</a>
          </div>
        </form>
      </Card>
    </>
  );
}

export function IncidentPage(props: {
  item: Incident;
  updates: Update[];
  now: Date;
  csrf: string;
  update?: UpdateForm;
  review?: string;
  close?: string;
  errors: FieldError[];
  done?: string;
}) {
  const x = props.item;
  const e = props.errors;
  const phase = x.kind === 'maintenance' ? phaseOf(x, props.now) : null;
  const end = x.kind === 'incident' ? x.endsAt : (x.doneAt ?? x.endsAt);
  return (
    <>
      <div class="desk-head">
        <div>
          <p class="small">
            <a href="/incidents">Status page</a> · {incidentRef(x.id)}
          </p>
          <h1 class="h1">{x.title}</h1>
        </div>
      </div>
      {props.done ? (
        <Alert tone="ok" role="status">
          {props.done}
        </Alert>
      ) : null}
      <Card>
        <KeyValue
          rows={[
            ['Affects', partsText(x)],
            ['How bad', x.kind === 'incident' ? LEVEL_NAME[levelOf(x)] : 'Planned maintenance'],
            [x.kind === 'incident' ? 'Started' : 'Starts', formatMoment(x.startsAt)],
            [x.kind === 'incident' ? 'Fixed' : 'Ends', end ? formatMoment(end) : 'Not yet'],
          ]}
        />
      </Card>
      <Card tag="section" label="Updates">
        <h2 class="h2">Updates</h2>
        <Updates items={props.updates} />
      </Card>

      {x.kind === 'incident' && x.state !== 'resolved' ? (
        <Card tag="section" label="Post an update">
          <h2 class="h2">Post an update</h2>
          <form method="post" action={`/incidents/${x.id}/update`} class="stack" novalidate>
            <CsrfField token={props.csrf} />
            <ErrorSummary errors={e} />
            <RadioList id="state" legend="Where it stands" options={STATES} value={props.update?.state ?? x.state ?? ''} error={errFor(e, 'state')} />
            <SelectField id="impact" label="How bad it is now" options={IMPACTS} value={props.update?.impact ?? x.impact ?? ''} error={errFor(e, 'impact')} />
            <TextArea
              id="body"
              label="Update"
              hint={`${STATUS.bodyMin} to ${STATUS.bodyMax} characters. Choosing Fixed ends it.`}
              value={props.update?.body ?? ''}
              maxlength={STATUS.bodyMax}
              minChars={STATUS.bodyMin}
              error={errFor(e, 'body')}
            />
            <Button>Post the update</Button>
          </form>
        </Card>
      ) : null}

      {x.kind === 'incident' && x.state === 'resolved' ? (
        <Card tag="section" label="Review">
          <h2 class="h2">Review</h2>
          <p class="small">
            {x.review ? 'Shown under Past incidents. Fix it if it’s wrong; the audit log keeps each change.' : `Due ${formatDate(reviewDue(x))}. It shows under Past incidents.`}
          </p>
          <form method="post" action={`/incidents/${x.id}/review`} class="stack" novalidate>
            <CsrfField token={props.csrf} />
            <ErrorSummary errors={e} />
            <TextArea
              id="review"
              label="What happened and what you changed"
              hint={`${STATUS.reviewMin} to ${STATUS.reviewMax} characters. Like “Slower for 22 minutes after a database change. Rolled back; changes now go to 5% of traffic first.”`}
              value={props.review ?? x.review ?? ''}
              maxlength={STATUS.reviewMax}
              minChars={STATUS.reviewMin}
              error={errFor(e, 'review')}
            />
            <Button>{x.review ? 'Save the review' : 'Publish the review'}</Button>
          </form>
        </Card>
      ) : null}

      {phase === 'coming' ? (
        <Card tag="section" label="Cancel">
          <h2 class="h2">Cancel</h2>
          <p class="small">It comes off the public page. The audit log keeps that it was planned.</p>
          <form method="post" action={`/incidents/${x.id}/close`}>
            <CsrfField token={props.csrf} />
            <Button kind="secondary">Cancel this maintenance</Button>
          </form>
        </Card>
      ) : null}
      {phase === 'now' ? (
        <Card tag="section" label="Finish early">
          <h2 class="h2">Finish early</h2>
          <form method="post" action={`/incidents/${x.id}/close`} class="stack" novalidate>
            <CsrfField token={props.csrf} />
            <ErrorSummary errors={e} />
            <TextArea id="body" label="Last update" hint={`${STATUS.bodyMin} to ${STATUS.bodyMax} characters.`} value={props.close ?? ''} maxlength={STATUS.bodyMax} minChars={STATUS.bodyMin} error={errFor(e, 'body')} />
            <Button>Mark it done</Button>
          </form>
        </Card>
      ) : null}
    </>
  );
}
