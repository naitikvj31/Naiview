/** Sends a designed email: the template's HTML and plain-text twin, from the right NaiView sender. */
import type { AppConfig } from '../../platform/config';
import type { Deps, Lang } from '../../platform/deps';
import { isZone } from '../../platform/zone';
import { type EmailContext, renderEmail } from './layout';
import { hasHindi, specOf } from './hi';
import { EMAILS, type EmailKey } from './templates';

function emailContext(config: AppConfig): EmailContext {
  return {
    siteUrl: config.siteUrl,
    adminUrl: config.adminUrl,
    logoUrl: `${config.siteUrl}/brand/email-logo.png`,
    address: config.mailPostalAddress,
  };
}

/**
 * A date in an email, not yet written: only the send knows who reads it, so only the send picks the zone and the
 * language. It writes itself for a zone, or for a reader whose zone we don't know (null).
 */
export class EmailWhen {
  constructor(readonly write: (zone: string | null, lang?: Lang) => string) {}

  /** The date with words around it. */
  within(words: (date: string) => string): EmailWhen {
    return new EmailWhen((zone, lang) => words(this.write(zone, lang)));
  }

  /** Put into other text by mistake, it still names UTC rather than showing someone else's day. */
  toString(): string {
    return this.write(null);
  }
}

/** Any text in an email may be a date that is written when it goes. */
type Dated<T> = T extends string ? (string extends T ? T | EmailWhen : T) : T extends (infer U)[] ? Dated<U>[] : T extends object ? { [K in keyof T]: Dated<T[K]> } : T;

/** The values a template needs: the same shape as its sample, with dates still to be written. */
export type EmailValues<K extends EmailKey> = Dated<(typeof EMAILS)[K]['sample']>;

/** An email that is ready to send: which one, and its values. */
export type EmailDraft = { [K in EmailKey]: { key: K; values: EmailValues<K> } }[EmailKey];

const hasDate = (v: unknown): boolean => v instanceof EmailWhen || (typeof v === 'object' && v !== null && Object.values(v).some(hasDate));

function written(v: unknown, zone: string | null, lang: Lang): unknown {
  if (v instanceof EmailWhen) return v.write(zone, lang);
  if (Array.isArray(v)) return v.map((x) => written(x, zone, lang));
  return typeof v === 'object' && v !== null ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, written(x, zone, lang)])) : v;
}

function build(config: AppConfig, draft: EmailDraft, zone: string | null, lang: Lang) {
  const ctx = emailContext(config);
  const spec = specOf(draft.key, (l) => written(draft.values, zone, l), ctx, lang);
  return { spec, mail: renderEmail(spec, ctx) };
}

type Sender = Pick<Deps, 'config' | 'mailer' | 'db' | 'keys' | 'zoneOf'>;

/**
 * Writes the email in the language of the person at `to`, and its dates in their zone. The request that led to the
 * email has no say in either. `own`: the language of the account an email is about, for an address with no account.
 */
export async function sendDraft(deps: Sender, to: string, draft: EmailDraft, own?: Lang): Promise<void> {
  const canChoose = deps.config.hindi && hasHindi(draft.key);
  const reader = canChoose || hasDate(draft.values) ? await deps.zoneOf(deps, to) : null;
  const lang = canChoose ? (own ?? reader?.lang ?? 'en') : 'en';
  const { spec, mail } = build(deps.config, draft, isZone(reader?.zone) ? reader.zone : null, lang);
  await deps.mailer.send({ to, from: mail.from, subject: mail.subject, text: mail.text, html: mail.html, kind: EMAILS[draft.key].id, unsubscribeUrl: spec.unsubscribeHref });
}

export async function sendEmail<K extends EmailKey>(deps: Sender, to: string, key: K, values: EmailValues<K>, own?: Lang): Promise<void> {
  await sendDraft(deps, to, { key, values } as EmailDraft, own);
}

/** The words of an email, for staff to read before it goes: in English unless asked, with dates in UTC that say so. Staff don't see a member's zone or language. */
export function previewEmail(deps: Pick<Deps, 'config'>, draft: EmailDraft, lang: Lang = 'en'): { subject: string; text: string } {
  const { mail } = build(deps.config, draft, null, lang);
  return { subject: mail.subject, text: mail.text };
}

/** Words with a date in them that go to one person outside an email, such as a notification. */
export async function wordsFor(deps: Pick<Deps, 'db' | 'keys' | 'zoneOf'>, to: string, when: EmailWhen): Promise<string> {
  const zone = (await deps.zoneOf(deps, to))?.zone;
  return when.write(isZone(zone) ? zone : null);
}

const DAYS = new Map<string, Intl.DateTimeFormat>();
const MOMENTS = new Map<string, Intl.DateTimeFormat>();

function moment(d: Date, zone: string): string {
  let f = MOMENTS.get(zone);
  if (!f) {
    f = new Intl.DateTimeFormat('en-IN', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit', hour12: true, timeZone: zone, timeZoneName: 'short' });
    MOMENTS.set(zone, f);
  }
  const p = Object.fromEntries(f.formatToParts(d).map((x) => [x.type, x.value]));
  return `${p.weekday} ${p.day} ${String(p.month).replace(/Sept/, 'Sep')} ${p.year}, ${p.hour}:${p.minute} ${p.dayPeriod} ${p.timeZoneName}`;
}

function day(d: Date, zone: string): string {
  let f = DAYS.get(zone);
  if (!f) {
    f = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: zone });
    DAYS.set(zone, f);
  }
  return f.format(d).replace(/Sept/, 'Sep');
}

const HI_MONTHS = ['जनवरी', 'फ़रवरी', 'मार्च', 'अप्रैल', 'मई', 'जून', 'जुलाई', 'अगस्त', 'सितंबर', 'अक्टूबर', 'नवंबर', 'दिसंबर'];
const HI_DAYS: Record<string, string> = { Mon: 'सोमवार', Tue: 'मंगलवार', Wed: 'बुधवार', Thu: 'गुरुवार', Fri: 'शुक्रवार', Sat: 'शनिवार', Sun: 'रविवार' };
/** The part of the day Hindi names where English says am or pm. */
const hiPart = (hour: number) => (hour < 4 || hour >= 20 ? 'रात' : hour < 12 ? 'सुबह' : hour < 16 ? 'दोपहर' : 'शाम');
const HI_PARTS = new Map<string, Intl.DateTimeFormat>();

/** Written by hand: "दिस॰" and "1:00 pm", as the browser's own Hindi has it, is not how people write a date. */
function hindi(d: Date, zone: string, withTime: boolean): string {
  let f = HI_PARTS.get(zone);
  if (!f) {
    f = new Intl.DateTimeFormat('en-IN', { weekday: 'short', day: 'numeric', month: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit', hourCycle: 'h23', timeZone: zone, timeZoneName: 'short' });
    HI_PARTS.set(zone, f);
  }
  const p = Object.fromEntries(f.formatToParts(d).map((x) => [x.type, x.value]));
  const date = `${p.day} ${HI_MONTHS[Number(p.month) - 1]} ${p.year}`;
  if (!withTime) return date;
  const hour = Number(p.hour);
  return `${HI_DAYS[p.weekday!]}, ${date}, ${hiPart(hour)} ${hour % 12 || 12}:${p.minute} बजे (${p.timeZoneName})`;
}

/** `own`: the recipient's own zone as this record knows it, for when their account has none. Never anyone else's. */
const known = (zone: string | null, own?: string): string | null => zone ?? (isZone(own) && own !== 'UTC' ? own : null);

/** "Tue 22 Dec 2026, 1:00 pm IST": a deadline to the minute, in the recipient's zone, or in UTC when we don't know it. */
export const emailMoment = (d: Date, own?: string): EmailWhen => new EmailWhen((zone, lang) => (lang === 'hi' ? hindi(d, known(zone, own) ?? 'UTC', true) : moment(d, known(zone, own) ?? 'UTC')));

/** "24 Dec 2026": how every email writes a date. In the recipient's zone, or "24 Dec 2026 (UTC)" when we don't know it. */
export const emailDate = (d: Date, own?: string): EmailWhen =>
  new EmailWhen((zone, lang) => {
    const z = known(zone, own);
    const text = lang === 'hi' ? hindi(d, z ?? 'UTC', false) : day(d, z ?? 'UTC');
    return z ? text : `${text} (UTC)`;
  });
