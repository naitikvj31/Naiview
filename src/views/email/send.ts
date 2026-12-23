/** Sends a designed email: the template's HTML and plain-text twin, from the right NaiView sender. */
import type { AppConfig } from '../../platform/config';
import type { Deps } from '../../platform/deps';
import { currentZone } from '../../platform/zone';
import { type EmailContext, type EmailSpec, renderEmail } from './layout';
import { EMAILS, type EmailKey } from './templates';

function emailContext(config: AppConfig): EmailContext {
  return {
    siteUrl: config.siteUrl,
    adminUrl: config.adminUrl,
    logoUrl: `${config.siteUrl}/brand/email-logo.png`,
    address: config.mailPostalAddress,
  };
}

/** The values a template needs: the same shape as its sample. */
export type EmailValues<K extends EmailKey> = (typeof EMAILS)[K]['sample'];

/** An email that is ready to send: which one, and its values. */
export type EmailDraft = { [K in EmailKey]: { key: K; values: EmailValues<K> } }[EmailKey];

function build(config: AppConfig, draft: EmailDraft) {
  const ctx = emailContext(config);
  const spec = (EMAILS[draft.key].build as (v: EmailDraft['values'], c: EmailContext) => EmailSpec)(draft.values, ctx);
  return { spec, mail: renderEmail(spec, ctx) };
}

export async function sendDraft(deps: Pick<Deps, 'config' | 'mailer'>, to: string, draft: EmailDraft): Promise<void> {
  const { spec, mail } = build(deps.config, draft);
  await deps.mailer.send({ to, from: mail.from, subject: mail.subject, text: mail.text, html: mail.html, kind: EMAILS[draft.key].id, unsubscribeUrl: spec.unsubscribeHref });
}

export async function sendEmail<K extends EmailKey>(deps: Pick<Deps, 'config' | 'mailer'>, to: string, key: K, values: EmailValues<K>): Promise<void> {
  await sendDraft(deps, to, { key, values } as EmailDraft);
}

/** The words of an email, for staff to read before it goes. */
export function previewEmail(deps: Pick<Deps, 'config'>, draft: EmailDraft): { subject: string; text: string } {
  const { mail } = build(deps.config, draft);
  return { subject: mail.subject, text: mail.text };
}

const DAYS = new Map<string, Intl.DateTimeFormat>();
const MOMENTS = new Map<string, Intl.DateTimeFormat>();

/** "Tue 22 Dec 2026, 1:00 pm IST": a deadline to the minute, in the reader's zone. */
export function emailMoment(d: Date, zone = currentZone()): string {
  let f = MOMENTS.get(zone);
  if (!f) {
    f = new Intl.DateTimeFormat('en-IN', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit', hour12: true, timeZone: zone, timeZoneName: 'short' });
    MOMENTS.set(zone, f);
  }
  const p = Object.fromEntries(f.formatToParts(d).map((x) => [x.type, x.value]));
  return `${p.weekday} ${p.day} ${String(p.month).replace(/Sept/, 'Sep')} ${p.year}, ${p.hour}:${p.minute} ${p.dayPeriod} ${p.timeZoneName}`;
}

/** "24 Dec 2026": how every email writes a date. In the zone given, else the request's (UTC for background work). */
export function emailDate(d: Date, zone = currentZone()): string {
  let f = DAYS.get(zone);
  if (!f) {
    f = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: zone });
    DAYS.set(zone, f);
  }
  return f.format(d).replace(/Sept/, 'Sep');
}
