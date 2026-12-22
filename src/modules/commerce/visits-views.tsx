/** Screen C02: visits NaiView sends to a business's website, checked for bots. */
import { num } from '../../platform/text';
import { Bar, Card, Crumbs, Icon, LinkButton, SelectField } from '../../views/ui';
import type { ListingRow } from '../catalog';
import { ZONES, zoneLabel } from '../../platform/zone';
import { NOT_COUNTED, VISITS, type Visits } from './domain';

const BY = [
  ['page', 'Page'],
  ['country', 'Country'],
  ['device', 'Device'],
] as const;
export type By = (typeof BY)[number][0];
const MAX_ROWS = 8;
const SHOWS = [
  'Counts by day, page, country and device',
  'No IP addresses, emails or names, here or in the CSV',
  'Buyers whose browser asks not to be tracked are counted, but your website gets no click ID for them',
];

const pct = (n: number, of: number) => (of ? `${((n / of) * 100).toFixed(1)}%` : '0%');
const dayLabel = (d: string) => new Intl.DateTimeFormat('en-IN', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' }).format(new Date(`${d}T00:00:00Z`));

function Tile(props: { label: string; value: string; note: string }) {
  return (
    <Card tag="div" class="stat">
      <span class="l">{props.label}</span>
      <span class="n">{props.value}</span>
      <span class="l">{props.note}</span>
    </Card>
  );
}

function Chart(props: { v: Visits; by: By; picked: boolean }) {
  const days = props.v.perDay.slice(-VISITS.chartDays);
  const top = Math.max(...days.map((d) => d.counted), 0);
  const best = days.reduce((a, d) => (d.counted > a.counted ? d : a), days[0]!);
  const step = (n: number) => (top ? Math.round(((n / top) * 100) / 5) * 5 : 0);
  return (
    <Card label="Counted visits, last 14 days">
      <h2 class="h2">Counted visits, last 14 days</h2>
      <figure class="stack stack-sm">
        <figcaption class="small">
          {top ? `${num(days.reduce((t, d) => t + d.counted, 0))} in 14 days. Busiest: ${dayLabel(best.day)}, with ${num(best.counted)}. ` : 'No counted visits in these 14 days. '}
          Days are {zoneLabel(props.v.zone)} time.
        </figcaption>
        <ZonePicker zone={props.v.zone} by={props.by} picked={props.picked} />
        <div class="vchart" aria-hidden="true">
          <span class="vchart-top small">{num(top)}</span>
          <ol class="vbars">
            {days.map((d) => (
              <li title={`${dayLabel(d.day)}: ${num(d.counted)} counted visits`}>
                <i class={`vh${step(d.counted)}`}></i>
              </li>
            ))}
          </ol>
          <ol class="vbars-x small">
            {days.map((d) => (
              <li>{Number(d.day.slice(8))}</li>
            ))}
          </ol>
        </div>
        <details>
          <summary>Show as a table</summary>
          <div class="tbl-wrap">
            <table class="tbl">
              <thead>
                <tr>
                  <th>Day</th>
                  <th class="num">Counted visits</th>
                  <th class="num">Not counted</th>
                </tr>
              </thead>
              <tbody>
                {days.map((d) => (
                  <tr>
                    <td>{dayLabel(d.day)}</td>
                    <td class="num">{num(d.counted)}</td>
                    <td class="num">{num(d.all - d.counted)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
      </figure>
    </Card>
  );
}

/** Days follow the browser's time zone; this changes it for one look. Works without scripts, with a button. */
function ZonePicker(props: { zone: string; by: By; picked: boolean }) {
  const options = ZONES.some(([z]) => z === props.zone) ? ZONES : [[props.zone, zoneLabel(props.zone)] as [string, string], ...ZONES];
  return (
    <form method="get" class="row zone-form">
      {props.by === 'page' ? null : <input type="hidden" name="by" value={props.by} />}
      <SelectField id="tz" label="Time zone" autosubmit value={props.zone} options={options} />
      <button type="submit" class="btn btn-secondary btn-sm" data-js-hide>
        Show
      </button>
      {props.picked ? (
        <a href="?" class="small">
          Use my browser’s time zone
        </a>
      ) : null}
    </form>
  );
}

function Sources(props: { v: Visits; by: By; base: string; zone: string; picked: boolean }) {
  const all = props.by === 'page' ? props.v.byPage : props.by === 'country' ? props.v.byCountry : props.v.byDevice;
  const rows = all.length > MAX_ROWS ? [...all.slice(0, MAX_ROWS - 1), ['Other', all.slice(MAX_ROWS - 1).reduce((t, [, n]) => t + n, 0)] as [string, number]] : all;
  const top = rows[0]?.[1] ?? 0;
  return (
    <Card label="Where the visits came from" id="from">
      <h2 class="h2">Where the visits came from</h2>
      <nav class="seg" aria-label="Group by">
        {BY.map(([k, label]) => (
          <a href={`${props.base}/visits${query(k, props.picked ? props.zone : null)}#from`} aria-current={k === props.by ? 'page' : undefined}>
            {label}
          </a>
        ))}
      </nav>
      {rows.length ? (
        <ul class="meters">
          {rows.map(([label, n]) => (
            <li>
              <span>{label}</span>
              <Bar pct={top ? (n / top) * 100 : 0} tone="teal" />
              <span class="small num">
                {num(n)} · {pct(n, props.v.counted)}
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <p class="p">Nothing counted yet.</p>
      )}
      <p class="small">Out of {num(props.v.counted)} counted visits in the last 30 days.</p>
    </Card>
  );
}

const query = (by: By, zone: string | null) => {
  const q = new URLSearchParams();
  if (by !== 'page') q.set('by', by);
  if (zone) q.set('tz', zone);
  const s = q.toString();
  return s ? `?${s}` : '';
};

export function VisitsPage(props: { listing: ListingRow; v: Visits; by: By; hasLinks: boolean; picked: boolean; guessed: boolean }) {
  const { listing: l, v } = props;
  const base = `/business/listings/${l.slug}`;
  const removed = v.all - v.counted;
  const page = v.byPage[0];
  const phone = v.byDevice.find(([k]) => k === 'Phone')?.[1] ?? 0;
  return (
    <div class="wrap" data-tz-auto={props.guessed ? '' : undefined}>
      <Crumbs items={[{ name: 'Your listings', href: '/business' }, { name: l.name, href: base }, { name: 'Website links', href: `${base}/links` }, { name: 'Visits' }]} />
      <div class="row row-between">
        <div class="stack stack-sm">
          <h1 class="h1">Visits from NaiView</h1>
          <p class="sub">Visits NaiView sends to your website from the Visit website, Pricing and Free trial buttons, checked for bots. Last 30 days.</p>
        </div>
        {v.all ? (
          <LinkButton href={`${base}/visits.csv${props.picked ? `?tz=${encodeURIComponent(v.zone)}` : ''}`} kind="secondary" icon="download">
            Download CSV
          </LinkButton>
        ) : null}
      </div>
      {v.all === 0 ? (
        <Card>
          <h2 class="h2">No visits yet</h2>
          <p class="p">Visits show here when buyers press a button on your listing that leads to your website.</p>
          <div class="row">
            <LinkButton href={`${base}/links`} icon="link">
              {props.hasLinks ? 'See your website links' : 'Add your website link'}
            </LinkButton>
          </div>
        </Card>
      ) : (
        <>
          <div class="cards cards-stats">
            <Tile label="Visits sent to your website" value={num(v.all)} note="Last 30 days" />
            <Tile label="Counted after checks" value={num(v.counted)} note={removed ? `${num(removed)} not counted: bots, previews, repeats` : 'None removed'} />
            <Tile label="Top page" value={page ? page[0] : '—'} note={page ? `${pct(page[1], v.counted)} of counted visits` : 'Nothing counted yet'} />
            <Tile label="On a phone" value={pct(phone, v.counted)} note={`${num(phone)} counted visits`} />
          </div>
          <Chart v={v} by={props.by} picked={props.picked} />
          <div class="two-col">
            <div class="main">
              <Sources v={v} by={props.by} base={base} zone={v.zone} picked={props.picked} />
            </div>
            <div class="side">
              <Card label="Not counted, last 30 days">
                <h2 class="h2">Not counted, last 30 days</h2>
                <ul class="groups">
                  {NOT_COUNTED.map(([k, label, why]) => (
                    <li>
                      <span class="row row-between">
                        <span class="strong">{label}</span>
                        <span class="num">{num(v.notCounted[k])}</span>
                      </span>
                      <span class="small">{why}</span>
                    </li>
                  ))}
                </ul>
              </Card>
              <Card label="What this report shows">
                <h2 class="h2">What this report shows</h2>
                <ul class="checks">
                  {SHOWS.map((t) => (
                    <li>
                      <Icon name="check" size={16} />
                      <span>{t}</span>
                    </li>
                  ))}
                </ul>
              </Card>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
