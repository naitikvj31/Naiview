import type { AppConfig } from './config';
import type { Keyring } from './crypto';
import type { Db } from './db/client';

export interface MailMessage {
  to: string;
  subject: string;
  text: string;
  /** Tag for logs and tests, never the content. */
  kind: string;
}

/** Port for email (section 12: every outside vendor sits behind a port). */
export interface Mailer {
  send(message: MailMessage): Promise<void>;
}

export type LogLevel = 'debug' | 'info' | 'warn' | 'error';
export type Logger = (level: LogLevel, msg: string, fields?: Record<string, unknown>) => void;

export interface Deps {
  db: Db;
  config: AppConfig;
  keys: Keyring;
  mailer: Mailer;
  now: () => Date;
  log: Logger;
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

/** Development mailer: prints the message so you can copy the code. Never used in production. */
export class ConsoleMailer implements Mailer {
  async send(m: MailMessage): Promise<void> {
    console.log(`\n──── email (${m.kind}) to ${m.to} ────\nSubject: ${m.subject}\n\n${m.text}\n────────────────────────────\n`);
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
}

/** Fails closed until a real provider (Amazon SES, section 12) is configured. */
export class UnconfiguredMailer implements Mailer {
  async send(): Promise<void> {
    throw new Error('No email provider is configured');
  }
}
