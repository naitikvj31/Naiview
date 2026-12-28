/** The transparency reports, for anyone: what we checked and removed each half-year, and the legal requests we got. */
import { formatDate, num } from '../../platform/text';
import { Crumbs, KeyValue } from '../../views/ui';
import { DECISION_REASONS, ORDER_REASON } from '../reviews';
import { LEGAL_KINDS } from '../safety';
import { foldSmall, reportPath, smallCount, TRANSPARENCY_PATH } from './domain';
import type { PublishedReport } from './service';

const REASON: Record<string, string> = { ...DECISION_REASONS, [ORDER_REASON]: 'A court or government order' };
const KIND: Record<string, string> = Object.fromEntries(LEGAL_KINDS.map(([k, name]) => [k, name]));

function Counts(props: { head: string; unit: string; rows: [string, number][] }) {
  return (
    <div class="tbl-wrap">
      <table class="tbl">
        <thead>
          <tr>
            <th scope="col">{props.head}</th>
            <th scope="col" class="num">
              {props.unit}
            </th>
          </tr>
        </thead>
        <tbody>
          {foldSmall(props.rows).map(([what, n]) => (
            <tr>
              <td>{what}</td>
              <td class="num">{num(n)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function ReportsPage(props: { reports: PublishedReport[] }) {
  return (
    <div class="wrap wrap-narrow">
      <Crumbs items={[{ name: 'Home', href: '/' }, { name: 'Transparency reports' }]} />
      <article class="prose stack">
        <h1 class="h1">Transparency reports</h1>
        <p class="sub">Every six months, how many reviews we checked and removed, and why, and the legal orders we received.</p>
        {props.reports.length ? (
          <ul class="list">
            {props.reports.map((r) => (
              <li>
                <a href={reportPath(r.period.id)}>{r.period.label}</a>: {num(r.numbers.checked)} reviews checked, {num(r.numbers.removed)} removed.
              </li>
            ))}
          </ul>
        ) : (
          <p class="p">None yet. Each report comes after its half-year ends.</p>
        )}
        <p class="p">
          To get each one by email, turn on NaiView news in <a href="/account#emails">your account’s email choices</a>.
        </p>
      </article>
    </div>
  );
}

export function ReportPage(props: { report: PublishedReport }) {
  const { period, numbers: n, publishedAt } = props.report;
  return (
    <div class="wrap wrap-narrow">
      <Crumbs items={[{ name: 'Home', href: '/' }, { name: 'Transparency reports', href: TRANSPARENCY_PATH }, { name: period.label }]} />
      <article class="prose stack">
        <h1 class="h1">Transparency report: {period.label}</h1>
        <p class="sub">Published {formatDate(publishedAt)}. Counts only: no review, business or person is named.</p>
        <KeyValue
          rows={[
            ['Reviews checked', num(n.checked)],
            ['Removed', num(n.removed)],
            ['Fake reviews found', smallCount(n.fake)],
            ['Legal orders received', smallCount(n.orders)],
          ]}
        />
        <h2 class="h2">What we counted</h2>
        <ul class="list">
          <li>Reviews checked: each review a person on our team decided in these six months, India time. A review decided twice counts once, by its last decision. A review deleted before we approved this report isn’t counted.</li>
          <li>Removed: reviews we refused to publish, or took down after they went live.</li>
          <li>Fake reviews found: removed because a real customer didn’t write them.</li>
          <li>Legal orders received: court orders, government notices and police requests, answered or not.</li>
        </ul>
        <h2 class="h2">Why we removed reviews</h2>
        {n.reasons.length ? <Counts head="Reason" unit="Reviews" rows={n.reasons.map(([r, k]) => [REASON[r] ?? 'Other', k])} /> : <p class="p">We removed none.</p>}
        <h2 class="h2">Legal requests</h2>
        <p class="p">Every request we received, orders and complaints alike.</p>
        {n.requests.length ? <Counts head="Kind" unit="Requests" rows={n.requests.map(([k, x]) => [KIND[k] ?? 'Other', x])} /> : <p class="p">We received none.</p>}
      </article>
    </div>
  );
}
