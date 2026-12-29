/** Links out of NaiView (sections 84 and 85) and requests to a business (B04): rules, tags, and which clicks count. Pure. */
import type { FieldError } from '../../platform/forms';
import { charCount, containsEmail, containsPhone, hostBelongsTo, isShortener, num, parseCsv, toCsv } from '../../platform/text';
import { zoneLabel } from '../../platform/zone';
import { TEAM_SIZES } from '../catalog';
import { CONVERSION_EVENTS, type ConversionEvent, LEAD_KINDS, type LeadKind, type LeadStatus, LINK_PURPOSES, type LinkPurpose } from './tables';

export const LINK_ID = /^lnk_[A-Z0-9]{5,10}$/;
export const LINK_ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';

export const PURPOSE_LABEL: Record<LinkPurpose, string> = {
  visit_website: 'Visit website',
  pricing: 'Pricing',
  free_trial: 'Free trial',
  book_demo: 'Book a demo',
  contact_sales: 'Contact sales',
};

export const COUNTRIES: [string, string][] = [
  ['ALL', 'All countries'],
  ['IN', 'India'],
  ['US', 'United States'],
  ['GB', 'United Kingdom'],
  ['AE', 'United Arab Emirates'],
  ['SG', 'Singapore'],
];

/** Which kind of NaiView page sent the visit; becomes utm_campaign. */
const FROM_PAGES = ['listing', 'category', 'compare', 'alternatives', 'pricing', 'ask'] as const;
export type FromPage = (typeof FROM_PAGES)[number];

export function fromPage(v: string | undefined): FromPage {
  return (FROM_PAGES as readonly string[]).includes(v ?? '') ? (v as FromPage) : 'listing';
}

export interface LinkInput {
  url: string;
  purpose: string;
  country: string;
  campaign: string;
}

export interface ValidLink {
  url: string;
  purpose: LinkPurpose;
  country: string;
  campaign: string | null;
}

/** Every rule in the C01 table, with its message. */
export function validateLink(
  input: LinkInput,
  ctx: { companyName: string; provedDomain: string | null; taken: { purpose: string; country: string }[] },
): { ok: true; value: ValidLink } | { ok: false; errors: FieldError[] } {
  const errors: FieldError[] = [];
  const raw = input.url.trim();
  let url: URL | null = null;

  if (!raw) errors.push({ field: 'url', message: 'Enter the web address buyers should open.' });
  else if (!raw.toLowerCase().startsWith('https://')) errors.push({ field: 'url', message: 'Use a secure address that starts with https://' });
  else {
    try {
      url = new URL(raw);
    } catch {
      errors.push({ field: 'url', message: 'That doesn’t look like a web address. Check it and try again.' });
    }
  }
  if (url) {
    const host = url.hostname.toLowerCase();
    if (url.username || url.password) errors.push({ field: 'url', message: 'Remove the user name or password from the address.' });
    else if (url.port && url.port !== '443') errors.push({ field: 'url', message: 'Use the normal https address, without a port number.' });
    else if (isShortener(host)) errors.push({ field: 'url', message: 'Short links hide where people end up. Use the full address on your own website.' });
    else if (!ctx.provedDomain) errors.push({ field: 'url', message: `${ctx.companyName} hasn’t proved a domain yet. Claim the listing with a work email first.` });
    else if (!hostBelongsTo(host, ctx.provedDomain)) {
      errors.push({ field: 'url', message: `${ctx.companyName} hasn’t proved ${host}. Use an address on ${ctx.provedDomain} or one of its subdomains.` });
    } else if ([...url.searchParams.keys()].some((k) => k.toLowerCase().startsWith('utm_') || k.toLowerCase() === 'nv_click')) {
      errors.push({ field: 'url', message: 'Remove your own utm_ tags. NaiView adds them, so your analytics stay correct.' });
    } else if (containsEmail(decodeURIComponent(url.href)) || containsPhone(decodeURIComponent(url.pathname + url.search))) {
      errors.push({ field: 'url', message: 'Remove personal details such as emails or phone numbers. Links are public.' });
    } else if (raw.length > 2000) errors.push({ field: 'url', message: 'Keep the address under 2,000 characters.' });
  }

  if (!(LINK_PURPOSES as readonly string[]).includes(input.purpose)) errors.push({ field: 'purpose', message: 'Choose what this link is for.' });
  if (!COUNTRIES.some(([k]) => k === input.country)) errors.push({ field: 'country', message: 'Choose a country, or All countries.' });
  else if (ctx.taken.some((t) => t.purpose === input.purpose && t.country === input.country)) {
    const label = PURPOSE_LABEL[input.purpose as LinkPurpose] ?? 'this';
    const where = COUNTRIES.find(([k]) => k === input.country)?.[1] ?? input.country;
    errors.push({ field: 'purpose', message: `You already have a ${label} link for ${where}. Stop that one first, or choose another country.` });
  }
  const campaign = input.campaign.trim();
  if (campaign && !/^[a-z0-9_-]{2,40}$/.test(campaign)) errors.push({ field: 'campaign', message: 'Use 2 to 40 lowercase letters, numbers, - or _.' });

  if (errors.length) return { ok: false, errors };
  url!.hash = '';
  return { ok: true, value: { url: url!.toString(), purpose: input.purpose as LinkPurpose, country: input.country, campaign: campaign || null } };
}

/** Adds NaiView's tags (proved websites only). Never the buyer's name, email, phone or account. */
export function taggedUrl(target: string, t: { from: FromPage; purpose: LinkPurpose; clickId: string; sponsored: boolean; campaign: string | null }): string {
  const u = new URL(target);
  u.searchParams.set('utm_source', 'naiview');
  u.searchParams.set('utm_medium', t.sponsored ? 'cpc' : 'referral');
  u.searchParams.set('utm_campaign', t.campaign ?? t.from);
  u.searchParams.set('utm_content', t.purpose);
  u.searchParams.set('nv_click', t.clickId);
  return u.toString();
}

const BOT_UA =
  /bot\b|crawler|spider|slurp|headlesschrome|phantomjs|puppeteer|playwright|python-requests|curl\/|wget\/|httpclient|okhttp|go-http-client|facebookexternalhit|whatsapp|telegrambot|slackbot|discordbot|linkedinbot|twitterbot|skypeuripreview|embedly|preview/i;

export type ClickClass = { counted: true } | { counted: false; reason: 'bot' | 'prefetch' | 'repeat' };

/** Section 85: crawlers, headless browsers, previews and prefetches are not counted. */
export function classifyClick(h: { userAgent: string; purpose: string | null; secPurpose: string | null }): ClickClass {
  if (!h.userAgent || BOT_UA.test(h.userAgent)) return { counted: false, reason: 'bot' };
  if (/prefetch|prerender/i.test(`${h.purpose ?? ''} ${h.secPurpose ?? ''}`)) return { counted: false, reason: 'prefetch' };
  return { counted: true };
}

export function deviceClass(ua: string): 'mobile' | 'tablet' | 'desktop' {
  if (/iPad|Tablet/i.test(ua)) return 'tablet';
  if (/Mobi|Android|iPhone/i.test(ua)) return 'mobile';
  return 'desktop';
}

// ---- Visits report (screen C02) --------------------------------------------------------------------

export const VISITS = { days: 30, chartDays: 14 } as const;

export const FROM_LABEL: Record<FromPage, string> = {
  listing: 'Your listing',
  category: 'Category pages',
  compare: 'Compare pages',
  alternatives: 'Alternatives pages',
  pricing: 'Pricing pages',
  ask: 'Ask NaiView',
};
const DEVICE_LABEL: Record<string, string> = { mobile: 'Phone', desktop: 'Computer', tablet: 'Tablet' };
export const NOT_COUNTED: [reason: 'bot' | 'prefetch' | 'repeat', label: string, why: string][] = [
  ['bot', 'Bots and crawlers', 'Crawlers, headless browsers and link checkers'],
  ['prefetch', 'Previews and prefetches', 'A browser or chat app loading the link before anyone clicks'],
  ['repeat', 'Repeat clicks', 'A second click from one device within 30 seconds counts once'],
];

export const deviceLabel = (d: string): string => DEVICE_LABEL[d] ?? 'Other';

export function countryName(code: string | null): string {
  if (!code || !/^[A-Z]{2}$/.test(code) || code === 'XX' || code === 'T1') return 'Unknown';
  try {
    return new Intl.DisplayNames(['en'], { type: 'region' }).of(code) ?? code;
  } catch {
    return code;
  }
}

export interface Visits {
  zone: string;
  days: string[];
  all: number;
  counted: number;
  notCounted: Record<'bot' | 'prefetch' | 'repeat', number>;
  perDay: { day: string; all: number; counted: number }[];
  byPage: [string, number][];
  byCountry: [string, number][];
  byDevice: [string, number][];
  /** What the business says the visits led to, by the day it happened. */
  led: Record<ConversionEvent, number> & { paidCents: number };
}

// ---- Conversions (section 85) ------------------------------------------------------------------------------

export const CONVERSION = {
  /** How long after the visit a click ID can be reported. */
  clickDays: 30,
  /** $1,000,000: more than that is a slip of the keyboard. */
  valueMaxCents: 100_000_000,
  /** Clocks differ a little between servers. */
  skewMs: 5 * 60_000,
  fileMaxBytes: 500 * 1024,
  rowsMax: 1000,
  uploadsPerHour: 20,
  keepDays: 365,
} as const;

export const CLICK_ID = /^c_[2-9A-HJ-NP-Z]{8}$/;
export const EVENT_LABEL: Record<ConversionEvent, string> = { trial_started: 'Trials started', demo_booked: 'Demos booked', paid: 'Paid' };
const isEvent = (v: unknown): v is ConversionEvent => (CONVERSION_EVENTS as readonly unknown[]).includes(v);

export const CONVERSION_MSG = {
  personal: 'Leave out names, emails and phone numbers. The click ID is all we need.',
  click: 'Use the nv_click value from the address the buyer arrived on, like c_7KQ2M9XA.',
  event: 'Use trial_started, demo_booked or paid.',
  value: 'Use US dollars from 0 to 1,000,000, with 2 decimals at most, or leave it out.',
  time: 'Use a date and time with its zone, like 2026-12-20T10:30:00Z.',
  day: 'Use a date like 2026-12-20, or a date and time with its zone.',
  future: 'This is in the future.',
  early: 'This is before the click.',
  unknown: 'No click on your links has this ID.',
  old: 'Click IDs work for 30 days, and this one is older.',
  again: 'This click and event are counted already.',
} as const;

const PERSONAL_FIELD = /name|e-?mail|phone|mobile|tel\b|contact|customer|person|address|whatsapp|user/i;

/** Whether a field, by its name or what it holds, looks like it says who the buyer is. */
export function looksPersonal(field: string, value: unknown): boolean {
  if (PERSONAL_FIELD.test(field) || containsEmail(field)) return true;
  // A date has as many digits as a phone number.
  if (typeof value === 'string') return containsEmail(value) || (containsPhone(value) && !/^\d{4}-\d{2}-\d{2}/.test(value.trim()));
  if (value && typeof value === 'object') return Object.entries(value).some(([k, v]) => looksPersonal(Array.isArray(value) ? '' : k, v));
  return false;
}

export function cents(usd: number): number | null {
  const c = Math.round(usd * 100);
  return Number.isFinite(usd) && usd >= 0 && c <= CONVERSION.valueMaxCents && Math.abs(usd * 100 - c) < 1e-6 ? c : null;
}

export interface ConversionInput {
  clickId: string;
  event: ConversionEvent;
  valueCents: number | null;
  /** The moment, or the day when only a date was given. */
  occurred: { at: Date; dayOnly: boolean };
}

const DAY_MS = 86_400_000;

/** When it happened, checked against the click. A date alone means some time that day, wherever the business is. */
export function occurredAt(o: ConversionInput['occurred'], clickAt: Date, now: Date): { ok: true; at: Date } | { ok: false; message: string } {
  const t = o.at.getTime();
  const [first, last] = o.dayOnly ? [t - DAY_MS / 2, t + 1.5 * DAY_MS] : [t, t];
  if (first > now.getTime() + CONVERSION.skewMs) return { ok: false, message: CONVERSION_MSG.future };
  if (last < clickAt.getTime() - CONVERSION.skewMs) return { ok: false, message: CONVERSION_MSG.early };
  return { ok: true, at: new Date(Math.min(Math.max(t, clickAt.getTime()), now.getTime())) };
}

const CSV_COLUMNS = ['click_id', 'event', 'occurred_at', 'value_usd'] as const;
type Column = (typeof CSV_COLUMNS)[number];
const TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?(Z|[+-]\d{2}:\d{2})$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

function readTime(v: string): ConversionInput['occurred'] | null {
  if (!TIME.test(v) && !DATE.test(v)) return null;
  const at = new Date(v);
  // 2026-02-30 is a shape, not a day.
  return Number.isNaN(at.getTime()) || (DATE.test(v) && at.toISOString().slice(0, 10) !== v) ? null : { at, dayOnly: DATE.test(v) };
}

export type ConversionFile = { ok: true; rows: (ConversionInput & { row: number })[]; problems: { row: number; message: string }[] } | { ok: false; message: string };

/** Reads the CSV. A file with anything about a person in it is refused whole, and nothing from it is repeated back. */
export function readConversions(text: string): ConversionFile {
  const records = parseCsv(text)
    .map((cells, i) => ({ cells, row: i + 1 }))
    .filter((r) => r.cells.some((c) => c !== ''));
  const head = records.shift()?.cells.map((c) => c.toLowerCase());
  if (!head) return { ok: false, message: 'The file is empty.' };
  if (head.some((c) => !(CSV_COLUMNS as readonly string[]).includes(c) && looksPersonal(c, c)) || records.some((r) => r.cells.some((c) => looksPersonal('', c)))) return { ok: false, message: CONVERSION_MSG.personal };
  if (new Set(head).size !== head.length || head.some((c) => !(CSV_COLUMNS as readonly string[]).includes(c)) || ['click_id', 'event', 'occurred_at'].some((c) => !head.includes(c))) {
    return { ok: false, message: 'The first row must name the columns: click_id, event, occurred_at and, if you have it, value_usd. No others.' };
  }
  if (!records.length) return { ok: false, message: 'The file has no rows under its column names.' };
  if (records.length > CONVERSION.rowsMax) return { ok: false, message: `The file has more than ${num(CONVERSION.rowsMax)} rows. Split it and upload each part.` };
  const rows: (ConversionInput & { row: number })[] = [];
  const problems: { row: number; message: string }[] = [];
  for (const { cells, row } of records) {
    const get = (c: Column) => cells[head.indexOf(c)]?.trim() ?? '';
    const event = get('event').toLowerCase();
    const occurred = readTime(get('occurred_at'));
    const money = get('value_usd').replace(/^\$/, '');
    const valueCents = money === '' ? null : /^\d+(\.\d+)?$/.test(money) ? cents(Number(money)) : null;
    const wrong = !CLICK_ID.test(get('click_id')) ? CONVERSION_MSG.click : !isEvent(event) ? CONVERSION_MSG.event : !occurred ? CONVERSION_MSG.day : money !== '' && valueCents === null ? CONVERSION_MSG.value : null;
    if (wrong) problems.push({ row, message: wrong });
    else rows.push({ row, clickId: get('click_id'), event: event as ConversionEvent, valueCents, occurred: occurred! });
  }
  return { ok: true, rows, problems };
}

/** Counts only: days, pages, countries and devices. Never an address, email or name. */
export function visitsCsv(name: string, v: Visits): string {
  const rows: (string | number)[][] = [
    [`Visits NaiView sent to ${name}'s website, ${v.days[0]} to ${v.days.at(-1)}, days in ${zoneLabel(v.zone)} time (${v.zone})`],
    ['Day', 'Visits', 'Counted after checks'],
    ...v.perDay.map((d) => [d.day, d.all, d.counted]),
    [],
    ['Not counted', 'Visits'],
    ...NOT_COUNTED.map(([k, label]) => [label, v.notCounted[k]]),
    [],
    ['Counted visits by', 'Name', 'Visits'],
    ...v.byPage.map(([k, n]) => ['Page', k, n]),
    ...v.byCountry.map(([k, n]) => ['Country', k, n]),
    ...v.byDevice.map(([k, n]) => ['Device', k, n]),
    [],
    ['Reported by you', 'Count'],
    ...CONVERSION_EVENTS.map((e) => [EVENT_LABEL[e], v.led[e]]),
  ];
  return toCsv(rows);
}

// ---- Requests to a business (B04) ------------------------------------------------------------------------------------

export const LEAD = { perDay: 5, againDays: 30, keepDays: 365, companyMax: 100, messageMax: 1000, noteMax: 1000, followUpDays: 365 } as const;

// ---- Demos at a set time and company interest (B04, S08, V01 to V04) ----------------------------------------------

/** `requestsAnswerIn` is how long a rule's person has, in the business's hours, before a request passes on. */
export const DEMO = {
  aheadDays: 30, lengths: [15, 30, 45, 60], notices: [2, 4, 24, 48], daysOffMax: 60, demosADay: 4, demosADayMax: 20, requestsADayMax: 100,
  markHours: 24, askAfterHours: 2, answerDays: 7, noteMax: 500, linkMax: 500, changesPerDay: 20, requestsAnswerIn: 15,
} as const;

/**
 * `people`: 3, because with 2 either colleague, or a business that already talks to one of them, knows who the other is.
 * With 3, taking away the one person somebody knows of still leaves two.
 */
export const INTEREST = { days: 30, visits: 3, people: 3, high: 6, medium: 3 } as const;

export const LEAD_KIND_LABEL: Record<LeadKind, string> = { demo: 'Product demo', pricing: 'Pricing call' };
export const LEAD_KIND_NOTE: Record<LeadKind, string> = {
  demo: 'A live tour of the parts you ask about.',
  pricing: 'Plans, discounts and contract terms.',
};

export const LEAD_STATUS_LABEL: Record<LeadStatus, string> = {
  new: 'New',
  contacted: 'Contacted',
  qualified: 'Qualified',
  won: 'Won',
  lost: 'Lost',
  withdrawn: 'Withdrawn',
};
/** What a business may move a request to. Withdrawn is the buyer's alone. */
export const LEAD_MOVES = ['new', 'contacted', 'qualified', 'won', 'lost'] as const satisfies readonly LeadStatus[];

export const leadRef = (publicId: string) => `L-${publicId.toUpperCase()}`;

export interface LeadForm {
  kind: string;
  company: string;
  phone: string;
  message: string;
  size: string;
  language: string;
  consent: boolean;
}

export interface LeadDetails {
  name: string;
  email: string;
  company: string;
  phone: string;
  message: string;
  /** Both came later, so requests before them have neither. */
  size?: string;
  language?: string;
}

/** A phone number as people type it: digits with spaces, dashes, brackets and one leading plus; 7 to 15 digits. */
export function tidyPhone(s: string): string | null {
  const t = s.trim().replace(/\s+/g, ' ');
  if (!t) return '';
  if (!/^\+?[0-9 ()-]+$/.test(t)) return null;
  const digits = t.replace(/\D/g, '').length;
  return digits >= 7 && digits <= 15 ? t : null;
}

export function checkLead(f: LeadForm, languages: readonly string[]): FieldError[] {
  const errors: FieldError[] = [];
  if (!(LEAD_KINDS as readonly string[]).includes(f.kind)) errors.push({ field: 'kind', message: 'Choose a demo or a pricing call.' });
  if (charCount(f.company) > LEAD.companyMax) errors.push({ field: 'company', message: `Keep the company name under ${LEAD.companyMax} characters.` });
  if (tidyPhone(f.phone) === null) errors.push({ field: 'phone', message: 'Enter a phone number with 7 to 15 digits, or leave it empty.' });
  if (charCount(f.message) > LEAD.messageMax) errors.push({ field: 'message', message: `Keep it under ${num(LEAD.messageMax)} characters.` });
  if (f.size && !(TEAM_SIZES as readonly string[]).includes(f.size)) errors.push({ field: 'size', message: 'Choose a company size from the list.' });
  if (f.language && !languages.includes(f.language)) errors.push({ field: 'language', message: 'Choose a language from the list.' });
  if (!f.consent) errors.push({ field: 'consent', message: 'Tick the box to share your details with them, or don’t send the request.' });
  return errors;
}
