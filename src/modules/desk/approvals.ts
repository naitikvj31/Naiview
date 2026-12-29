/** What waits for a second person across the desk (Z05), for the Approvals page and its count in the menu. */
import type { Deps } from '../../platform/deps';
import { plural } from '../../platform/text';
import { awardDraftWaiting } from '../discovery';
import { BAN_REASONS, bansWaiting } from '../identity';
import { issuesWaiting, issueWhat } from '../news';
import { noticesWaiting, noticeWhat } from '../notices';
import { changesWaiting, changeWhat } from '../reviews';
import { emailedDeletionsWaiting } from '../privacy';
import { decisionName, legalRef, legalWaiting } from '../safety';
import { listingsByIds } from '../catalog';
import { namesOf, type StaffRole } from '../staff';
import { discountsWaiting } from '../sales';
import { clusterRef, ringsWaiting } from '../trust';
import { sanctionsWaiting, STEP_NAME, type Step, vendorNames } from '../vendors';
import { money, refundsWaiting } from '../billing';
import type { Approval } from './approvals-views';
import { BIG_DISCOUNTS, BILLING_DESK, LOCK, PRIVACY_DESK } from './shell';

/** `only`: the roles that can approve it, when not every approver can. */
type Waiting = Omit<Approval, 'by' | 'mine'> & { by: string; only?: readonly StaffRole[] };

const LIST = new Intl.ListFormat('en-GB', { type: 'conjunction' });
const ringWhat = (g: { lockAccounts: boolean; takeDown: boolean; pauseFor: string | null; userIds: string[]; reviewIds: string[] }) => {
  const parts = [
    g.lockAccounts ? `lock ${plural(g.userIds.length, 'account')}` : null,
    g.takeDown ? (g.lockAccounts ? 'take down their reviews' : `take down ${plural(g.reviewIds.length, 'review')}`) : null,
    g.pauseFor ? 'pause a business’s review invites' : null,
  ].filter((p): p is string => !!p);
  const s = LIST.format(parts);
  return s.charAt(0).toUpperCase() + s.slice(1);
};

async function waiting(deps: Pick<Deps, 'db'>, role: StaffRole): Promise<Waiting[]> {
  const [draft, legal, rings, sanctions, notices, bans, news, questions, deletions, discounts, refunds] = await Promise.all([
    awardDraftWaiting(deps.db), legalWaiting(deps.db), ringsWaiting(deps.db), sanctionsWaiting(deps.db), noticesWaiting(deps.db), bansWaiting(deps.db), issuesWaiting(deps.db), changesWaiting(deps.db), emailedDeletionsWaiting(deps.db),
    discountsWaiting(deps.db),
    BILLING_DESK.includes(role) ? refundsWaiting(deps.db) : [],
  ]);
  const items: Waiting[] = legal.map((l) => ({
    ref: legalRef(l.number),
    kind: l.what === 'lift' ? 'Show again in India' : 'Legal request',
    what: l.what === 'lift' ? 'The order ended: show the hidden reviews in India again' : `Decided: ${decisionName(l.what, l.kind)}`,
    by: l.by,
    at: l.at,
    href: `/legal-requests/${l.number}`,
  }));
  if (draft) items.push({ ref: `Awards ${draft.season.label}`, kind: 'Award season', what: `The winners list for ${draft.season.label}`, by: draft.builtBy, at: draft.builtAt, href: '/awards' });
  for (const g of rings) {
    const what = ringWhat(g);
    items.push({ ref: `Cluster ${clusterRef(g.kind, g.hash)}`, kind: 'Review ring', what, by: g.askedBy, at: g.askedAt, href: `/clusters/${g.kind}/${g.hash}`, only: LOCK });
  }
  const company = new Map((await listingsByIds(deps.db, [...new Set(sanctions.map((x) => x.listingId))])).map((l) => [l.id, l.companyName]));
  for (const x of sanctions) {
    items.push({ ref: x.caseId, kind: 'Business sanction', what: `${STEP_NAME[x.step as Step]}: ${company.get(x.listingId) ?? 'a business'}`, by: x.openedBy, at: x.openedAt, href: `/sanctions/${x.caseId}`, only: LOCK });
  }
  for (const n of notices) items.push({ ref: n.ref, kind: 'Policy notice', what: noticeWhat(n), by: n.by, at: n.at, href: `/policy-notices#${n.ref}` });
  for (const b of bans) items.push({ ref: b.ref, kind: 'Account ban', what: `${BAN_REASONS[b.reason]}: ${b.name ?? 'a member with no name yet'}`, by: b.askedBy, at: b.askedAt, href: `/bans/${b.publicId}`, only: LOCK });
  for (const d of deletions) items.push({ ...d, kind: 'Account deletion', what: 'Delete the account of a member who asked by email', href: `/privacy-requests/${d.ref}`, only: PRIVACY_DESK });
  for (const i of news) {
    const letter = i.kind === 'newsletter';
    items.push({ ref: i.ref, kind: letter ? 'Newsletter' : 'Transparency report', what: issueWhat(i), by: i.by, at: i.at, href: `${letter ? '/newsletter' : '/transparency-reports'}#${i.ref}` });
  }
  for (const q of questions) items.push({ ref: q.ref, kind: 'Review question', what: changeWhat(q), by: q.askedBy, at: q.askedAt, href: `/question-bank#${q.ref}` });
  for (const d of discounts) items.push({ ref: d.ref, kind: 'Sales discount', what: `${d.discount}% off a plan for ${d.company}`, by: d.by, at: d.at, href: `/sales/proposals/${d.ref}`, only: BIG_DISCOUNTS });
  const payers = await vendorNames(deps.db, refunds.map((x) => x.vendorId));
  for (const x of refunds) items.push({ ref: x.ref, kind: 'Refund', what: `${money(x.cents)} back to ${payers.get(x.vendorId) ?? 'a business'}`, by: x.by, at: x.at, href: `/billing/refunds/${x.ref}`, only: BILLING_DESK });
  return items.filter((a) => !a.only || a.only.includes(role));
}

/** Oldest first: the one that has waited longest is decided first. */
export async function approvalsFor(deps: Deps, me: string, role: StaffRole): Promise<Approval[]> {
  const items = await waiting(deps, role);
  const names = await namesOf(deps, items.map((a) => a.by));
  return items
    .map(({ only: _, ...a }) => ({ ...a, by: a.by === me ? 'you' : (names.get(a.by) ?? 'a former colleague'), mine: a.by === me }))
    .sort((a, b) => a.at.getTime() - b.at.getTime());
}

/** For the menu: what this person can approve, without looking up names. */
export async function approvalCount(deps: Pick<Deps, 'db'>, me: string, role: StaffRole): Promise<number> {
  return (await waiting(deps, role)).filter((a) => a.by !== me).length;
}
