/** Platform admin home (Z01), for admins. */
import { Hono } from 'hono';
import type { AppEnv } from '../../platform/http/context';
import { renderDesk } from '../../views/desk';
import { monthlyRevenue } from '../billing';
import { memberCounts, signInNumbers, twoStepUsers } from '../identity';
import { monthReviews } from '../reviews';
import { activeStaffCount, requireStaff } from '../staff';
import { businessUsers } from '../vendors';
import { type AdminHome, AdminHomePage } from './admin-views';
import { approvalCount } from './approvals';
import { ADMIN_HOME, BILLING_DESK, shell } from './shell';

/** What each menu page is for, in the design's order. A page the admin's menu doesn't offer isn't listed. */
const ABOUT: [href: string, about: string][] = [
  ['/sign-in-rules', 'Passwords, codes, passkeys and the second step'],
  ['/approvals', 'Changes that wait for a second person'],
  ['/billing', 'Plans, invoices, failed payments and refunds'],
  ['/businesses', 'Who is on which plan, and whether it is paid'],
  ['/review-sources', 'Organic, invited and incentivized, everywhere'],
  ['/categories', 'The category tree'],
  ['/security-incidents', 'Alerts and incidents, with their deadlines'],
  ['/listings', 'Products, and new listings people ask for'],
  ['/team', 'Who can do what on the desk'],
  ['/awards', 'Seasons, winners and awards taken away'],
  ['/emails', 'Every email we send, word for word'],
  ['/audit', 'Every staff action, chained so an edit shows'],
  ['/legal-requests', 'Court orders, notices and police requests'],
  ['/seo', 'How pages are found in search'],
  ['/incidents', 'The public status page'],
  ['/reliability', 'Queues, scheduled jobs and server errors'],
  ['/needs', 'What buyers need from each category'],
  ['/question-bank', 'Extra questions on the review form'],
  ['/listing-fixes', 'Facts buyers say are wrong on a product page'],
  ['/map-questions', 'Questions for the Trust Map'],
  ['/scam-reports', 'Reports from “Is this really NaiView?”'],
  ['/help-feedback', 'Help pages people said didn’t help'],
];

const MONTH = new Intl.DateTimeFormat('en-GB', { month: 'long', timeZone: 'UTC' });

export function adminRoutes() {
  const r = new Hono<AppEnv>();
  r.get('/admin', requireStaff(ADMIN_HOME), async (c) => {
    const deps = c.var.deps;
    const now = deps.now();
    const from = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
    const [sh, members, business, staff, month, approvals, signIns, revenue] = await Promise.all([
      shell(c, '/admin'),
      memberCounts(deps.db),
      businessUsers(deps.db),
      activeStaffCount(deps.db),
      monthReviews(deps.db, from),
      approvalCount(deps, c.var.staff!.memberId, c.var.staff!.role!),
      signInNumbers(deps.db, from),
      BILLING_DESK.includes(c.var.staff!.role!) ? monthlyRevenue(deps.db) : null,
    ]);
    const on = await twoStepUsers(deps.db, business.all);
    const items = new Map(sh.nav.flatMap((g) => g.items).map((i) => [i.href, i]));
    const d: AdminHome = {
      people: { members: members.members, business: business.all.length, staff },
      month,
      approvals,
      revenue,
      signIns: { month: MONTH.format(from), ...signIns },
      twoStep: {
        owners: business.owners.length,
        ownersOn: business.owners.filter((id) => on.has(id)).length,
        business: business.all.length,
        businessOn: on.size,
        members: members.members,
        membersOn: members.twoStep,
      },
      links: ABOUT.flatMap(([href, about]) => {
        const i = items.get(href);
        return i ? [{ label: i.label, href, icon: i.icon, about }] : [];
      }),
    };
    return renderDesk(c, 'Platform admin', <AdminHomePage d={d} />, { shell: sh });
  });
  return r;
}
