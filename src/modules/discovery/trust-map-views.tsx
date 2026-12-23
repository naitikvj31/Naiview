/** Trust Map pages (G02). The chart is plain SVG with links, so it needs no script and no stylesheet of its own. */
import { formatDate, num } from '../../platform/text';
import { Alert, Button, Card, Chip, Crumbs, CsrfField, ErrorSummary, errFor, KeyValue, LinkButton, SelectField, TextArea, TextField } from '../../views/ui';
import type { CategoryRow } from '../catalog';
import { PARTS } from '../reviews';
import type { MapLeftOut, MapPoint } from './tables';
import { MAP, type MapSize, periodLabel, type QuestionForm, questionNumber, SIZES, type TrustMap, zoneOf } from './trust-map';

export interface OnMap {
  slug: string;
  name: string;
  point: MapPoint;
  /** A comparison with a neighbour on the map, when there is one. */
  compare: string | null;
}

export interface OffMap {
  slug: string;
  name: string;
  /** Null for a product listed after the map was built. */
  left: MapLeftOut | null;
}

const PART_LABEL = new Map(PARTS);

const METHOD: [string, string][] = [
  ['Satisfaction', 'Adjusted score 60%, part ratings (everyday use, support, value for money) 40%.'],
  ['Market presence', 'Reviews in 12 months 40%, review growth 20%, buyer interest on NaiView 25%, company size 15%.'],
  ['How it is scaled', 'Each measure is placed between the lowest and highest product in the category, from 0 to 100.'],
  ['Who is on it', `At least ${MAP.minReviews} published reviews in 12 months, half of them proof-verified.`],
  ['What never counts', 'Plan, ads, sponsorship or badge licences. Reviews waiting for a check, or taken down.'],
  ['When it changes', 'Every quarter, on these rules. A data error is fixed sooner, with a note on this page.'],
];

export const mapPath = (slug: string) => `/categories/${slug}/trust-map`;

function viewHref(slug: string, size: MapSize, view: 'map' | 'table'): string {
  const p = new URLSearchParams();
  if (size !== 'all') p.set('size', size);
  if (view === 'table') p.set('view', 'table');
  return p.size ? `${mapPath(slug)}?${p}` : mapPath(slug);
}

function why(p: MapPoint): string {
  const verified = `${p.verifiedPct}% of counted reviews are proof-verified.`;
  if (!p.best) return verified;
  return `Reviewers rate ${(PART_LABEL.get(p.best.part as never) ?? p.best.part).toLowerCase()} highest, ${p.best.avg.toFixed(1)} of 5. ${verified}`;
}

function leftReason(o: MapLeftOut | null, who: string, all: boolean): string {
  if (!o) return 'Listed after this map was made';
  if (o.rule === 'unverified') return `Only ${o.verifiedPct}% of its reviews are proof-verified (level L2 or above); needs half`;
  const from = all ? 'published reviews' : `reviews from ${who}`;
  return o.n === 0 ? `No ${from} in the last 12 months; needs ${MAP.minReviews}` : `${num(o.n)} ${o.n === 1 ? from.replace('reviews', 'review') : from} in the last 12 months; needs ${MAP.minReviews}`;
}

const clamp = (v: number) => Math.max(0, Math.min(100, v));

/**
 * Drawn in percentages with no viewBox, so the text keeps its size on every screen while the plot stretches to fit.
 * Labels sit on the side of the dot that has more room.
 */
function Chart(props: { title: string; points: OnMap[] }) {
  return (
    <svg width="100%" height="360" role="group" aria-labelledby="tm-title tm-desc">
      <title id="tm-title">{props.title}</title>
      <desc id="tm-desc">Satisfaction runs up, market presence runs right. Each product links to its numbers.</desc>
      <rect x="0" y="0" width="50%" height="50%" fill="#F3F8F8" />
      <rect x="50%" y="0" width="50%" height="50%" fill="#E4F1F0" />
      <rect x="0" y="50%" width="50%" height="50%" fill="#F9FAFB" />
      <rect x="50%" y="50%" width="50%" height="50%" fill="#F3F4F6" />
      <line x1="50%" y1="0" x2="50%" y2="100%" stroke="#D0D5DD" stroke-dasharray="4 4" />
      <line x1="0" y1="50%" x2="100%" y2="50%" stroke="#D0D5DD" stroke-dasharray="4 4" />
      <g font-size="13" font-weight="600" fill="#475467">
        <text x="10" y="22">
          Fan favourites
        </text>
        <text x="100%" dx="-10" y="22" text-anchor="end">
          Proven leaders
        </text>
        <text x="10" y="100%" dy="-12">
          Ones to watch
        </text>
        <text x="100%" dx="-10" y="100%" dy="-12" text-anchor="end">
          Established names
        </text>
      </g>
      {props.points.map((d) => {
        // Kept clear of the zone names in the top and bottom rows.
        const x = 5 + clamp(d.point.pres) * 0.9;
        const y = 12 + (100 - clamp(d.point.sat)) * 0.76;
        const left = x > 55;
        return (
          <a href={`#p-${d.slug}`} aria-label={`${d.name}: satisfaction ${d.point.sat}, market presence ${d.point.pres}, ${zoneOf(d.point.sat, d.point.pres)}`}>
            <circle cx={`${x}%`} cy={`${y}%`} r="8" fill="#0F5F5C" stroke="#FFFFFF" stroke-width="2" />
            <text x={`${x}%`} dx={left ? -14 : 14} y={`${y}%`} dy="5" text-anchor={left ? 'end' : 'start'} font-size="14" font-weight="600" fill="#101828">
              {d.name}
            </text>
          </a>
        );
      })}
    </svg>
  );
}

function ProductCard(props: { d: OnMap; who: string }) {
  const { d } = props;
  return (
    <Card tag="article" id={`p-${d.slug}`} label={d.name}>
      <div class="row row-between">
        <h2 class="h3">
          <a href={`/products/${d.slug}`}>{d.name}</a>
        </h2>
        <Chip tone="teal">{zoneOf(d.point.sat, d.point.pres)}</Chip>
      </div>
      <KeyValue
        rows={[
          ['Satisfaction', `${d.point.sat} of 100`],
          ['Market presence', `${d.point.pres} of 100`],
          ['Reviews counted', `${num(d.point.n)} from ${props.who}, last 12 months`],
        ]}
      />
      <p class="p">{why(d.point)}</p>
      <div class="row">
        <LinkButton href={`/products/${d.slug}/reviews`} kind="secondary" size="sm">
          Read reviews
        </LinkButton>
        {d.compare ? (
          <LinkButton href={d.compare} kind="ghost" size="sm">
            Compare
          </LinkButton>
        ) : null}
      </div>
    </Card>
  );
}

export function TrustMapPage(props: { category: CategoryRow; map: TrustMap; size: MapSize; view: 'map' | 'table'; onMap: OnMap[]; offMap: OffMap[] }) {
  const c = props.category;
  const m = props.map;
  const size = SIZES.find((s) => s.key === props.size)!;
  const title = `${c.name} Trust Map, ${periodLabel(m.period)}`;
  return (
    <div class="wrap">
      <Crumbs items={[{ name: 'Home', href: '/' }, { name: 'Categories', href: '/categories' }, { name: c.name, href: `/categories/${c.slug}` }, { name: 'Trust Map' }]} />
      <div class="stack stack-sm">
        <h1 class="h1">{title}</h1>
        <p class="sub">Where each product stands on verified satisfaction and market presence. Updated {formatDate(m.builtAt)}. Payments never change a position.</p>
      </div>
      {m.changes.length ? (
        <Alert tone="info" title="Fixed this quarter">
          <ul>
            {m.changes.map((x) => (
              <li>
                {formatDate(new Date(x.at))}: {x.text}
              </li>
            ))}
          </ul>
        </Alert>
      ) : null}
      <div class="row row-between">
        <nav class="tabs" aria-label="Company size of reviewers">
          {SIZES.map((s) => (
            <a href={viewHref(c.slug, s.key, props.view)} aria-current={s.key === props.size ? 'page' : undefined}>
              {s.tab}
            </a>
          ))}
        </nav>
        <nav class="tabs" aria-label="Show as">
          <a href={viewHref(c.slug, props.size, 'map')} aria-current={props.view === 'map' ? 'page' : undefined}>
            Map
          </a>
          <a href={viewHref(c.slug, props.size, 'table')} aria-current={props.view === 'table' ? 'page' : undefined}>
            Table
          </a>
        </nav>
      </div>
      {props.onMap.length === 0 ? (
        <Card>
          <h2 class="h2">No product is on this map yet</h2>
          <p class="p">
            A product needs {MAP.minReviews} published reviews from {size.who} in the last 12 months, with at least half of them proof-verified. The list below shows how far each one is.
          </p>
        </Card>
      ) : props.view === 'table' ? (
        <div class="tbl-wrap">
          <table class="tbl">
            <caption class="visually-hidden">{title}, reviews from {size.who}</caption>
            <thead>
              <tr>
                <th scope="col">Product</th>
                <th scope="col">Zone</th>
                <th scope="col" class="num">
                  Satisfaction
                </th>
                <th scope="col" class="num">
                  Market presence
                </th>
                <th scope="col" class="num">
                  Reviews counted
                </th>
              </tr>
            </thead>
            <tbody>
              {props.onMap.map((d) => (
                <tr>
                  <th scope="row">
                    <a href={`/products/${d.slug}/reviews`}>{d.name}</a>
                  </th>
                  <td>{zoneOf(d.point.sat, d.point.pres)}</td>
                  <td class="num">{d.point.sat}</td>
                  <td class="num">{d.point.pres}</td>
                  <td class="num">{num(d.point.n)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div class="two-col">
          <div class="main">
            <Card label="The map">
              <Chart title={title} points={props.onMap} />
              <ul class="small stack stack-xs">
                <li>↑ Satisfaction: adjusted score and part ratings from verified reviews.</li>
                <li>→ Market presence: review volume and growth, buyer interest, company size.</li>
              </ul>
            </Card>
          </div>
          <div class="side">
            {props.onMap.map((d) => (
              <ProductCard d={d} who={size.who} />
            ))}
          </div>
        </div>
      )}
      <Card label="Not on the map this quarter">
        <div class="stack stack-xs">
          <h2 class="h2">Not on the map this quarter</h2>
          <p class="small">Every product in the category is listed. These miss a published rule.</p>
        </div>
        {props.offMap.length ? (
          <ul class="stack stack-sm">
            {props.offMap.map((o) => (
              <li>
                <a href={`/products/${o.slug}`} class="strong">
                  {o.name}
                </a>
                <br />
                <span class="small">{leftReason(o.left, size.who, props.size === 'all')}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p class="p">Every product in the category is on the map.</p>
        )}
      </Card>
      <div class="two-col">
        <div class="main">
          <Card label="How the map is made">
            <h2 class="h2">How the map is made</h2>
            <dl class="stack stack-sm">
              {METHOD.map(([k, v]) => (
                <div>
                  <dt class="small">{k}</dt>
                  <dd class="p">{v}</dd>
                </div>
              ))}
            </dl>
            <p class="small">
              Review growth compares the last 6 months with the 6 before. Buyer interest counts visits to a product’s website from NaiView, and demo or pricing requests. Company size is the team size its
              listing states.
            </p>
          </Card>
        </div>
        <div class="side">
          <Card label="Think a position is wrong?">
            <h2 class="h2">Think a position is wrong?</h2>
            <p class="p">We fix data errors only. We never move a product for payment.</p>
            <div>
              <LinkButton href={`${mapPath(c.slug)}/question`} kind="secondary">
                Tell the research team
              </LinkButton>
            </div>
          </Card>
        </div>
      </div>
    </div>
  );
}

export function MapQuestionPage(props: {
  category: CategoryRow;
  products: [string, string][];
  csrf: string;
  form: QuestionForm;
  errors: { field: string; message: string }[];
  sent?: number;
  refused?: string;
}) {
  const c = props.category;
  const f = props.form;
  return (
    <div class="wrap wrap-narrow">
      <Crumbs items={[{ name: 'Home', href: '/' }, { name: c.name, href: `/categories/${c.slug}` }, { name: 'Trust Map', href: mapPath(c.slug) }, { name: 'A question' }]} />
      <div class="stack stack-sm">
        <h1 class="h1">Think a position is wrong?</h1>
        <p class="sub">Tell the research team what looks wrong on the {c.name} Trust Map. We fix data errors only. We never move a product for payment.</p>
      </div>
      {props.sent ? (
        <Alert tone="ok" title={`Sent as ${questionNumber(props.sent)}`} role="status">
          The research team replies by email within 5 working days. If the data was wrong, we fix the map and note the change on it. <a href={mapPath(c.slug)}>Back to the map</a>
        </Alert>
      ) : null}
      {props.refused ? (
        <Alert tone="bad" role="alert">
          {props.refused}
        </Alert>
      ) : null}
      <Card label="Your question">
        <form method="post" action={`${mapPath(c.slug)}/question`} class="stack" novalidate>
          <CsrfField token={props.csrf} />
          <ErrorSummary errors={props.errors} title={props.errors.length === 1 ? 'Fix 1 thing to send:' : `Fix ${props.errors.length} things to send:`} />
          <SelectField id="product" label="Product" options={props.products} value={f.product} error={errFor(props.errors, 'product')} />
          <TextArea
            id="text"
            label="What looks wrong?"
            hint={`${MAP.questionMin} to ${MAP.questionMax} characters. Point to the reviews or data.`}
            value={f.text}
            error={errFor(props.errors, 'text')}
            rows={5}
            maxlength={MAP.questionMax}
            minChars={MAP.questionMin}
          />
          <TextField id="email" label="Work email" type="email" hint="So the team can reply and check who is asking." value={f.email} error={errFor(props.errors, 'email')} maxlength={254} autocomplete="email" inputmode="email" />
          <div>
            <Button>Send to the research team</Button>
          </div>
        </form>
        <p class="small">We use your email only to answer you, and delete the question a year after it arrives.</p>
      </Card>
    </div>
  );
}
