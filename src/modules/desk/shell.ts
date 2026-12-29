/** The desk's side menu, and who may do what on it (section 6). */
import type { Ctx } from '../../platform/http/context';
import type { DeskShell } from '../../views/desk';
import { openReviewAppealCount, queueCounts, reportCounts, type Decider } from '../reviews';
import { unreadNoCount } from '../help';
import { GRIEVANCE_DESK, grievanceCounts, incidentCounts, legalCounts, scamReportCounts, securityReportCounts } from '../safety';
import { burstCount } from '../invites';
import { deskCounts } from '../support';
import { mapQuestionCounts } from '../discovery';
import { changesToDecideCount, fixesToCheckCount, logosToDecideCount } from '../catalog';
import { openBanAppealCount, openLockAppealCount } from '../identity';
import { askCounts } from '../privacy';
import { disputeCounts } from '../vendors';
import { reportedCount } from '../community';
import { refundsToDo } from '../billing';
import { toApprove } from '../sales';
import { ROLE_NAME, SALES_ROLES, type StaffRole } from '../staff';
import { approvalCount } from './approvals';
import { loadClusters } from './clusters';
import { RELIABILITY_PATH, reliabilitySignals } from './reliability';

/** Support and admins sign in to the same desk but don't decide reviews. */
export const DECIDERS: readonly StaffRole[] = ['moderator', 'senior_moderator', 'trust_lead'];

/** Who changes the catalog: a listing's standing and a category's needs. */
export const CATALOG: readonly StaffRole[] = ['trust_lead', 'admin'];

/** Who answers Trust Map questions and fixes a map (G02). */
export const RESEARCH: readonly StaffRole[] = ['trust_lead', 'admin'];

/** Who marks a fraud-signal cluster normal (F02). Moderators read clusters; a senior decides they are ordinary. */
export const CLUSTER_CLOSERS: readonly StaffRole[] = ['senior_moderator', 'trust_lead'];

/** Who decides who owns a business page when two sides claim it (F03-F05). */
export const DISPUTE_DESK: readonly StaffRole[] = ['senior_moderator', 'trust_lead'];

/** Who reads the audit log (A08). */
export const AUDIT: readonly StaffRole[] = ['trust_lead', 'admin'];
/** Security incidents and their legal clocks (X06), and security reports from the public (J10). */
export const SECURITY: readonly StaffRole[] = ['trust_lead', 'admin'];
/** Review sources (Z07): reading the split and the watch list. */
export const SOURCE_VIEW: readonly StaffRole[] = ['trust_lead', 'admin'];
/** Who reads the email templates (A06). */
export const EMAIL_VIEW: readonly StaffRole[] = ['trust_lead', 'admin', 'support'];
/** Who reads the SEO console (G05). */
export const SEO: readonly StaffRole[] = ['trust_lead', 'admin'];
/** Who runs award seasons (W07): builds the draft, holds a product, approves another person's draft, takes an award away. */
export const AWARDS_RUN: readonly StaffRole[] = ['trust_lead', 'admin'];
/** The platform admin home (Z01). */
export const ADMIN_HOME: readonly StaffRole[] = ['admin'];
/** Who sees Approvals (Z05): the people who can approve an award list or a legal decision. */
export const APPROVERS: readonly StaffRole[] = ['trust_lead', 'admin'];
/** Correcting a review's source changes its business's numbers, so it stays with the people who decide fraud. */
export const SOURCE_FIXERS: readonly StaffRole[] = ['trust_lead'];

/** Who reads scam reports from the public. */
export const SAFETY: readonly StaffRole[] = ['support', 'trust_lead', 'admin'];

/** Who finds a member and signs them out everywhere (Z02). */
export const PEOPLE: readonly StaffRole[] = ['support', 'trust_lead'];

/** Who locks and unlocks a member account (Z03), and who asks for, approves and decides appeals against a ban (B14). */
export const LOCK: readonly StaffRole[] = ['trust_lead'];

/** Who sees the Appeals page (O03): seniors decide review appeals, trust leads also the appeals against a lock or a ban. */
export const APPEALS: readonly StaffRole[] = ['senior_moderator', 'trust_lead'];

/** Who opens a sanction on a business (G14, G15, G17, G18). Closing collection or an alert also needs a second trust lead (LOCK). */
export const SANCTIONS: readonly StaffRole[] = ['senior_moderator', 'trust_lead'];

/** Who sees every agency and removes one that breaks a rule (C05). */
export const AGENCY_DESK: readonly StaffRole[] = ['trust_lead'];

/** Who answers support cases (H04). */
export const SUPPORT_DESK: readonly StaffRole[] = ['support', 'trust_lead'];

/** Who decides complaints to the Grievance Officer (Y07): safety's list, so its reminders reach the same people. */
export const GRIEVANCES: readonly StaffRole[] = GRIEVANCE_DESK;

/** Who logs and decides court orders, government notices and police requests (Y07). A second one of them approves. */
export const LEGAL_DESK: readonly StaffRole[] = ['trust_lead', 'admin'];
/** Privacy requests from members: support answers them, with the trust lead. */
export const PRIVACY_DESK: readonly StaffRole[] = ['support', 'trust_lead'];
/** Who announces a change to the terms, the privacy notice or the subprocessors (B16, B17). A second one of them approves. */
export const POLICY_DESK: readonly StaffRole[] = ['trust_lead', 'admin'];
/** Who writes the newsletter and starts a transparency report (M01, M03). A second one of them approves. */
export const NEWS_DESK: readonly StaffRole[] = ['trust_lead', 'admin'];

/** Who asks for a change to the review form's extra questions (K11). A second one of them approves. */
export const QUESTION_BANK: readonly StaffRole[] = ['trust_lead', 'admin'];

/** Who posts problems and planned maintenance on the public status page (Q03). */
export const STATUS_POSTERS: readonly StaffRole[] = ['admin', 'trust_lead'];

/** Who adds staff and changes roles (A05). Admins manage access but don't decide reviews. */
export const TEAM: readonly StaffRole[] = ['admin'];

/** Who sees Billing in USD (Z06) and decides refunds. Over $500 for a payment, a second one of them agrees. */
export const BILLING_DESK: readonly StaffRole[] = ['admin'];

/** Who sees Reliability (Q05): queues, scheduled jobs and server errors. */
export const RELIABILITY: readonly StaffRole[] = ['admin'];

/** NaiView's own sales desk (N01 to N03). */
export const SALES_DESK: readonly StaffRole[] = SALES_ROLES;
/** Who sees Businesses and plans (A07): admins and sales, never anyone who decides reviews (section 6). */
export const ACCOUNTS: readonly StaffRole[] = ['admin', ...SALES_ROLES];
/** Who approves a discount above 20%, with a sales manager. Admins see that proposal and nothing else of sales. */
export const BIG_DISCOUNTS: readonly StaffRole[] = ['admin'];
/** Who reads every deal note, to check that nobody promised a business anything about its reviews. */
export const DEAL_NOTES: readonly StaffRole[] = ['trust_lead'];

/** The Team page's “Who can do what”, built from the lists above so it can't drift from what the desk allows. */
export const WHO_CAN: [string, readonly StaffRole[]][] = [
  ['Decide new reviews and reports, reported questions and answers, and check review link bursts', DECIDERS],
  ['Decide high-risk reviews, appeals and questions from moderators', DECIDERS.filter((r) => r !== 'moderator')],
  ['Mark a fraud-signal cluster normal', CLUSTER_CLOSERS],
  ['Warn or strike a business, and ask to close its review collection or show a consumer alert', SANCTIONS],
  ['Approve another person’s request to close a business’s review collection or show a consumer alert', LOCK],
  ['Decide who owns a business page when two sides claim it', DISPUTE_DESK],
  ['Remove an agency that breaks a rule, or put one back', AGENCY_DESK],
  ['See proof files while deciding', DECIDERS],
  ['Suspend a listing, add or edit a category and its needs, check suggested fixes, and rename or move a listing when its business asks', CATALOG],
  ['Answer Trust Map questions and fix a map', RESEARCH],
  ['Read scam reports and help feedback', SAFETY],
  ['Answer support cases', SUPPORT_DESK],
  ['Find a member and sign them out everywhere', PEOPLE],
  ['Lock or unlock a member account, and decide appeals against another person’s lock', LOCK],
  ['Ask to ban a member account, approve another person’s ask, and decide an appeal against a ban they had no part in', LOCK],
  ['Answer privacy requests, log one sent by email, and approve a deletion another person logged', PRIVACY_DESK],
  ['Decide grievances', GRIEVANCES],
  ['Log and decide legal requests, and approve another person’s decision', LEGAL_DESK],
  ['Announce a change to the terms, privacy notice or subprocessors, and approve another person’s', POLICY_DESK],
  ['Write the newsletter or start a transparency report, and approve another person’s', NEWS_DESK],
  ['Ask to change the review form’s extra questions, and approve another person’s change', QUESTION_BANK],
  ['Post problems and maintenance on the status page', STATUS_POSTERS],
  ['Watch queues, scheduled jobs and server errors, and retry or drop a stopped event', RELIABILITY],
  ['See review sources and the watch list', SOURCE_VIEW],
  ['Read the SEO console', SEO],
  ['Read every email template', EMAIL_VIEW],
  ['Build an award season’s draft, hold a product, approve another person’s draft and take an award away', AWARDS_RUN],
  ['Correct a review’s source, with a reason', SOURCE_FIXERS],
  ['Read security reports and run security incidents', SECURITY],
  ['Read the audit log', AUDIT],
  ['Work leads, contacts and proposals on the sales desk', SALES_DESK],
  ['Set the sales target, hand leads over and approve a discount above 10%', SALES_DESK.filter((r) => r !== 'sales')],
  ['Approve a discount above 20%, after a sales manager or before', BIG_DISCOUNTS],
  ['Read every sales note', DEAL_NOTES],
  ['Add staff, change roles and confirm each person’s access every quarter', TEAM],
  ['See plans, invoices and failed payments, decide refunds, approve another person’s refund over $500, correct an invoice and set the rupee rate', BILLING_DESK],
];

export const decider = (c: Ctx): Decider => ({ id: c.var.staff!.memberId, senior: c.var.staff!.role !== 'moderator' });

/** The side menu, with what is waiting in each queue. Two small counts, so every desk page shows them. */
export async function shell(c: Ctx, current = '/reviews'): Promise<DeskShell> {
  const s = c.var.staff!;
  const role = s.role!;
  const base = {
    name: s.name,
    initials: s.name.split(/\s+/).map((p) => [...p][0] ?? '').slice(0, 2).join('').toUpperCase(),
    roleName: ROLE_NAME[role],
    desk: SALES_DESK.includes(role) ? ('Sales desk' as const) : ('Trust desk' as const),
    canSwitch: s.roles.length > 1,
    current,
  };
  if (SALES_DESK.includes(role)) {
    const approve = await toApprove(c.var.deps, { id: s.memberId, role });
    return {
      ...base,
      nav: [
        {
          title: 'Sales',
          items: [
            { label: 'Pipeline', href: '/sales', icon: 'list' },
            { label: 'Proposals', href: '/sales/proposals', icon: 'file', count: approve },
            { label: 'Import leads', href: '/sales/import', icon: 'upload' },
            { label: 'Do not contact', href: '/sales/do-not-contact', icon: 'lock' },
            { label: 'Businesses and plans', href: '/businesses', icon: 'shop' },
          ],
        },
      ],
    };
  }
  const nav: DeskShell['nav'] = [
    {
      title: 'Today',
      items: [
        { label: 'Home', href: '/', icon: 'home' },
        { label: 'My work', href: '/my-work', icon: 'check' },
        ...(ADMIN_HOME.includes(role) ? [{ label: 'Platform admin', href: '/admin', icon: 'grid' as const }] : []),
      ],
    },
  ];
  if (DECIDERS.includes(role)) {
    const who = decider(c);
    const now = c.var.deps.now();
    const appeals = APPEALS.includes(role);
    const [q, rep, bursts, clusters, nReviewAppeals, nLockAppeals, nBanAppeals, disputes, posts] = await Promise.all([
      queueCounts(c.var.deps.db, who, now),
      reportCounts(c.var.deps.db, who, now),
      burstCount(c.var.deps),
      loadClusters(c.var.deps),
      appeals ? openReviewAppealCount(c.var.deps.db) : 0,
      LOCK.includes(role) ? openLockAppealCount(c.var.deps.db) : 0,
      LOCK.includes(role) ? openBanAppealCount(c.var.deps.db) : 0,
      DISPUTE_DESK.includes(role) ? disputeCounts(c.var.deps.db) : null,
      reportedCount(c.var.deps),
    ]);
    nav.push({
      title: 'Reviews and trust',
      items: [
        { label: 'Review queue', href: '/reviews', icon: 'list', count: q.waiting },
        ...(appeals ? [{ label: 'Appeals', href: '/appeals', icon: 'compare' as const, count: nReviewAppeals + nLockAppeals + nBanAppeals }] : []),
        { label: 'Reports', href: '/reports', icon: 'flag', count: rep.open },
        { label: 'Questions and answers', href: '/questions', icon: 'chat', count: posts },
        { label: 'Review link bursts', href: '/review-links', icon: 'link', count: bursts },
        { label: 'Fraud signals', href: '/clusters', icon: 'shield', count: clusters.filter((x) => x.state === 'look').length },
        ...(SANCTIONS.includes(role) ? [{ label: 'Business sanctions', href: '/sanctions', icon: 'alert' as const }] : []),
        ...(AGENCY_DESK.includes(role) ? [{ label: 'Agencies', href: '/agencies', icon: 'users' as const }] : []),
        ...(disputes ? [{ label: 'Ownership disputes', href: '/ownership-disputes', icon: 'shop' as const, count: disputes.open }] : []),
        { label: 'Trust rules', href: '/trust-rules', icon: 'list' },
      ],
    });
  }
  if (CATALOG.includes(role)) {
    const [maps, fixes, changes, logos] = await Promise.all([
      RESEARCH.includes(role) ? mapQuestionCounts(c.var.deps.db) : null,
      fixesToCheckCount(c.var.deps.db, c.var.deps.now()),
      changesToDecideCount(c.var.deps.db),
      logosToDecideCount(c.var.deps.db),
    ]);
    nav.push({
      title: 'Catalog',
      items: [
        { label: 'Listings', href: '/listings', icon: 'shop' },
        { label: 'Categories', href: '/categories', icon: 'list' },
        { label: 'Needs', href: '/needs', icon: 'grid' },
        ...(QUESTION_BANK.includes(role) ? [{ label: 'Question bank', href: '/question-bank', icon: 'chat' as const }] : []),
        { label: 'Listing fixes', href: '/listing-fixes', icon: 'check', count: fixes },
        { label: 'Listing changes', href: '/listing-changes', icon: 'list', count: changes + logos },
        ...(maps ? [{ label: 'Trust Map questions', href: '/map-questions', icon: 'chart' as const, count: maps.open }] : []),
      ],
    });
  }
  // No count: the watch list adds up 90 days of reviews, too much for every page of the desk.
  const growth = [
    ...(SOURCE_VIEW.includes(role) ? [{ label: 'Review sources', href: '/review-sources', icon: 'chart' as const }] : []),
    ...(SOURCE_FIXERS.includes(role) ? [{ label: 'Move a review', href: '/review-moves', icon: 'arrow' as const }] : []),
    ...(SEO.includes(role) ? [{ label: 'SEO console', href: '/seo', icon: 'search' as const }] : []),
    ...(AWARDS_RUN.includes(role) ? [{ label: 'Award season', href: '/awards', icon: 'award' as const }] : []),
    ...(NEWS_DESK.includes(role) ? [{ label: 'Newsletter', href: '/newsletter', icon: 'mail' as const }] : []),
  ];
  if (growth.length) nav.push({ title: 'Growth', items: growth });
  if (SAFETY.includes(role)) {
    const [n, help] = await Promise.all([scamReportCounts(c.var.deps), unreadNoCount(c.var.deps.db)]);
    nav.push({
      title: 'Safety',
      items: [{ label: 'Scam reports', href: '/scam-reports', icon: 'shield', count: n.open }, ...(PEOPLE.includes(role) ? [{ label: 'People and accounts', href: '/people', icon: 'user' as const }] : [])],
    });
    nav.push({ title: 'Help', items: [{ label: 'Help feedback', href: '/help-feedback', icon: 'chat', count: help }] });
  }
  if (SUPPORT_DESK.includes(role)) {
    const n = await deskCounts(c.var.deps);
    nav.push({ title: 'Support', items: [{ label: 'Support desk', href: '/support', icon: 'chat', count: n.open }] });
  }
  const legal: DeskShell['nav'][number]['items'] = [];
  if (GRIEVANCES.includes(role)) legal.push({ label: 'Grievances', href: '/grievances', icon: 'file', count: (await grievanceCounts(c.var.deps)).open });
  if (LEGAL_DESK.includes(role)) legal.push({ label: 'Legal requests', href: '/legal-requests', icon: 'file', count: (await legalCounts(c.var.deps)).active });
  if (PRIVACY_DESK.includes(role)) legal.push({ label: 'Privacy requests', href: '/privacy-requests', icon: 'file', count: (await askCounts(c.var.deps)).open });
  if (POLICY_DESK.includes(role)) legal.push({ label: 'Policy notices', href: '/policy-notices', icon: 'file' });
  if (NEWS_DESK.includes(role)) legal.push({ label: 'Transparency reports', href: '/transparency-reports', icon: 'chart' });
  if (legal.length) nav.push({ title: 'Legal and policy', items: legal });
  const money: DeskShell['nav'][number]['items'] = [];
  if (ACCOUNTS.includes(role)) money.push({ label: 'Businesses and plans', href: '/businesses', icon: 'shop' });
  if (BILLING_DESK.includes(role)) money.push({ label: 'Billing in USD', href: '/billing', icon: 'chart', count: await refundsToDo(c.var.deps.db) });
  if (money.length) nav.push({ title: 'Money', items: money });
  const control: DeskShell['nav'][number]['items'] = [];
  if (APPROVERS.includes(role)) control.push({ label: 'Approvals', href: '/approvals', icon: 'check', count: await approvalCount(c.var.deps, c.var.staff!.memberId, role) });
  if (STATUS_POSTERS.includes(role)) control.push({ label: 'Status page', href: '/incidents', icon: 'alert' });
  if (RELIABILITY.includes(role)) control.push({ label: 'Reliability', href: RELIABILITY_PATH, icon: 'clock', count: (await reliabilitySignals(c.var.deps)).length });
  if (TEAM.includes(role)) control.push({ label: 'Team', href: '/team', icon: 'users' });
  if (SECURITY.includes(role)) {
    const [incidents, reports] = await Promise.all([incidentCounts(c.var.deps), securityReportCounts(c.var.deps)]);
    control.push({ label: 'Security incidents', href: '/security-incidents', icon: 'shield', count: incidents.active }, { label: 'Security reports', href: '/security-reports', icon: 'flag', count: reports.open });
  }
  if (AUDIT.includes(role)) control.push({ label: 'Audit log', href: '/audit', icon: 'lock' }, { label: 'Sign-in rules', href: '/sign-in-rules', icon: 'key' });
  if (DEAL_NOTES.includes(role)) control.push({ label: 'Sales notes', href: '/sales/notes', icon: 'chat' });
  if (EMAIL_VIEW.includes(role)) control.push({ label: 'Email templates', href: '/emails', icon: 'mail' });
  if (control.length) nav.push({ title: 'Control', items: control });
  return { ...base, nav };
}
