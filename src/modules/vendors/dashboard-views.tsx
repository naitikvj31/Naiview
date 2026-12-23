/** Screen S03: what a business checks first. Numbers come from live reviews, counted visits and buyer requests. */
import { formatDayMonth, num, plural } from '../../platform/text';
import { Bar, Card, DayBars, LinkButton, Stat } from '../../views/ui';
import type { ListingRow } from '../catalog';
import type { ReviewPulse } from '../reviews';
import { type Health, HEALTH, pricesStale } from './dashboard';

export interface Buyers {
  visits30: number;
  visitsPrev30: number;
  requests30: number;
  unanswered: number;
}

export interface DashboardData {
  pulse: ReviewPulse;
  replyRate: number | null;
  waiting: number;
  buyers: Buyers | null;
  fixes: number;
  health: Health;
  now: Date;
}

const DAY_MS = 86_400_000;
const change = (now: number, before: number) => (now === before ? 'Same as the 30 days before' : `${now > before ? 'Up' : 'Down'} from ${num(before)}`);

export function KpiTiles(props: { d: DashboardData }) {
  const { pulse, replyRate, buyers } = props.d;
  return (
    <div class="cards cards-stats">
      <Stat label="Rating" value={pulse.live >= HEALTH.minForRating ? (pulse.ratingSum / pulse.live).toFixed(1) : '–'} note={plural(pulse.live, 'live review')} />
      <Stat label="New reviews, 30 days" value={pulse.last30} note={change(pulse.last30, pulse.prev30)} />
      {buyers ? <Stat label="Website visits, 30 days" value={buyers.visits30} note={change(buyers.visits30, buyers.visitsPrev30)} /> : null}
      {buyers ? <Stat label="Buyer requests, 30 days" value={buyers.requests30} note={buyers.unanswered ? `${num(buyers.unanswered)} still new` : 'None waiting'} /> : null}
      <Stat label="Replied within 2 days" value={replyRate === null ? '–' : `${replyRate}%`} note={replyRate === null ? 'Needs 3 reviews first' : 'Last 12 months'} />
    </div>
  );
}

export function WeeklyReviews(props: { d: DashboardData }) {
  const { pulse, now } = props.d;
  const start = now.getTime() - 84 * DAY_MS;
  const weeks = pulse.weeks.map((n, i) => ({ day: new Date(start + i * 7 * DAY_MS).toISOString(), n }));
  const label = (iso: string) => formatDayMonth(new Date(iso));
  const total = pulse.weeks.reduce((a, b) => a + b, 0);
  return (
    <Card label="Reviews published per week">
      <h2 class="h2">Reviews published per week</h2>
      <figure class="stack stack-sm">
        <figcaption class="small">{total ? `${plural(total, 'live review')} in the last 12 weeks. Each bar is a week, starting on the date under it.` : 'No reviews went live in the last 12 weeks.'}</figcaption>
        <DayBars days={weeks} sparse label={label} title={(day, n) => `Week of ${label(day)}: ${plural(n, 'review')}`} />
        <details>
          <summary>Show as a table</summary>
          <div class="tbl-wrap">
            <table class="tbl">
              <thead>
                <tr>
                  <th>Week of</th>
                  <th class="num">Reviews</th>
                </tr>
              </thead>
              <tbody>
                {weeks.map((w) => (
                  <tr>
                    <td>{label(w.day)}</td>
                    <td class="num">{num(w.n)}</td>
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

export function HealthCard(props: { health: Health }) {
  const { score, parts } = props.health;
  return (
    <Card label="Reputation health">
      <h2 class="h2">Reputation health</h2>
      <div class="stat">
        <span class="n">
          {score} <span class="l">/ 100</span>
        </span>
      </div>
      <ul class="groups">
        {parts.map((p) => (
          <li>
            <span class="row row-between">
              <span>{p.label}</span>
              <span class="strong">{p.score === null ? 'Not yet' : `${p.score} of 100`}</span>
            </span>
            {p.score === null ? null : <Bar pct={p.score} tone="teal" />}
            {p.hint ? <span class="small">{p.hint}</span> : null}
          </li>
        ))}
      </ul>
      <p class="small">Only your team sees this. It never changes your rating, your rank or your place on a Trust Map.</p>
    </Card>
  );
}

export function NeedsYou(props: { l: ListingRow; d: DashboardData; canEdit: boolean }) {
  const { l, d, canEdit } = props;
  const base = `/business/listings/${l.slug}`;
  const profile = d.health.parts.find((p) => p.key === 'profile')!;
  const items: [string, string, string][] = [];
  if (d.waiting) items.push([`${plural(d.waiting, 'review is', 'reviews are')} waiting for a reply`, 'Reply', `${base}/reviews`]);
  if (d.buyers?.unanswered) items.push([`${plural(d.buyers.unanswered, 'buyer request is', 'buyer requests are')} still new`, 'See requests', `${base}/leads`]);
  if (canEdit && d.fixes) items.push([`${plural(d.fixes, 'buyer says', 'buyers say')} a fact on your page is wrong`, 'See fixes', `${base}/fixes`]);
  if (canEdit && pricesStale(l, d.now)) items.push([`Prices were last checked over ${HEALTH.priceDays} days ago, so they’re out of search`, 'Check prices', `${base}/details`]);
  if (canEdit && profile.score !== null && profile.score < 100 && profile.hint && !pricesStale(l, d.now)) items.push([`Your profile is ${profile.score}% complete. ${profile.hint}`, 'Edit details', `${base}/details`]);
  return (
    <Card label="Needs you">
      <h2 class="h2">Needs you</h2>
      {items.length ? (
        <ul class="groups">
          {items.map(([text, action, href]) => (
            <li>
              <span class="row row-between">
                <span>{text}</span>
                <LinkButton href={href} kind="secondary" size="sm">
                  {action}
                </LinkButton>
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <p class="p">Nothing needs you right now.</p>
      )}
    </Card>
  );
}
