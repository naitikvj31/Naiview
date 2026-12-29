/** The public status page (Q03). Bars are plain SVG, so the page needs no script or stylesheet of its own. */
import type { Child } from 'hono/jsx';
import { formatDayMonth, formatMoment, listText, plural } from '../../platform/text';
import { ZONES, zoneLabel } from '../../platform/zone';
import { Alert, Card, Chip, SelectField, type Tone } from '../../views/ui';
import { dayDate, historyOf, type Incident, isState, LEVEL_NAME, type Level, levelOf, PARTS, partName, partsNow, phaseOf, STATUS, stateName, worstLevel } from './domain';
import type { StatusData, Update } from './service';

export const PATH = '/status';
export const FEED = '/status/feed.atom';

const FILL: Record<Level, string> = { ok: '#079455', maintenance: '#667085', slow: '#DC6803', partial: '#D92D20', down: '#912018' };
export const TONE: Record<Level, Tone> = { ok: 'ok', maintenance: 'blue', slow: 'warn', partial: 'bad', down: 'bad' };

/** "Widgets, Emails and Sign-in and accounts". */
export const partsText = (x: Incident): string => listText(x.parts.map(partName));

export function updateLabel(state: string): string {
  if (isState(state)) return stateName(state);
  return state === 'planned' ? 'Planned' : state === 'done' ? 'Done' : state;
}

export function Updates(props: { items: Update[] }) {
  return (
    <ul class="stack stack-sm">
      {props.items.map((u) => (
        <li>
          <p class="small">
            <span class="strong">{updateLabel(u.state)}</span> · <time datetime={u.at.toISOString()}>{formatMoment(u.at)}</time>
          </p>
          <p class="p pre">{u.body}</p>
        </li>
      ))}
    </ul>
  );
}

function Banner(props: { live: Incident[]; maintenance: Incident[]; now: Date }) {
  const worst = worstLevel(props.live.map(levelOf));
  const updated = <>Updated {formatMoment(props.now)}.</>;
  if (props.live.length) {
    const title = props.live.length === 1 ? props.live[0]!.title : `${plural(props.live.length, 'problem')} right now`;
    const hit = PARTS.filter(([k]) => props.live.some((x) => x.parts.includes(k)));
    return (
      <Alert tone={worst === 'slow' ? 'warn' : 'bad'} title={title} role="status">
        {updated} Affects {listText(hit.map(([, n]) => n))}.{hit.length < PARTS.length ? ' Everything else is working.' : ''}
      </Alert>
    );
  }
  if (props.maintenance.length) {
    const m = props.maintenance[0]!;
    return (
      <Alert tone="info" title={`Planned maintenance until ${formatMoment(m.doneAt ?? m.endsAt!)}`} role="status">
        {updated} {partsText(m)} {m.parts.length === 1 ? 'is' : 'are'} paused. Everything else is working.
      </Alert>
    );
  }
  return (
    <Alert tone="ok" title="All systems working" role="status">
      {updated} Our team posts every problem here as soon as we know of it.
    </Alert>
  );
}

/** 90 thin bars; a day with a problem says what it was. */
function Bars(props: { name: string; days: { day: string; level: Level; notes: string[] }[]; zone: string }) {
  const bad = props.days.filter((d) => d.level !== 'ok').length;
  return (
    <svg viewBox={`0 0 ${STATUS.days * 5} 32`} width="100%" height="32" preserveAspectRatio="none" role="img" aria-label={`${props.name}, last ${STATUS.days} days: ${bad ? plural(bad, 'day') + ' with a problem' : 'no problems'}`}>
      <path fill={FILL.ok} d={props.days.map((d, i) => (d.level === 'ok' ? `M${i * 5} 0h3v32h-3z` : '')).join('')} />
      {props.days.map((d, i) =>
        d.level === 'ok' ? null : (
          <rect x={i * 5} y="0" width="3" height="32" fill={FILL[d.level]}>
            <title>{`${formatDayMonth(dayDate(props.zone, d.day))}: ${d.notes.join('; ')}`}</title>
          </rect>
        ),
      )}
    </svg>
  );
}

function ZonePicker(props: { zone: string; picked: boolean }) {
  // A browser may still say Asia/Calcutta: that is the India already on the list, not one more.
  const listed = ZONES.find(([z, label]) => z === props.zone || label === zoneLabel(props.zone))?.[0];
  const options = listed ? ZONES : [[props.zone, zoneLabel(props.zone)] as [string, string], ...ZONES];
  return (
    <form method="get" action={PATH} class="row">
      <SelectField id="tz" label="Times in" autosubmit value={listed ?? props.zone} options={options} />
      <button type="submit" class="btn btn-secondary btn-sm" data-js-hide>
        Show
      </button>
      {props.picked ? (
        <a href={PATH} class="small">
          Use my time zone
        </a>
      ) : null}
    </form>
  );
}

function Section(props: { title: string; children: Child }) {
  return (
    <Card tag="section" label={props.title}>
      <h2 class="h2">{props.title}</h2>
      {props.children}
    </Card>
  );
}

export function StatusPage(props: { data: StatusData; now: Date; zone: string; picked: boolean }) {
  const { items, updates } = props.data;
  const now = props.now;
  const live = items.filter((x) => x.kind === 'incident' && x.state !== 'resolved' && x.startsAt <= now);
  const maintenanceNow = items.filter((x) => x.kind === 'maintenance' && phaseOf(x, now) === 'now');
  const coming = items.filter((x) => x.kind === 'maintenance' && phaseOf(x, now) === 'coming').sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime());
  const levels = partsNow(items, now);
  const history = historyOf(items, now, props.zone);
  const past = items.filter((x) => x.kind === 'incident' && x.state === 'resolved' && x.review).slice(0, STATUS.pastShown);
  const rows = items.filter((x) => (x.kind === 'incident' ? x.state === 'resolved' : phaseOf(x, now) === 'done'));
  return (
    <div class="wrap stack">
      <div class="stack stack-sm">
        <h1 class="h1">NaiView status</h1>
        <p class="sub">Is NaiView working? Problems and planned work, as they happen.</p>
      </div>
      <Banner live={live} maintenance={maintenanceNow} now={now} />

      {[...live, ...maintenanceNow].map((x) => (
        <Card tag="section" label={x.title}>
          <div class="row row-between">
            <h2 class="h3">{x.title}</h2>
            <Chip tone={TONE[levelOf(x)]}>{x.kind === 'incident' ? LEVEL_NAME[levelOf(x)] : 'In progress'}</Chip>
          </div>
          <p class="small">
            Affects {partsText(x)}. Started <time datetime={x.startsAt.toISOString()}>{formatMoment(x.startsAt)}</time>.
          </p>
          <Updates items={updates.get(x.id) ?? []} />
        </Card>
      ))}

      <Card tag="section" label={`Each part of NaiView, last ${STATUS.days} days`}>
        <div class="row row-between">
          <h2 class="h2">Each part of NaiView, last {STATUS.days} days</h2>
          <ZonePicker zone={props.zone} picked={props.picked} />
        </div>
        <ul class="stack">
          {history.map((h) => (
            <li class="stack stack-sm">
              <div class="row row-between">
                <h3 class="h3">{partName(h.part)}</h3>
                <Chip tone={TONE[levels[h.part]]}>{LEVEL_NAME[levels[h.part]]}</Chip>
              </div>
              <Bars name={partName(h.part)} days={h.days} zone={props.zone} />
              <p class="row row-between small">
                <span>{STATUS.days} days ago</span>
                <span class="strong">{h.uptime} up</span>
                <span>Today</span>
              </p>
              <p class="small">{h.last ? `Last problem: ${formatDayMonth(dayDate(props.zone, h.last.day))}, ${h.last.text}.` : `No problems in ${STATUS.days} days.`}</p>
            </li>
          ))}
        </ul>
        <details>
          <summary>Show as a table</summary>
          {rows.length ? (
            <div class="tbl-wrap">
              <table class="tbl">
                <thead>
                  <tr>
                    <th>Date</th>
                    <th>Part of NaiView</th>
                    <th>What happened</th>
                    <th>How long</th>
                    <th>Details</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((x) => {
                    const end = x.kind === 'incident' ? x.endsAt! : (x.doneAt ?? x.endsAt!);
                    const last = (updates.get(x.id) ?? [])[0];
                    return (
                      <tr>
                        <td>{formatDayMonth(x.startsAt)}</td>
                        <td>{partsText(x)}</td>
                        <td>{x.kind === 'incident' ? LEVEL_NAME[levelOf(x)] : 'Planned maintenance'}</td>
                        <td>{Math.max(1, Math.round((end.getTime() - x.startsAt.getTime()) / 60_000))} min</td>
                        <td>{x.review ?? last?.body ?? ''}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ) : (
            <p class="p">Nothing went wrong in these {STATUS.days} days.</p>
          )}
        </details>
      </Card>

      {coming.length ? (
        <Section title="Planned maintenance">
          <ul class="stack">
            {coming.map((m) => (
              <li class="stack stack-sm">
                <div class="row row-between">
                  <h3 class="h3">{m.title}</h3>
                  <Chip tone="neutral">Coming up</Chip>
                </div>
                <p class="small">
                  <time datetime={m.startsAt.toISOString()}>{formatMoment(m.startsAt)}</time> to <time datetime={m.endsAt!.toISOString()}>{formatMoment(m.endsAt!)}</time> · {partsText(m)}
                </p>
                <p class="p pre">{(updates.get(m.id) ?? []).at(-1)?.body}</p>
              </li>
            ))}
          </ul>
        </Section>
      ) : null}

      {past.length ? (
        <Section title="Past incidents">
          <ul class="stack">
            {past.map((x) => (
              <li class="stack stack-sm">
                <h3 class="h3">
                  {formatDayMonth(x.startsAt)} · {partsText(x)}
                </h3>
                <p class="p pre">{x.review}</p>
              </li>
            ))}
          </ul>
          <p class="small">Each incident gets a written review within {STATUS.reviewWorkingDays} working days.</p>
        </Section>
      ) : null}

      <Section title="Get updates">
        <p class="p">
          <a href={FEED}>Status feed (Atom)</a>. Works in any feed reader. No sign-up.
        </p>
      </Section>

      <Section title="About this page">
        <ul class="stack stack-sm">
          {[
            ['How we know', 'Our team posts each problem here as soon as we find it, and updates it until it’s fixed.'],
            ['What counts', 'Down and partly down count against uptime. Slower than usual and planned maintenance don’t.'],
            ['Planned maintenance', `Posted at least ${STATUS.noticeHours} hours ahead. Anything else counts as a problem.`],
            ['If this page won’t open', 'NaiView is down. Email support@naiview.com.'],
          ].map(([k, v]) => (
            <li class="p">
              <span class="strong">{k}.</span> {v}
            </li>
          ))}
        </ul>
      </Section>
    </div>
  );
}
