/**
 * Real email through Amazon SES (section 12). The request is signed here (AWS Signature Version 4) instead of pulling
 * in the AWS SDK, which would add hundreds of KB to the Worker for one call. The message goes as raw MIME, so the
 * one-click unsubscribe headers (RFC 8058) are ours to set.
 *
 * Bounces and complaints: SES's account-level suppression list stops mail to those addresses (docs/EMAIL.md).
 */
import type { AppConfig } from './config';
import { type Mailer, type MailMessage, MailUnsure, UnconfiguredMailer } from './deps';

export interface SesSettings {
  region: string;
  accessKeyId: string;
  secretAccessKey: string;
  configurationSet: string | null;
}

const enc = new TextEncoder();

const hex = (buf: ArrayBuffer) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');

async function sha256Hex(data: string): Promise<string> {
  return hex(await crypto.subtle.digest('SHA-256', enc.encode(data)));
}

async function hmac(key: BufferSource, data: string): Promise<ArrayBuffer> {
  const k = await crypto.subtle.importKey('raw', key, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return crypto.subtle.sign('HMAC', k, enc.encode(data));
}

/** "20150830T123600Z" */
const amzDate = (d: Date) => d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');

export interface SignInput {
  method: string;
  url: string;
  /** Lower-case names. Host and x-amz-date are added. */
  headers: Record<string, string>;
  body: string;
  region: string;
  service: string;
  accessKeyId: string;
  secretAccessKey: string;
  now: Date;
}

/** Signature Version 4: returns the headers to send, Authorization included. Query strings are not used here. */
export async function signV4(i: SignInput): Promise<Record<string, string>> {
  const url = new URL(i.url);
  const date = amzDate(i.now);
  const day = date.slice(0, 8);
  const headers: Record<string, string> = { ...i.headers, host: url.host, 'x-amz-date': date };
  const names = Object.keys(headers).sort();
  const canonical = [i.method, url.pathname, '', ...names.map((n) => `${n}:${headers[n]!.trim()}`), '', names.join(';'), await sha256Hex(i.body)].join('\n');
  const scope = `${day}/${i.region}/${i.service}/aws4_request`;
  const toSign = ['AWS4-HMAC-SHA256', date, scope, await sha256Hex(canonical)].join('\n');
  let key = await hmac(enc.encode(`AWS4${i.secretAccessKey}`), day);
  for (const part of [i.region, i.service, 'aws4_request']) key = await hmac(key, part);
  const signature = hex(await hmac(key, toSign));
  return { ...headers, authorization: `AWS4-HMAC-SHA256 Credential=${i.accessKeyId}/${scope}, SignedHeaders=${names.join(';')}, Signature=${signature}` };
}

// ---- MIME ---------------------------------------------------------------------------------------------------

function base64(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

/** Base64 in lines of 76, as MIME asks. */
const wrapped = (text: string) => base64(enc.encode(text)).replace(/.{76}/g, '$&\r\n');

/** RFC 2047 words of at most 42 bytes of UTF-8 each, so "Subject: " and one word fit in 78 characters. Never splits a character. */
export function encodedWords(text: string): string {
  const words: string[] = [];
  let part = '';
  for (const ch of text) {
    if (enc.encode(part + ch).length > 42) {
      words.push(part);
      part = '';
    }
    part += ch;
  }
  if (part) words.push(part);
  return words.map((w) => `=?UTF-8?B?${base64(enc.encode(w))}?=`).join('\r\n ');
}

const ADDRESS = /^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/;

/** "NaiView for Patang Labs <invites@invite.naiview.com>" with the name encoded, since a business name may hold any character. */
function fromHeader(from: string): string {
  if (ADDRESS.test(from)) return from;
  const m = /^(.*?)\s*<([^<>]+)>$/.exec(from);
  if (!m || !ADDRESS.test(m[2]!)) throw new Error('Bad sender');
  return m[1] ? `${encodedWords(m[1])}\r\n <${m[2]}>` : m[2]!;
}

/** RFC 5322 date: "Tue, 22 Dec 2026 06:00:00 +0000". */
const mailDate = (d: Date) => d.toUTCString().replace('GMT', '+0000');

/** The whole message as SES will send it. Throws on anything that could inject a header. */
export function buildMime(m: MailMessage, now: Date, boundary: string): string {
  if (!ADDRESS.test(m.to)) throw new Error('Bad recipient');
  if (/[\r\n]/.test(m.subject) || /[\r\n]/.test(m.from) || (m.unsubscribeUrl && !/^https:\/\/[^\s<>]+$/.test(m.unsubscribeUrl))) throw new Error('Bad header');
  const head = [
    `From: ${fromHeader(m.from)}`,
    `To: ${m.to}`,
    `Subject: ${encodedWords(m.subject)}`,
    `Date: ${mailDate(now)}`,
    'MIME-Version: 1.0',
    ...(m.unsubscribeUrl ? [`List-Unsubscribe: <${m.unsubscribeUrl}>`, 'List-Unsubscribe-Post: List-Unsubscribe=One-Click'] : []),
    `Content-Type: multipart/alternative; boundary="${boundary}"`,
  ];
  const part = (type: string, body: string) => [`--${boundary}`, `Content-Type: ${type}; charset=UTF-8`, 'Content-Transfer-Encoding: base64', '', wrapped(body)].join('\r\n');
  return [...head, '', part('text/plain', m.text), part('text/html', m.html), `--${boundary}--`, ''].join('\r\n');
}

// ---- Sending ------------------------------------------------------------------------------------------------

export class SesMailer implements Mailer {
  constructor(
    private readonly s: SesSettings,
    private readonly fetcher: typeof fetch = fetch,
    private readonly now: () => Date = () => new Date(),
  ) {}

  async send(m: MailMessage): Promise<void> {
    const now = this.now();
    const boundary = `nv-${hex(crypto.getRandomValues(new Uint8Array(12)).buffer)}`;
    const body = JSON.stringify({
      Destination: { ToAddresses: [m.to] },
      Content: { Raw: { Data: base64(enc.encode(buildMime(m, now, boundary))) } },
      ...(this.s.configurationSet ? { ConfigurationSetName: this.s.configurationSet } : {}),
    });
    const url = `https://email.${this.s.region}.amazonaws.com/v2/email/outbound-emails`;
    const headers = await signV4({ method: 'POST', url, headers: { 'content-type': 'application/json' }, body, region: this.s.region, service: 'ses', accessKeyId: this.s.accessKeyId, secretAccessKey: this.s.secretAccessKey, now });
    delete headers.host;
    const res = await this.fetcher(url, { method: 'POST', headers, body, signal: AbortSignal.timeout(10_000) }).catch((err: unknown) => {
      throw new MailUnsure(`No answer from SES for ${m.kind}: ${err instanceof Error ? err.name : 'unknown'}`);
    });
    if (res.ok) return;
    // Only the status and SES's error name: its message can quote the address. Thrown, the outbox tries again later.
    const type = res.headers.get('x-amzn-errortype')?.split(':')[0] ?? 'unknown';
    throw new Error(`SES refused ${m.kind}: ${res.status} ${type}`);
  }
}

/** SES when it is set up; otherwise a mailer that refuses, so a missing setup fails loudly instead of dropping mail. */
export function mailerFor(config: AppConfig, fetcher: typeof fetch = fetch): Mailer {
  return config.ses ? new SesMailer(config.ses, fetcher) : new UnconfiguredMailer();
}
