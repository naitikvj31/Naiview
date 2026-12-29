/** Agencies that work on a business's page for it (C05, J05): the rules, the tasks and what each one opens. Pure. */
import type { FieldError } from '../../platform/forms';
import { charCount, containsContactDetails, normalizeDomain, tidyText } from '../../platform/text';
import { checkClaimEmail } from './domain';

export const AGENCY = {
  accessDays: 90,
  requestDays: 14,
  /** Owners hear this long before access ends, so the work needn't stop by surprise. */
  remindDays: 7,
  /** After an owner says no, how long before the same agency may ask that business again. */
  askAgainDays: 30,
  asksPerDay: 10,
  waitingMax: 20,
  clientsMax: 50,
  peopleMax: 10,
  name: [2, 60],
  reason: [20, 300],
  removeReason: [20, 300],
  /** An agency can't review a business it worked for until this long after. */
  conflictDays: 365,
  /** Ended access and people who left are deleted after this. */
  keepDays: 365,
} as const;

export const TASKS = ['invites', 'replies', 'widgets', 'reports'] as const;
export type Task = (typeof TASKS)[number];

export const TASK_NAME: Record<Task, string> = { invites: 'Send review invites', replies: 'Reply to reviews', widgets: 'Widgets and badges', reports: 'Reports' };
export const TASK_HELP: Record<Task, string> = {
  invites: 'One-time links with your message, and the list of invites sent. Customers’ emails are partly hidden.',
  replies: 'Public replies that show your company’s name.',
  widgets: 'See your badges, awards and rating, and copy their code.',
  reports: 'Review insights and visits to your website, with their CSV files.',
};

const L = '/business/listings/:slug';

/**
 * The only business pages an agency can open, each named for the task it needs. A page that isn't here refuses every
 * agency, so a new one is closed until someone adds it. Never here: billing, the team, security, automations, keys,
 * listing details and buyers' requests.
 */
export const AGENCY_ROUTES: Readonly<Record<string, Task>> = {
  [`GET ${L}/invites`]: 'invites',
  [`POST ${L}/invites`]: 'invites',
  [`POST ${L}/invites/test`]: 'invites',
  [`POST ${L}/invites/check`]: 'invites',
  [`GET ${L}/invites/check/:id`]: 'invites',
  [`POST ${L}/invites/check/:id/send`]: 'invites',
  [`POST ${L}/invites/:id/resend`]: 'invites',
  [`POST ${L}/invites/:id/cancel`]: 'invites',
  [`GET ${L}/reviews`]: 'replies',
  [`GET ${L}/reviews/:publicId/reply`]: 'replies',
  [`POST ${L}/reviews/:publicId/reply`]: 'replies',
  [`GET ${L}/badges`]: 'widgets',
  [`GET ${L}/badge`]: 'widgets',
  [`GET ${L}/awards`]: 'widgets',
  [`GET ${L}/widget`]: 'widgets',
  [`GET ${L}/insights`]: 'reports',
  [`GET ${L}/insights.csv`]: 'reports',
  [`GET ${L}/visits`]: 'reports',
  [`GET ${L}/visits.csv`]: 'reports',
};

/** Where each task starts, on one product. */
export const TASK_LINKS: Record<Task, [label: string, path: string][]> = {
  invites: [['Invites', '/invites']],
  replies: [['Reviews', '/reviews']],
  widgets: [['Badges', '/badges'], ['Reviews widget', '/widget']],
  reports: [['Insights', '/insights'], ['Visits', '/visits']],
};

const OPEN = Object.entries(AGENCY_ROUTES)
  .filter(([k]) => k.startsWith('GET '))
  .map(([k, task]) => ({ task, re: new RegExp(`^${k.slice(4).replace('.', '\\.').replace(/:[a-zA-Z]+/g, '[^/]+')}$`) }));

/** Whether a page's address is open to someone holding these tasks. The dashboard leads to the agency's own page for the client. */
export function opensFor(tasks: readonly Task[], path: string): boolean {
  const at = path.split(/[?#]/)[0]!;
  if (!at.startsWith('/business/listings/')) return true;
  return /^\/business\/listings\/[^/]+$/.test(at) || OPEN.some((o) => tasks.includes(o.task) && o.re.test(at));
}

export const pickTasks = (v: unknown): Task[] => TASKS.filter((t) => (Array.isArray(v) ? v : [v]).includes(t));
export const taskList = (tasks: readonly string[]) => TASKS.filter((t) => tasks.includes(t)).map((t) => TASK_NAME[t]).join(', ');

export function checkAgencyForm(f: { name: string; website: string }, emailDomain: string): { ok: true; name: string; domain: string } | { ok: false; errors: FieldError[] } {
  const errors: FieldError[] = [];
  const name = tidyText(f.name).replace(/\s+/g, ' ');
  const n = charCount(name);
  if (n < AGENCY.name[0] || n > AGENCY.name[1]) errors.push({ field: 'name', message: `Enter your agency’s name, ${AGENCY.name[0]} to ${AGENCY.name[1]} characters.` });
  else if (containsContactDetails(name)) errors.push({ field: 'name', message: 'Leave links, emails and phone numbers out of the name.' });
  else if (/nai\s*view/i.test(name)) errors.push({ field: 'name', message: 'Leave NaiView out of the name. Businesses could take it for our team.' });
  const domain = normalizeDomain(f.website);
  if (!domain) errors.push({ field: 'website', message: 'Enter your agency’s website, like youragency.com.' });
  else {
    const check = checkClaimEmail(emailDomain, domain);
    if (check === 'free_email') errors.push({ field: 'website', message: 'Sign in with your work email first. A personal address can’t set up an agency.' });
    else if (check === 'wrong_domain') errors.push({ field: 'website', message: `Your email is at ${emailDomain}, not ${domain}. Sign in with an email at ${domain}.` });
    // A parent such as co.in would put everyone under it at this agency, and stop them all reviewing its clients.
    else if (domain !== emailDomain.toLowerCase()) errors.push({ field: 'website', message: `Enter ${emailDomain.toLowerCase()}, the domain of your email.` });
  }
  return errors.length || !domain ? { ok: false, errors } : { ok: true, name, domain };
}

export function checkAsk(f: { reason: string; tasks: Task[] }): { ok: true; reason: string; tasks: Task[] } | { ok: false; errors: FieldError[] } {
  const errors: FieldError[] = [];
  if (!f.tasks.length) errors.push({ field: 'tasks', message: 'Choose at least one task.' });
  const reason = checkReason('reason', f.reason, AGENCY.reason);
  if (typeof reason !== 'string') errors.push(reason);
  return errors.length || typeof reason !== 'string' ? { ok: false, errors } : { ok: true, reason, tasks: f.tasks };
}

/** Words the owners read in an email from us: no links or contact details, so a request can't be a lure. */
export function checkReason(field: string, text: string, [min, max]: readonly [number, number]): string | FieldError {
  const clean = tidyText(text).replace(/\s+/g, ' ');
  const n = charCount(clean);
  if (n < min || n > max) return { field, message: `Write ${min} to ${max} characters. You have ${n}.` };
  if (containsContactDetails(clean)) return { field, message: 'Leave out links, emails and phone numbers.' };
  return clean;
}

export type EndedHow = 'owner' | 'agency' | 'time' | 'removed' | 'closed';

const USED: Record<string, string> = {
  [`POST ${L}/invites/test`]: 'Sent themselves a test invite',
  [`POST ${L}/invites/check`]: 'Checked a customer file',
  [`GET ${L}/insights.csv`]: 'Downloaded review insights',
  [`GET ${L}/visits.csv`]: 'Downloaded the visits report',
};

/** A line of the client's log, from the audit entry. */
export function logWords(action: string, detail: Record<string, unknown>): string {
  const tasks = () => taskList((detail.tasks as string[] | undefined) ?? []).toLowerCase();
  switch (action) {
    case 'invites.sent':
      return detail.count === 1 ? 'Sent a review invite' : `Sent ${String(detail.count)} review invites`;
    case 'invite.resent':
      return 'Sent an invite again';
    case 'invite.cancelled':
      return 'Cancelled an invite';
    case 'reply.posted':
      return 'Replied to a review';
    case 'reply.edited':
      return 'Changed a reply';
    case 'agency.used':
      return USED[String(detail.route)] ?? 'Used a page';
    case 'agency.asked':
      return `Asked for access: ${tasks()}`;
    case 'agency.approved':
      return `Gave access: ${tasks()}`;
    case 'agency.declined':
      return 'Turned the request down';
    case 'agency.tasks_changed':
      return `Changed the tasks: ${tasks()}`;
    case 'agency.renewed':
      return `Renewed access for ${AGENCY.accessDays} days`;
    case 'agency.ask_expired':
      return 'The request ran out with no answer';
    case 'agency.access_ended':
      return { owner: 'Ended access', agency: 'Ended access', time: 'Access ran out', removed: 'Access ended: NaiView removed the agency', closed: 'Access ended: the agency closed its workspace' }[detail.how as EndedHow] ?? 'Access ended';
    case 'agency.ask_withdrawn':
      return detail.how === 'removed' ? 'The request ended: NaiView removed the agency' : 'Took the request back';
    default:
      return 'Made a change';
  }
}
