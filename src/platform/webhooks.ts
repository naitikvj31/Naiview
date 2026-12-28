/**
 * Calls to an address a business typed in, so everything here assumes the address is hostile (SSRF). Only https on
 * port 443 to a public host name goes out; redirects are never followed and the answer's body is never read. The rules
 * run when the address is saved and again before every call.
 */
import type { AppConfig } from './config';
import { doh } from './dns';

export type HookResult =
  | { kind: 'answered'; status: number }
  | { kind: 'failed'; why: 'no_host' | 'not_public' | 'timeout' | 'connection' };

/** Port for calling a business's webhook. Absent from Deps: webhooks wait. */
export interface HookSender {
  post(url: string, headers: Record<string, string>, body: string): Promise<HookResult>;
}

export const HOOK_TIMEOUT_MS = 5000;
const URL_MAX = 500;

/** Names that only mean something inside a network, and names no public site can have. */
const PRIVATE_NAMES = /(^|\.)(localhost|localdomain|local|internal|intranet|private|corp|home|lan|arpa|onion|invalid)$/;

export type HookUrl = { ok: true; url: string; host: string } | { ok: false; message: string };

/** `own` are NaiView's own hosts: a call back to us could pass the checks in front of the site. */
export function checkHookUrl(raw: string, own: string[] = []): HookUrl {
  const text = raw.trim();
  const no = (message: string): HookUrl => ({ ok: false, message });
  if (!text) return no('Enter the address of your webhook.');
  if (text.length > URL_MAX) return no(`Use an address of ${URL_MAX} characters or fewer.`);
  let u: URL;
  try {
    u = new URL(text);
  } catch {
    return no('Enter a full address, like https://hooks.yourcompany.com/naiview.');
  }
  if (u.protocol !== 'https:') return no('Use an address that starts with https://.');
  if (u.username || u.password) return no('Take the user name and password out of the address.');
  if (u.port) return no('Use the standard https port, 443.');
  const host = u.hostname;
  // The URL parser has already turned 2130706433, 0x7f.1 and 127.1 into 127.0.0.1.
  if (host.startsWith('[') || /^[\d.]+$/.test(host)) return no('Use a host name, not an IP address.');
  const labels = host.split('.');
  if (labels.length < 2 || PRIVATE_NAMES.test(host) || !/^([a-z]{2,63}|xn--[a-z0-9-]{1,59})$/.test(labels.at(-1)!) || !labels.every((l) => /^[a-z0-9_]([a-z0-9_-]{0,61}[a-z0-9_])?$/.test(l))) {
    return no('Use a public host name that anyone on the internet can reach.');
  }
  if (own.some((o) => host === o || host.endsWith(`.${o}`))) return no('This is NaiView’s own address. Use one of yours.');
  u.hash = '';
  return { ok: true, url: u.toString(), host };
}

/** The hosts a webhook may never call: ours, and everything under them. */
export function ownHosts(config: Pick<AppConfig, 'siteUrl' | 'adminUrl' | 'staffDomain'>): string[] {
  return [...new Set([new URL(config.siteUrl).hostname, new URL(config.adminUrl).hostname, config.staffDomain])];
}

function v4Public(ip: string): boolean {
  const p = ip.split('.').map(Number);
  if (p.length !== 4 || p.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return false;
  const [a, b, c] = p as [number, number, number, number];
  if (a === 0 || a === 10 || a === 127 || a >= 224) return false;
  if (a === 100 && b >= 64 && b <= 127) return false;
  if (a === 169 && b === 254) return false;
  if (a === 172 && b >= 16 && b <= 31) return false;
  if (a === 192 && ((b === 0 && (c === 0 || c === 2)) || (b === 88 && c === 99) || b === 168)) return false;
  if (a === 198 && (b === 18 || b === 19 || (b === 51 && c === 100))) return false;
  return !(a === 203 && b === 0 && c === 113);
}

/** Whether an address is on the public internet: not private, loopback, link-local (cloud metadata), shared or reserved. */
export function isPublicAddress(ip: string): boolean {
  if (!ip.includes(':')) return v4Public(ip);
  if (!/^[0-9a-f:]+$/i.test(ip)) return false;
  const [head = '', tail] = ip.toLowerCase().split('::');
  const left = head ? head.split(':') : [];
  const right = tail ? tail.split(':') : [];
  const words = tail === undefined ? left : [...left, ...Array.from({ length: Math.max(0, 8 - left.length - right.length) }, () => '0'), ...right];
  if (words.length !== 8) return false;
  const [x, y] = words.map((w) => Number.parseInt(w, 16)) as [number, number];
  // Only 2000::/3 is handed out for the public internet. Inside it: 2001::/23 is for protocols, 2001:db8 and 3fff for
  // examples, and 2002::/16 wraps an IPv4 address that may be private.
  if ((x & 0xe000) !== 0x2000 || x === 0x2002 || (x === 0x3fff && y < 0x1000)) return false;
  return !(x === 0x2001 && (y < 0x0200 || y === 0x0db8));
}

const te = new TextEncoder();

/** `t=…,v1=…`: HMAC-SHA-256 over the time, a dot and the exact body. Two v1 values while a secret is being replaced. */
export async function signHook(secrets: string[], at: Date, body: string): Promise<string> {
  const t = Math.floor(at.getTime() / 1000);
  const parts = [`t=${t}`];
  for (const secret of secrets) {
    const key = await crypto.subtle.importKey('raw', te.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    const mac = new Uint8Array(await crypto.subtle.sign('HMAC', key, te.encode(`${t}.${body}`)));
    parts.push(`v1=${[...mac].map((x) => x.toString(16).padStart(2, '0')).join('')}`);
  }
  return parts.join(',');
}

/**
 * The Worker's sender. A Worker's requests leave from Cloudflare's network, which has no way into a private one; the
 * lookup before the call refuses a name that points at a private address anyway.
 */
export function fetchHooks(own: string[], fetcher: typeof fetch = fetch): HookSender {
  return {
    async post(url, headers, body) {
      const checked = checkHookUrl(url, own);
      if (!checked.ok) return { kind: 'failed', why: 'not_public' };
      const found = await Promise.all((['A', 'AAAA'] as const).map((type) => doh(fetcher, checked.host, type)));
      if (found.every((f) => f === null)) return { kind: 'failed', why: 'connection' };
      const addresses = found.flatMap((f) => f ?? []);
      if (!addresses.length) return { kind: 'failed', why: 'no_host' };
      if (!addresses.every(isPublicAddress)) return { kind: 'failed', why: 'not_public' };
      try {
        const res = await fetcher(checked.url, { method: 'POST', headers, body, redirect: 'manual', signal: AbortSignal.timeout(HOOK_TIMEOUT_MS) });
        await res.body?.cancel().catch(() => undefined);
        return { kind: 'answered', status: res.status };
      } catch (err) {
        return { kind: 'failed', why: err instanceof Error && err.name === 'TimeoutError' ? 'timeout' : 'connection' };
      }
    },
  };
}

/** Development and tests: nothing goes out. Keeps what would have been sent, and answers 200 or what a test set. */
export class MemoryHooks implements HookSender {
  readonly sent: { url: string; headers: Record<string, string>; body: string }[] = [];
  answer: HookResult = { kind: 'answered', status: 200 };
  async post(url: string, headers: Record<string, string>, body: string): Promise<HookResult> {
    this.sent.push({ url, headers, body });
    return this.answer;
  }
}
