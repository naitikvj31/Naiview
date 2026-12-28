/** Review insights: gathers published reviews and one-time link records for one listing and period. */
import type { Deps } from '../../platform/deps';
import { type ListingRow, needsOf } from '../catalog';
import { linkFunnel } from '../invites';
import { COMPANY_SIZE, liveQuestions, liveSince, PARTS } from '../reviews';
import { byMonth, type Fact, type Funnel, type Group, INCENTIVE, type IncentiveCheck, incentiveCheck, type PeriodKey, type Summary, summarize, windowOf } from './domain';

const SOURCES: [string, string][] = [
  ['organic', 'Organic'],
  ['invited', 'Invited'],
  ['incentivized', 'Incentivized'],
];

export interface Insights {
  period: PeriodKey;
  from: Date;
  to: Date;
  now: Summary;
  before: Summary;
  funnel: Funnel;
  funnelBefore: Funnel;
  months: Group[];
  incentive: IncentiveCheck;
}

const DAY = 86_400_000;

export async function insightsOf(deps: Deps, listing: ListingRow, period: PeriodKey): Promise<Insights> {
  const to = deps.now();
  const w = windowOf(period, to);
  const since90 = new Date(to.getTime() - INCENTIVE.days * DAY);
  const earliest = since90 < w.before ? since90 : w.before;
  const [facts, funnel, funnelBefore, needs, extras] = await Promise.all([
    liveSince(deps.db, listing.id, earliest),
    linkFunnel(deps.db, listing.id, w.from),
    linkFunnel(deps.db, listing.id, w.before, w.from),
    needsOf(deps.db, listing.primaryCategoryId),
    liveQuestions(deps.db, listing.primaryCategoryId),
  ]);
  const promised = new Set(listing.promises);
  const asked = needs.map((n) => ({ id: n.id, name: n.name, promised: promised.has(n.id) }));
  const sum = (xs: Fact[]) => summarize(xs, PARTS, SOURCES, COMPANY_SIZE, asked, listing.attributes.features ?? [], extras);
  const current = facts.filter((f) => f.publishedAt >= w.from);
  return {
    period,
    from: w.from,
    to,
    now: sum(current),
    before: sum(facts.filter((f) => f.publishedAt >= w.before && f.publishedAt < w.from)),
    funnel,
    funnelBefore,
    months: byMonth(current),
    incentive: incentiveCheck(facts.filter((f) => f.publishedAt >= since90)),
  };
}
