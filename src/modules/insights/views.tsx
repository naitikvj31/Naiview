/** Screen K10: review insights for a business. */
import { mayOpen } from '../../platform/acting';
import { formatDate, num } from '../../platform/text';
import { Alert, Bar, Card, Chip, Crumbs, Icon, LinkButton } from '../../views/ui';
import type { ListingRow } from '../catalog';
import { biggestDrop, change, type ExtraGroup, type Group, MIN_GROUP, type NeedGroup, pct, PERIODS, type PeriodKey, type SourceMonth, STEPS, type ThumbGroup } from './domain';
import type { Insights } from './service';
import { SOURCE_NAME, SOURCES } from './sources';

const HIDDEN = `Under ${MIN_GROUP}`;

function Tile(props: { label: string; value: string; note: string }) {
  return (
    <Card tag="div" class="stat">
      <span class="l">{props.label}</span>
      <span class="n">{props.value}</span>
      <span class="l">{props.note}</span>
    </Card>
  );
}

function Funnel(props: { i: Insights; base: string }) {
  const f = props.i.funnel;
  const drop = biggestDrop(f);
  return (
    <Card label="One-time links: from sent to published">
      <h2 class="h2">One-time links: from sent to published</h2>
      {f.sent === 0 ? (
        <p class="p">No one-time links sent in the last {PERIODS[props.i.period].label}.</p>
      ) : (
        <>
          <ul class="meters">
            {STEPS.map(([k, label]) => (
              <li>
                <span>{label}</span>
                <Bar pct={(f[k] / f.sent) * 100} tone="teal" />
                <span class="small num">
                  {num(f[k])} · {pct(f[k] / f.sent)}
                </span>
              </li>
            ))}
          </ul>
          {drop ? (
            <Alert tone="teal">
              Most people stop between {drop.from} and {drop.to} ({num(drop.a)} → {num(drop.b)}). {drop.tip}
            </Alert>
          ) : null}
          <p class="small">Opened counts people who pressed Start my review. A mail scanner opening the link doesn’t count.</p>
        </>
      )}
      {mayOpen(`${props.base}/invites`) ? (
        <div class="row">
          <LinkButton href={`${props.base}/invites`} kind="secondary" icon="mail">
            One-time links
          </LinkButton>
        </div>
      ) : null}
    </Card>
  );
}

function Parts(props: { parts: Group[] }) {
  return (
    <Card label="Stars for each part">
      <h2 class="h2">Stars for each part</h2>
      <ul class="meters meters-parts">
        {props.parts.map((g) => (
          <li>
            <span class="stack stack-xs">
              <span>{g.label}</span>
              <span class="small">{g.count === null ? `${HIDDEN} answers` : `${num(g.count)} answers`}</span>
            </span>
            <strong class="num">{g.avg === null ? '—' : g.avg.toFixed(1)}</strong>
            <Bar pct={g.avg === null ? 0 : (g.avg / 5) * 100} tone="teal" />
          </li>
        ))}
      </ul>
      <p class="small">“Didn’t use it” isn’t an answer, so each part can have fewer answers than reviews.</p>
    </Card>
  );
}

function Needs(props: { needs: NeedGroup[] }) {
  if (!props.needs.length) return null;
  return (
    <Card label="Does it do the job">
      <div class="stack stack-xs">
        <h2 class="h2">Does it do the job</h2>
        <p class="small">What reviewers answered for each need of your category. Buyers rank products by these answers.</p>
      </div>
      <div>
        {props.needs.map((g) => (
          <div class="part-row">
            <span class="label">
              {g.label} {g.promised ? <Chip tone="teal">Promised</Chip> : null}
            </span>
            {g.works === null ? <span class="small">{HIDDEN} answers</span> : <strong class={`works ${g.works >= 0.8 ? 'works-ok' : g.works < 0.5 ? 'works-bad' : ''}`}>{pct(g.works)} say it works · {num(g.count!)} answers</strong>}
          </div>
        ))}
      </div>
    </Card>
  );
}

function Features(props: { features: ThumbGroup[] }) {
  if (!props.features.length) return null;
  return (
    <Card label="Features">
      <div class="stack stack-xs">
        <h2 class="h2">Features</h2>
        <p class="small">Thumbs up or down from reviewers, on the features your listing names.</p>
      </div>
      <div>
        {props.features.map((g) => (
          <div class="part-row">
            <span class="label">{g.label}</span>
            {g.liked === null ? <span class="small">{HIDDEN} thumbs</span> : <strong class={`works ${g.liked >= 0.8 ? 'works-ok' : g.liked < 0.5 ? 'works-bad' : ''}`}>{pct(g.liked)} liked it · {num(g.count!)} thumbs</strong>}
          </div>
        ))}
      </div>
    </Card>
  );
}

function Extras(props: { extras: ExtraGroup[] }) {
  if (!props.extras.length) return null;
  return (
    <Card label="Extra questions">
      <div class="stack stack-xs">
        <h2 class="h2">Extra questions</h2>
        <p class="small">Optional questions NaiView asks in your category. Only your team sees these totals; they aren’t on your product page or in your rating.</p>
      </div>
      <div>
        {props.extras.map((g) => (
          <div class="part-row">
            <span class="label">
              {g.label} {g.asked ? null : <Chip tone="neutral">No longer asked</Chip>}
            </span>
            {g.value === null ? (
              <span class="small">{HIDDEN} answers</span>
            ) : g.kind === 'stars' ? (
              <strong>
                {g.value.toFixed(1)} of 5 · {num(g.count!)} answers
              </strong>
            ) : (
              <strong class={`works ${g.value >= 0.8 ? 'works-ok' : g.value < 0.5 ? 'works-bad' : ''}`}>
                {pct(g.value)} liked it · {num(g.count!)} answers
              </strong>
            )}
          </div>
        ))}
      </div>
    </Card>
  );
}

const MONTH = new Intl.DateTimeFormat('en-GB', { month: 'short', year: 'numeric', timeZone: 'UTC' });

function SourceMonths(props: { months: SourceMonth[] }) {
  const { months } = props;
  if (!months.some((m) => m.sources.length)) return null;
  const top = Math.max(...months.map((m) => m.sources.reduce((a, g) => a + (g.count ?? 0), 0)));
  return (
    <Card label="New reviews by source">
      <div class="row row-between">
        <h2 class="h2">New reviews by source</h2>
        <ul class="src-legend" aria-hidden="true">
          {SOURCES.map((s) => (
            <li>
              <i class={`src-${s}`}></i>
              {SOURCE_NAME[s]}
            </li>
          ))}
        </ul>
      </div>
      <ul class="src-list">
        {months.map((m) => (
          <li>
            <span class="src-head">
              <span class="strong">{MONTH.format(m.from)}</span>
              <span class="small">{m.sources.length ? m.sources.map((g) => `${g.label} ${g.count === null ? HIDDEN.toLowerCase() : num(g.count)}`).join(' · ') : 'No reviews'}</span>
            </span>
            <span class="src-bar" aria-hidden="true">
              {m.sources.map((g) => (g.count === null ? null : <i class={`w${Math.max(1, Math.floor((g.count / top) * 100))} src-${g.key}`}></i>))}
            </span>
          </li>
        ))}
      </ul>
      <p class="small">The last {months.length} months, whichever period you chose. A source with fewer than {MIN_GROUP} reviews in a month has no bar.</p>
    </Card>
  );
}

function Sources(props: { i: Insights }) {
  const { sources } = props.i.now;
  const inc = props.i.incentive;
  return (
    <Card label="Where reviews came from">
      <h2 class="h2">Where reviews came from</h2>
      <ul class="groups">
        {sources.map((g) => (
          <li>
            <span>{g.label}</span>
            <span class="small">{g.count === null ? `${HIDDEN} reviews` : `${num(g.count)} reviews · ${g.avg!.toFixed(1)} average`}</span>
          </li>
        ))}
      </ul>
      {props.i.invited ? (
        <>
          <h3 class="h3">How you invited them</h3>
          <ul class="groups">
            {props.i.invited.map((g) => (
              <li>
                <span>{g.label}</span>
                <span class="small">
                  {num(g.count!)} reviews · {g.avg!.toFixed(1)} average
                </span>
              </li>
            ))}
          </ul>
        </>
      ) : null}
      {inc.overShare ? (
        <Alert tone="warn">More than half of your reviews in the last 90 days are incentivized ({pct(inc.share)}).</Alert>
      ) : inc.gated ? (
        <Alert tone="warn">Incentivized reviews average {inc.gap!.toFixed(1)} stars above the rest in the last 90 days.</Alert>
      ) : (
        <Alert tone="ok">Incentivized reviews in the last 90 days: {inc.incentivized === null ? HIDDEN.toLowerCase() : `${num(inc.incentivized)}, ${pct(inc.share)}`}. Under the 50% limit.</Alert>
      )}
    </Card>
  );
}

function Sizes(props: { sizes: Group[] }) {
  return (
    <Card label="By company size">
      <h2 class="h2">By company size</h2>
      {props.sizes.length === 0 ? (
        <p class="p">No reviewer said their company size in this period.</p>
      ) : (
        <ul class="groups">
          {props.sizes.map((g) => (
            <li>
              <span>{g.label}</span>
              <span class="small">{g.count === null ? 'Hidden: fewer than 5 reviews' : `${g.avg!.toFixed(1)} average · ${num(g.count)} reviews`}</span>
            </li>
          ))}
        </ul>
      )}
      <p class="small">A group with fewer than 5 reviews is hidden, so nobody can work out who said what.</p>
    </Card>
  );
}

function Uses(props: { csv: string }) {
  const items = [
    'Only published reviews. Nothing about a review shows here before it is published',
    'Never who gave which stars: you see totals, and groups of 5 or more',
    'Opened comes from the link itself, not from tracking the customer anywhere else',
    'The CSV has stars, parts, thumbs, extra questions, dates and labels. No names, emails or phone numbers',
  ];
  return (
    <Card label="What these numbers use">
      <h2 class="h2">What these numbers use</h2>
      <ul class="checks">
        {items.map((t) => (
          <li>
            <Icon name="shield" size={16} />
            <span>{t}</span>
          </li>
        ))}
      </ul>
      <LinkButton href={props.csv} kind="secondary" icon="download">
        Download CSV
      </LinkButton>
      <p class="small">The download link works for 24 hours.</p>
    </Card>
  );
}

export function InsightsPage(props: { listing: ListingRow; i: Insights; csv: string }) {
  const { listing: l, i } = props;
  const n = i.now;
  const b = i.before;
  const base = `/business/listings/${l.slug}`;
  const label = PERIODS[i.period].label;
  const f = i.funnel;
  const periods = Object.entries(PERIODS) as [PeriodKey, (typeof PERIODS)[PeriodKey]][];
  return (
    <div class="wrap">
      <Crumbs items={[{ name: 'Your listings', href: '/business' }, { name: l.name, href: base }, { name: 'Reviews', href: mayOpen(`${base}/reviews`) ? `${base}/reviews` : undefined }, { name: 'Insights' }]} />
      <div class="row row-between">
        <div class="stack stack-sm">
          <h1 class="h1">Review insights</h1>
          <p class="sub">What reviewers say in stars and parts, and how one-time links turn into reviews.</p>
        </div>
        {mayOpen(`${base}/reviews`) ? (
          <LinkButton href={`${base}/reviews?show=all`} kind="secondary">
            All reviews
          </LinkButton>
        ) : null}
      </div>
      <div class="row">
        <nav class="seg" aria-label="Period">
          {periods.map(([k, p]) => (
            <a href={`${base}/insights?period=${k}`} aria-current={k === i.period ? 'page' : undefined}>
              {p.label}
            </a>
          ))}
        </nav>
        <span class="small">
          {formatDate(i.from)} to {formatDate(i.to)}, compared with the {label} before.
        </span>
      </div>
      <div class="cards cards-stats">
        <Tile label="Average stars" value={n.avg === null ? '—' : n.avg.toFixed(1)} note={n.avg === null ? `Shows at ${MIN_GROUP} reviews` : (change(n.avg, b.avg) ?? `Under ${MIN_GROUP} reviews before`)} />
        <Tile label="Published reviews" value={num(n.count)} note={`${num(b.count)} in the ${label} before`} />
        <Tile
          label="Would recommend"
          value={n.recommend === null ? '—' : pct(n.recommend)}
          note={n.recommend === null ? `Shows at ${MIN_GROUP} reviews` : (change(n.recommend * 100, b.recommend === null ? null : b.recommend * 100, (x) => `${Math.round(x)}%`) ?? 'Chose 9 or 10 out of 10')}
        />
        <Tile label="Link to published" value={f.sent ? pct(f.published / f.sent) : '—'} note={f.sent ? `${num(f.published)} of ${num(f.sent)} links` : 'No links sent'} />
      </div>
      <div class="two-col">
        <div class="main">
          <Funnel i={i} base={base} />
          <SourceMonths months={i.sourceMonths} />
          <Parts parts={n.parts} />
          <Needs needs={n.needs} />
          <Features features={n.features} />
          <Extras extras={n.extras} />
        </div>
        <div class="side">
          <Sources i={i} />
          <Sizes sizes={n.sizes} />
          <Uses csv={props.csv} />
        </div>
      </div>
    </div>
  );
}
