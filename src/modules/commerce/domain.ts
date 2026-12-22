/** Links out of NaiView (sections 84 and 85): link rules, tags, and which clicks count. Pure. */
import type { FieldError } from '../../platform/forms';
import { containsEmail, containsPhone, hostBelongsTo, isShortener, toCsv } from '../../platform/text';
import { LINK_PURPOSES, type LinkPurpose } from './tables';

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
const DAY_MS = 86_400_000;

/** Time zones a business can read its days in. Offsets are all whole quarter hours, which the counts rely on. */
export const ZONES: [zone: string, label: string][] = [
  ['UTC', 'UTC'],
  ['America/Los_Angeles', 'US Pacific'],
  ['America/Denver', 'US Mountain'],
  ['America/Chicago', 'US Central'],
  ['America/New_York', 'US Eastern'],
  ['America/Sao_Paulo', 'Brazil (São Paulo)'],
  ['Europe/London', 'United Kingdom'],
  ['Europe/Berlin', 'Central Europe'],
  ['Africa/Lagos', 'West Africa'],
  ['Africa/Johannesburg', 'South Africa'],
  ['Africa/Nairobi', 'East Africa'],
  ['Asia/Riyadh', 'Saudi Arabia'],
  ['Asia/Dubai', 'United Arab Emirates'],
  ['Asia/Karachi', 'Pakistan'],
  ['Asia/Kolkata', 'India'],
  ['Asia/Kathmandu', 'Nepal'],
  ['Asia/Dhaka', 'Bangladesh'],
  ['Asia/Jakarta', 'Indonesia (Jakarta)'],
  ['Asia/Singapore', 'Singapore'],
  ['Asia/Tokyo', 'Japan'],
  ['Australia/Sydney', 'Australia (Sydney)'],
  ['Pacific/Auckland', 'New Zealand'],
];
const ZONE_OF: Record<string, string> = {
  IN: 'Asia/Kolkata', AE: 'Asia/Dubai', SG: 'Asia/Singapore', GB: 'Europe/London', IE: 'Europe/London', DE: 'Europe/Berlin', FR: 'Europe/Berlin', NL: 'Europe/Berlin', ES: 'Europe/Berlin',
  IT: 'Europe/Berlin', NP: 'Asia/Kathmandu', BD: 'Asia/Dhaka', PK: 'Asia/Karachi', SA: 'Asia/Riyadh', JP: 'Asia/Tokyo', NG: 'Africa/Lagos', KE: 'Africa/Nairobi', ZA: 'Africa/Johannesburg', NZ: 'Pacific/Auckland',
};
/** Any real IANA zone name, such as a browser reports. */
export function isZone(z: string | undefined | null): z is string {
  if (!z || z.length > 64 || !/^[A-Za-z][A-Za-z0-9_+-]*(\/[A-Za-z0-9_+-]+){0,2}$/.test(z)) return false;
  try {
    new Intl.DateTimeFormat('en', { timeZone: z });
    return true;
  } catch {
    return false;
  }
}
/** The zone for a country with one time zone; countries with several start on UTC. */
export const zoneFor = (country: string | null | undefined): string => ZONE_OF[country ?? ''] ?? 'UTC';
export const zoneLabel = (z: string): string => ZONES.find(([k]) => k === z)?.[1] ?? z.replace(/_/g, ' ');

/** Minutes the zone is ahead of UTC at that moment. */
function offsetMinutes(zone: string, at: number): number {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', { timeZone: zone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' })
      .formatToParts(new Date(at))
      .map((x) => [x.type, x.value]),
  );
  const asUtc = Date.UTC(Number(p.year), Number(p.month) - 1, Number(p.day), Number(p.hour), Number(p.minute), Number(p.second));
  return Math.round((asUtc - Math.floor(at / 1000) * 1000) / 60_000);
}

/** When a calendar day (YYYY-MM-DD) begins in the zone. */
function dayStart(zone: string, ymd: string): number {
  const guess = Date.parse(`${ymd}T00:00:00Z`);
  const first = guess - offsetMinutes(zone, guess) * 60_000;
  return guess - offsetMinutes(zone, first) * 60_000;
}

const shift = (ymd: string, days: number) => new Date(Date.parse(`${ymd}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);

/** The last n days in the zone, oldest first, as YYYY-MM-DD, and when each begins, plus when the next day begins. */
export function lastDays(now: Date, n: number, zone = 'UTC'): { days: string[]; starts: number[] } {
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
  const days = Array.from({ length: n }, (_, i) => shift(today, i - n + 1));
  return { days, starts: [...days, shift(today, 1)].map((d) => dayStart(zone, d)) };
}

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
  ];
  return toCsv(rows);
}
