/** Links out of NaiView (sections 84 and 85): link rules, tags, and which clicks count. Pure. */
import type { FieldError } from '../../platform/forms';
import { containsEmail, containsPhone, hostBelongsTo, isShortener } from '../../platform/text';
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
