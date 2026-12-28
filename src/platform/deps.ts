import type { JWTVerifyGetKey } from 'jose';
import type { AppConfig } from './config';
import type { Keyring } from './crypto';
import type { Db } from './db/client';
import type { TxtLookup } from './dns';
import type { HumanCheck } from './human';
import type { LeakCheck } from './password';
import type { HookSender } from './webhooks';

export interface MailMessage {
  to: string;
  /** The NaiView sender, "Name <address>". */
  from: string;
  subject: string;
  /** Plain-text twin of the HTML, with the same words and links. */
  text: string;
  html: string;
  /** One-click unsubscribe link (RFC 8058), for optional emails only. The provider adapter sets List-Unsubscribe from it. */
  unsubscribeUrl?: string;
  /** The template id, such as A01: for logs and tests, never the content. */
  kind: string;
}

/** Port for email (section 12: every outside vendor sits behind a port). */
export interface Mailer {
  send(message: MailMessage): Promise<void>;
}

/** Port for private files. Whatever is stored here is already encrypted. */
export interface FileStore {
  put(key: string, bytes: Uint8Array<ArrayBuffer>): Promise<void>;
  /** Null when there is no such file. */
  get(key: string): Promise<Uint8Array<ArrayBuffer> | null>;
  /** Deleting a file that is already gone is fine. */
  delete(key: string): Promise<void>;
}

/**
 * Port for the copies Cloudflare keeps of public pages. Pages are tagged when they are served (`tagEdge`); purging a
 * tag drops every copy that carries it, everywhere, so a review taken down is gone from the site within seconds.
 */
export interface EdgeCache {
  purge(tags: string[]): Promise<void>;
}

/** Locally nothing keeps copies, so there is nothing to purge. */
export const noEdgeCache: EdgeCache = { purge: async () => {} };

/** Test edge: remembers what was purged. */
export class MemoryEdge implements EdgeCache {
  readonly purged: string[][] = [];
  async purge(tags: string[]): Promise<void> {
    this.purged.push(tags);
  }
}

export type LogLevel = 'debug' | 'info' | 'warn' | 'error';
export type Logger = (level: LogLevel, msg: string, fields?: Record<string, unknown>) => void;

/** The languages an email can be written in. */
export type Lang = 'en' | 'hi';

/** What an email needs to know about its reader: the time zone for its dates (null when we don't know one) and the language they chose. */
export interface Reader {
  zone: string | null;
  lang: Lang;
}

/** The reader at this address, or null when nobody here has it. One lookup serves both the zone and the language. */
export type ZoneOf = (deps: Pick<Deps, 'db' | 'keys'>, email: string) => Promise<Reader | null>;

export interface Deps {
  db: Db;
  config: AppConfig;
  keys: Keyring;
  mailer: Mailer;
  zoneOf: ZoneOf;
  files: FileStore;
  edge: EdgeCache;
  now: () => Date;
  log: Logger;
  /** Cloudflare Access signing keys. Tests pass their own; production fetches Access's published keys. */
  accessKeys?: JWTVerifyGetKey;
  /** The "are you a person" check for sign-in under attack. Absent: never asked. */
  human?: HumanCheck;
  /** Known-leak check for new passwords: the real list in production, a stand-in elsewhere (src/platform/password.ts). */
  leaks: LeakCheck;
  /** TXT lookups for businesses proving a domain (src/platform/dns.ts). Absent: domains wait. */
  dns?: TxtLookup;
  /** Calls to the webhook addresses businesses set (src/platform/webhooks.ts). Absent: webhooks wait. */
  hooks?: HookSender;
}

const EMAIL_RE = /[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/gi;

/** JSON-lines logger that scrubs email addresses (section 15: logs scrub personal data). */
export function jsonLogger(minLevel: LogLevel = 'info'): Logger {
  const order: LogLevel[] = ['debug', 'info', 'warn', 'error'];
  return (level, msg, fields) => {
    if (order.indexOf(level) < order.indexOf(minLevel)) return;
    const line = JSON.stringify({ t: new Date().toISOString(), level, msg, ...fields }).replace(EMAIL_RE, '[email]');
    (level === 'error' ? console.error : console.log)(line);
  };
}

/** The connection failed or timed out, so the email may have gone. Any other error means it didn't. */
export class MailUnsure extends Error {}

/** Development mailer: prints the message so you can copy the code. Never used in production. */
export class ConsoleMailer implements Mailer {
  async send(m: MailMessage): Promise<void> {
    console.log(`\n──── email ${m.kind} to ${m.to} ────\nFrom: ${m.from}\nSubject: ${m.subject}\n\n${m.text}\n────────────────────────────\n`);
  }
}

/** Test mailer: keeps messages in memory. */
export class MemoryMailer implements Mailer {
  readonly sent: MailMessage[] = [];
  async send(m: MailMessage): Promise<void> {
    this.sent.push(m);
  }
  last(): MailMessage | undefined {
    return this.sent[this.sent.length - 1];
  }
  /** The newest message to this address, of one of these kinds (template ids such as A01). */
  lastTo(to: string, ...kinds: string[]): MailMessage | undefined {
    return this.sent.findLast((m) => m.to === to && (!kinds.length || kinds.includes(m.kind)));
  }
}

/** Keeps files in memory: tests, and scripts that store none. */
export class MemoryFiles implements FileStore {
  readonly kept = new Map<string, Uint8Array<ArrayBuffer>>();
  async put(key: string, bytes: Uint8Array<ArrayBuffer>): Promise<void> {
    this.kept.set(key, bytes);
  }
  async get(key: string): Promise<Uint8Array<ArrayBuffer> | null> {
    return this.kept.get(key) ?? null;
  }
  async delete(key: string): Promise<void> {
    this.kept.delete(key);
  }
}

/** Fails closed until a real provider (Amazon SES, section 12) is configured. */
export class UnconfiguredMailer implements Mailer {
  async send(): Promise<void> {
    throw new Error('No email provider is configured');
  }
}
