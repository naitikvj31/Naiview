/** Sends a designed email: the template's HTML and plain-text twin, from the right NaiView sender. */
import type { AppConfig } from '../../platform/config';
import type { Deps } from '../../platform/deps';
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

export async function sendEmail<K extends EmailKey>(
  deps: Pick<Deps, 'config' | 'mailer'>,
  to: string,
  key: K,
  values: EmailValues<K>,
): Promise<void> {
  const ctx = emailContext(deps.config);
  const build = EMAILS[key].build as (v: EmailValues<K>, c: EmailContext) => EmailSpec;
  const spec = build(values, ctx);
  const mail = renderEmail(spec, ctx);
  await deps.mailer.send({ to, from: mail.from, subject: mail.subject, text: mail.text, html: mail.html, kind: EMAILS[key].id, unsubscribeUrl: spec.unsubscribeHref });
}

const DAY = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' });

/** "24 Dec 2026", in India time: how every email writes a date. */
export function emailDate(d: Date): string {
  return DAY.format(d).replace(/Sept/, 'Sep');
}
