/** Automations (section 32): the rules, the recipes, and reading an order. No database here. */
import type { FieldError } from '../../platform/forms';
import { dayStart, localDay } from '../../platform/zone';
import type { Action, ActionKind, Checks, OrderFacts, Setting, Spec, Trigger } from './tables';

export const AUTO = {
  /** Until billing exists: the Growth plan's number, as team places are. */
  perBusiness: 10,
  /** Free plan (section 32). Runs over it wait until next month. */
  runsPerMonth: 100,
  keepDays: 90,
  waitDaysMax: 30,
  replyDaysMax: 30,
  /** Tries of an email or an invite, and how long after the first each comes. */
  tryAfterMin: [0, 5, 15],
  /** Tries of a webhook over 24 hours, in minutes after the first. Then the address pauses. */
  hookAfterMin: [0, 5, 30, 120, 480, 1440],
  /** An old secret or key keeps working this long after it is replaced. */
  overlapHours: 24,
  /** A customer's name and email go by then, even if a run still waits. */
  customerDays: 60,
  /** One ask per person per product. */
  askAgainDays: 90,
  testsPerHour: 10,
  orderBytes: 4096,
  ordersPerMinute: 60,
  ordersPerDay: 1000,
  /** Orders waiting to ask at once. Past it new ones are turned away, so details don't pile up. */
  ordersWaiting: 500,
  wrongKeysPer15Min: 20,
} as const;

export const TRIGGER_NAME: Record<Trigger, string> = {
  order: 'An order is delivered',
  review: 'A review goes live',
  waiting: 'A review waits for a reply',
  decided: 'A removal request or an appeal is decided',
  earned: 'You earn an award or keep a promise',
  request: 'A buyer asks for a demo or a pricing call',
  weekly: 'Every week',
};

export const TRIGGER_HELP: Record<Trigger, string> = {
  order: 'Your own system tells us. This is the only one that can ask a customer for a review.',
  review: 'Any review, or only some stars. Choosing stars can only email your team.',
  waiting: 'After the number of days you choose.',
  decided: 'Your removal request, or the reviewer’s appeal after one.',
  earned: 'Awards run on the day they’re announced.',
  request: 'The message says what they asked for. Who asked stays in Requests from buyers.',
  weekly: 'New reviews, rating and replies waiting, on the day and hour you choose.',
};

export const ACTION_NAME: Record<ActionKind, string> = { email: 'Email people on your team', invite: 'Send the customer a review invite', webhook: 'Call your webhook' };

export const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'] as const;

/** What a trigger may do. A choice by stars may only tell the team. */
export function actionsFor(trigger: Trigger, setting: Setting = {}): ActionKind[] {
  if (setting.stars) return ['email'];
  return trigger === 'order' ? ['invite', 'email', 'webhook'] : ['email', 'webhook'];
}

/** Words that sort customers by how they feel. A product name is the only free text a check has, so it can't carry them. */
const FEELING = /\b(nps|csat|ces|stars?|ratings?|rated|scores?|sentiment|surveys?|happy|unhappy|satisf\w*|dissatisf\w*|unsatisf\w*|angry|promoters?|detractors?|passives?|positive|negative|likes?|loves?|loved|complain\w*|feedback)\b/i;
export const soundsLikeFeeling = (s: string): boolean => FEELING.test(s.normalize('NFKC').replace(/[_-]+/g, ' '));

export const GATING = 'Checks that guess how a customer feels aren’t allowed. Invites go to every customer who matches the order rules.';

/** The guardrails, for a form being saved and again for a run about to act. Null when the automation may run. */
export function brokenRule(s: Spec): string | null {
  const kinds = s.actions.map((a) => a.kind);
  if (!kinds.length || kinds.length > 2 || new Set(kinds).size !== kinds.length) return 'Choose one or two actions.';
  if (s.setting.stars && s.trigger !== 'review') return GATING;
  if (s.trigger !== 'order' && Object.keys(s.checks).length) return 'Only an order has facts to check.';
  if (s.checks.product && soundsLikeFeeling(s.checks.product)) return GATING;
  if (Object.keys(s.checks).some((k) => !['minValue', 'currency', 'product', 'country'].includes(k))) return GATING;
  const allowed = actionsFor(s.trigger, s.setting);
  if (kinds.some((k) => !allowed.includes(k))) return s.setting.stars ? 'An automation that chooses by stars can only email your team.' : 'Only a delivered order can ask a customer for a review.';
  return null;
}

/** Whether an order matches, and if not, the fact that didn't. */
export function unmetCheck(c: Checks, f: OrderFacts): string | null {
  if (c.minValue !== undefined && (f.value === undefined || f.currency !== c.currency || f.value < c.minValue)) return `The order isn’t worth ${c.currency} ${c.minValue} or more.`;
  if (c.product && f.product?.trim().toLowerCase() !== c.product.toLowerCase()) return `The order isn’t for “${c.product}”.`;
  if (c.country && f.country !== c.country) return `The order isn’t from ${c.country}.`;
  return null;
}

// ---- The form (T02) ---------------------------------------------------------------------------------------

export interface AutoForm {
  name: string;
  trigger: Trigger;
  stars: string[];
  days: string;
  weekday: string;
  hour: string;
  minValue: string;
  currency: string;
  product: string;
  country: string;
  wait: string;
  waitUnit: string;
  actions: string[];
  to: string[];
  everyone: boolean;
  permission: boolean;
  noReward: boolean;
}

export const blankForm = (trigger: Trigger): AutoForm => ({
  name: '', trigger, stars: [], days: '2', weekday: '1', hour: '9', minValue: '', currency: 'USD', product: '', country: '', wait: '0', waitUnit: 'hours', actions: [], to: [], everyone: false, permission: false, noReward: false,
});

const whole = (v: string): number => (/^\d{1,3}$/.test(v.trim()) ? Number(v.trim()) : -1);

export type Checked = { ok: true; name: string; spec: Spec } | { ok: false; errors: FieldError[] };

/** `team` holds the ids that may be emailed: the people on the team now. */
export function checkForm(f: AutoForm, team: string[]): Checked {
  const errors: FieldError[] = [];
  const no = (field: string, message: string) => void errors.push({ field, message });
  const name = f.name.replace(/\s+/g, ' ').trim();
  if ([...name].length < 3 || [...name].length > 60) no('name', 'Give it a name of 3 to 60 characters.');

  const setting: Setting = {};
  if (f.trigger === 'review' && f.stars.length) {
    const stars = [...new Set(f.stars.map(Number))].sort();
    if (stars.some((n) => ![1, 2, 3, 4, 5].includes(n))) no('stars', 'Choose from 1 to 5 stars.');
    // All five is the same as any review, which may also call a webhook.
    else if (stars.length < 5) setting.stars = stars;
  }
  if (f.trigger === 'waiting') {
    setting.days = whole(f.days);
    if (setting.days < 1 || setting.days > AUTO.replyDaysMax) no('days', `Choose 1 to ${AUTO.replyDaysMax} days.`);
  }
  if (f.trigger === 'weekly') {
    setting.weekday = whole(f.weekday);
    setting.hour = whole(f.hour);
    if (setting.weekday < 0 || setting.weekday > 6) no('weekday', 'Choose a day.');
    if (setting.hour < 0 || setting.hour > 23) no('hour', 'Choose an hour.');
  }

  const checks: Checks = {};
  if (f.trigger === 'order') {
    const min = f.minValue.replace(/,/g, '').trim();
    if (min) {
      const value = /^\d{1,9}(\.\d{1,2})?$/.test(min) ? Number(min) : 0;
      if (value <= 0) no('min_value', 'Enter an amount, like 50.');
      const currency = f.currency.trim().toUpperCase();
      if (!/^[A-Z]{3}$/.test(currency)) no('currency', 'Use a 3-letter currency code, like USD.');
      checks.minValue = value;
      checks.currency = currency;
    }
    const product = f.product.replace(/\s+/g, ' ').trim();
    if (product) {
      if ([...product].length > 80) no('product', 'Use 80 characters or fewer.');
      else if (soundsLikeFeeling(product)) no('product', GATING);
      checks.product = product;
    }
    const country = f.country.trim().toUpperCase();
    if (country) {
      if (!/^[A-Z]{2}$/.test(country)) no('country', 'Use a 2-letter country code, like IN.');
      checks.country = country;
    }
  }

  // A weekly time and a count of days are already the wait.
  const wait = f.trigger === 'weekly' || f.trigger === 'waiting' ? 0 : whole(f.wait || '0');
  const waitHours = wait * (f.waitUnit === 'days' ? 24 : 1);
  if (wait < 0 || waitHours > AUTO.waitDaysMax * 24) no('wait', `Wait ${AUTO.waitDaysMax} days at most.`);

  const allowed = actionsFor(f.trigger, setting);
  const kinds = [...new Set(f.actions)];
  if (!kinds.length || kinds.length > 2) no('actions', 'Choose one or two actions.');
  else if (kinds.some((k) => !allowed.includes(k as ActionKind))) no('actions', setting.stars ? 'An automation that chooses by stars can only email your team.' : 'Choose from the actions listed.');
  const actions = (['invite', 'email', 'webhook'] as const)
    .filter((k) => kinds.includes(k))
    .map((kind): Action => (kind === 'email' ? { kind, to: [...new Set(f.to)].filter((id) => team.includes(id)) } : { kind }));
  if (actions.some((a) => a.kind === 'email' && !a.to?.length)) no('to', 'Choose at least one person to email.');
  if (kinds.includes('invite')) {
    if (!f.everyone) no('everyone', 'Confirm your system sends every order, not only happy customers.');
    if (!f.permission) no('permission', 'Confirm you send only customers who agreed to emails.');
    if (!f.noReward) no('no_reward', 'Confirm you’re not offering anything for a review.');
  }
  const spec: Spec = { trigger: f.trigger, setting, checks, waitHours, actions };
  if (!errors.length) {
    const broken = brokenRule(spec);
    if (broken) no('actions', broken);
  }
  return errors.length ? { ok: false, errors } : { ok: true, name, spec };
}

/** A saved automation as the form shows it. The three confirmations are asked again on every save. */
export function asForm(name: string, s: Spec): AutoForm {
  const days = s.waitHours > 0 && s.waitHours % 24 === 0;
  return {
    ...blankForm(s.trigger),
    name,
    stars: (s.setting.stars ?? []).map(String),
    days: String(s.setting.days ?? 2),
    weekday: String(s.setting.weekday ?? 1),
    hour: String(s.setting.hour ?? 9),
    minValue: s.checks.minValue === undefined ? '' : String(s.checks.minValue),
    currency: s.checks.currency ?? 'USD',
    product: s.checks.product ?? '',
    country: s.checks.country ?? '',
    wait: String(days ? s.waitHours / 24 : s.waitHours),
    waitUnit: days ? 'days' : 'hours',
    actions: s.actions.map((a) => a.kind),
    to: s.actions.flatMap((a) => a.to ?? []),
  };
}

const waitText = (h: number) => (h === 0 ? 'at once' : h % 24 === 0 ? `after ${h / 24} ${h === 24 ? 'day' : 'days'}` : `after ${h} ${h === 1 ? 'hour' : 'hours'}`);
const hourText = (h: number) => `${String(h).padStart(2, '0')}:00`;

/** When it runs, in one line. */
export function whenLine(s: Spec): string {
  if (s.trigger === 'review' && s.setting.stars) return `A review with ${s.setting.stars.join(', ')} ${s.setting.stars.length === 1 && s.setting.stars[0] === 1 ? 'star' : 'stars'} goes live`;
  if (s.trigger === 'waiting') return `A review waits ${s.setting.days} ${s.setting.days === 1 ? 'day' : 'days'} for a reply`;
  if (s.trigger === 'weekly') return `Every ${WEEKDAYS[s.setting.weekday ?? 1]} at ${hourText(s.setting.hour ?? 9)}`;
  return TRIGGER_NAME[s.trigger];
}

export function thenLine(s: Spec): string {
  const people = s.actions.find((a) => a.kind === 'email')?.to?.length ?? 0;
  const what = s.actions.map((a) => (a.kind === 'email' ? `email ${people} ${people === 1 ? 'person' : 'people'}` : a.kind === 'invite' ? 'send the customer a review invite' : 'call your webhook')).join(' and ');
  return `${what.charAt(0).toUpperCase()}${what.slice(1)} ${waitText(s.waitHours)}`;
}

export function checksLine(c: Checks): string | null {
  const parts = [c.minValue === undefined ? '' : `worth ${c.currency} ${c.minValue} or more`, c.product ? `for “${c.product}”` : '', c.country ? `from ${c.country}` : ''].filter(Boolean);
  return parts.length ? `Only orders ${parts.join(', ')}` : null;
}

// ---- Recipes (T03) ----------------------------------------------------------------------------------------

export interface Recipe {
  key: string;
  title: string;
  text: string;
  form: AutoForm;
}

export const RECIPES: Recipe[] = [
  { key: 'ask', title: 'Ask for a review after delivery', text: 'Three days after your system says an order is delivered, the customer gets a one-time review link.', form: { ...blankForm('order'), name: 'Ask for a review after delivery', wait: '3', waitUnit: 'days', actions: ['invite'] } },
  { key: 'low', title: 'Tell the team about low ratings', text: 'An email when a review with 1, 2 or 3 stars goes live, so someone can reply.', form: { ...blankForm('review'), name: 'Low ratings to the team', stars: ['1', '2', '3'], actions: ['email'] } },
  { key: 'reply', title: 'Don’t leave a review unanswered', text: 'An email when a review has waited 2 days for a reply.', form: { ...blankForm('waiting'), name: 'Reviews waiting for a reply', actions: ['email'] } },
  { key: 'decided', title: 'Hear about decisions', text: 'An email when we decide a removal request, or an appeal after one.', form: { ...blankForm('decided'), name: 'Decisions on removal requests', actions: ['email'] } },
  { key: 'earned', title: 'Share an award or a kept promise', text: 'An email to the people who post your news.', form: { ...blankForm('earned'), name: 'Awards and kept promises', actions: ['email'] } },
  { key: 'request', title: 'Send buyer requests to your system', text: 'Your webhook is called when a buyer asks for a demo or a pricing call.', form: { ...blankForm('request'), name: 'Buyer requests to our system', actions: ['webhook'] } },
  { key: 'weekly', title: 'Weekly numbers', text: 'New reviews, rating and replies waiting, every Monday at 09:00.', form: { ...blankForm('weekly'), name: 'Weekly numbers', actions: ['email'] } },
];

// ---- Times ------------------------------------------------------------------------------------------------

const DAY = 86_400_000;

/** The next time the zone's clock shows this day and hour, after `now`. */
export function nextWeekly(now: Date, zone: string, weekday: number, hour: number): Date {
  const today = Date.parse(`${localDay(now, zone)}T00:00:00Z`);
  for (let i = 0; ; i++) {
    const day = new Date(today + i * DAY);
    if (day.getUTCDay() !== weekday) continue;
    const at = new Date(dayStart(zone, day.toISOString().slice(0, 10)) + hour * 3_600_000);
    if (at > now) return at;
  }
}

// ---- An order from the business's system ------------------------------------------------------------------

export interface OrderIn {
  ref: string;
  firstName: string;
  email: string;
  facts: OrderFacts;
}

const TOP = ['event', 'order_id', 'consent', 'customer', 'order'];
const CUSTOMER = ['first_name', 'email'];
const ORDER = ['value', 'currency', 'product', 'country'];

type OrderRead = { ok: true; value: OrderIn } | { ok: false; field: string; message: string };

/**
 * Reads the JSON strictly: a field we don't know is refused, by name. That keeps out personal data nobody asked for,
 * and a rating or a survey answer sent along can't be used by accident. Name and email are checked by invites' rules.
 */
export function readOrder(raw: unknown): OrderRead {
  const no = (field: string, message: string): OrderRead => ({ ok: false, field, message });
  const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
  const stray = (o: Record<string, unknown>, known: string[]) => Object.keys(o).find((k) => !known.includes(k));
  if (!isObject(raw)) return no('body', 'Send one JSON object.');
  const extra = stray(raw, TOP);
  if (extra !== undefined) return no(extra.slice(0, 40), 'Remove this field. Only event, order_id, consent, customer and order are read.');
  if (raw.event !== 'order.delivered') return no('event', 'Send "order.delivered".');
  const ref = raw.order_id;
  if (typeof ref !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._#/-]{0,63}$/.test(ref)) return no('order_id', 'Send text of 1 to 64 letters, numbers and . _ # / -');
  if (raw.consent !== true) return no('consent', 'Send true, and only for customers who agreed to get your emails.');
  const customer = raw.customer;
  if (!isObject(customer)) return no('customer', 'Send an object with first_name and email.');
  const extraCustomer = stray(customer, CUSTOMER);
  if (extraCustomer !== undefined) return no(`customer.${extraCustomer.slice(0, 40)}`, 'Remove this field. Only first_name and email are read.');
  if (typeof customer.first_name !== 'string') return no('customer.first_name', 'Send the customer’s first name as text.');
  if (typeof customer.email !== 'string') return no('customer.email', 'Send the customer’s email as text.');
  const facts: OrderFacts = {};
  if (raw.order !== undefined) {
    const o = raw.order;
    if (!isObject(o)) return no('order', 'Send an object, or leave it out.');
    const extraOrder = stray(o, ORDER);
    if (extraOrder !== undefined) return no(`order.${extraOrder.slice(0, 40)}`, 'Remove this field. Only value, currency, product and country are read.');
    if (o.value !== undefined || o.currency !== undefined) {
      if (typeof o.value !== 'number' || !Number.isFinite(o.value) || o.value < 0 || o.value > 999_999_999) return no('order.value', 'Send a number from 0 to 999999999.');
      if (typeof o.currency !== 'string' || !/^[A-Z]{3}$/.test(o.currency)) return no('order.currency', 'Send a 3-letter code, like USD.');
      facts.value = o.value;
      facts.currency = o.currency;
    }
    if (o.product !== undefined) {
      if (typeof o.product !== 'string' || !o.product.trim() || [...o.product].length > 80 || o.product.includes('\0')) return no('order.product', 'Send text of 1 to 80 characters.');
      facts.product = o.product.replace(/\s+/g, ' ').trim();
    }
    if (o.country !== undefined) {
      if (typeof o.country !== 'string' || !/^[A-Z]{2}$/.test(o.country)) return no('order.country', 'Send a 2-letter code, like IN.');
      facts.country = o.country;
    }
  }
  return { ok: true, value: { ref, firstName: customer.first_name.slice(0, 100), email: customer.email.slice(0, 320), facts } };
}
