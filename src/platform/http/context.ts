import type { Context } from 'hono';
import { getCookie, setCookie, deleteCookie } from 'hono/cookie';
import type { Deps } from '../deps';
import type { StaffRole } from '../roles';
import { inZone, isZone, zoneFor } from '../zone';

/** The signed-in person, as every module sees them. Filled by the identity module. */
export interface Viewer {
  id: string;
  sessionId: string;
  displayName: string | null;
  displayStyle: string;
  emailDomain: string;
  emailMasked: string;
  state: 'pending_details' | 'active' | 'suspended' | 'banned';
  kind: 'member' | 'staff';
  verificationLevel: number;
  createdAt: Date;
  companyName: string | null;
  /** Set while the person's request to delete the account waits: the day we erase it. */
  deleteAt: Date | null;
  /** The public profile's address, when the person turned it on (B07). */
  profileHandle: string | null;
  /** When this session last gave a second step: a passkey, an app code or a backup code (J08). */
  secondStepAt: Date | null;
  /** The time zone kept for this person's emails; null until we learn one. */
  timeZone: string | null;
}

/** A NaiView team member signed in to the staff desk. Filled by the staff module. */
export interface StaffViewer {
  sessionId: string;
  memberId: string;
  name: string;
  roles: StaffRole[];
  /** The role picked for this session; null until picked. */
  role: StaffRole | null;
  /** The time zone kept for this person's emails; null until we learn one. */
  timeZone: string | null;
}

/** How to run work after the response: waitUntil on Workers; 'inline' waits for it, for tests. */
export type Defer = ((work: Promise<unknown>) => void) | 'inline';

export type AppEnv = {
  Variables: {
    deps: Deps;
    requestId: string;
    viewer: Viewer | null;
    staff: StaffViewer | null;
    csrf: string;
    /** The page shows the "are you a person" check, so its CSP lets Cloudflare's script and frame in. */
    humanCheck: boolean;
    /** Runs work after the response is sent, so the page isn't slower. Await it: tests wait for the work there. */
    later: (work: Promise<unknown>) => Promise<void>;
  };
};

export type Ctx = Context<AppEnv>;

/** `__Host-` cookies in production (Secure, Path=/, no Domain); plain names on http://localhost. */
function cookieName(c: Ctx, base: string): string {
  return c.var.deps.config.secureCookies ? `__Host-${base}` : base;
}

const MAX_COOKIE_AGE_SEC = 400 * 86_400;

export interface CookieOpts {
  maxAgeSec?: number;
  httpOnly?: boolean;
  sameSite?: 'Strict' | 'Lax';
}

export function putCookie(c: Ctx, base: string, value: string, o: CookieOpts = {}): void {
  setCookie(c, cookieName(c, base), value, {
    path: '/',
    secure: c.var.deps.config.secureCookies,
    httpOnly: o.httpOnly ?? true,
    sameSite: o.sameSite ?? 'Lax',
    // Browsers cap cookies at 400 days; asking for more is an error.
    ...(o.maxAgeSec !== undefined ? { maxAge: Math.min(o.maxAgeSec, MAX_COOKIE_AGE_SEC) } : {}),
  });
}

export function readCookie(c: Ctx, base: string): string | undefined {
  return getCookie(c, cookieName(c, base));
}

/**
 * The zone a signed-in reader sees times in: their browser's, which zone.js keeps in nv_tz, else their country's,
 * else UTC. nv_tz is set by a script, so it has no __Host- prefix; it holds only a zone name, checked here.
 */
export function readerZone(c: Ctx): { zone: string; guessed: boolean } {
  const browser = getCookie(c, 'nv_tz');
  if (isZone(browser)) return { zone: browser, guessed: false };
  return { zone: zoneFor(c.req.header('cf-ipcountry')?.toUpperCase()), guessed: true };
}

/**
 * The zone to keep for this person's emails, or null when what we have still stands. The browser's zone replaces an
 * older one. A guess from the country only fills a gap, and "UTC" as a guess means we don't know.
 */
export function zoneToKeep(c: Ctx, kept: string | null): string | null {
  const { zone, guessed } = readerZone(c);
  if (guessed && (kept || zone === 'UTC')) return null;
  return zone === kept ? null : zone;
}

/** For signed-in pages and the desk: dates and times on the page follow the reader's zone. */
export const withReaderZone = (c: Ctx, next: () => Promise<void>): Promise<void> => inZone(readerZone(c).zone, next);

export function dropCookie(c: Ctx, base: string): void {
  deleteCookie(c, cookieName(c, base), { path: '/', secure: c.var.deps.config.secureCookies, httpOnly: true, sameSite: 'Lax' });
}

/** Client IP as Cloudflare reports it; falls back to a fixed value in local development. */
const IP_SHAPE = /^[0-9a-f:.]{2,45}$/i;

/**
 * The visitor's address, for rate limits and abuse signals. Cloudflare sets cf-connecting-ip and
 * overwrites any value a visitor sends. Other headers can be forged, so production ignores them.
 */
export function clientIp(c: Ctx): string {
  const cf = c.req.header('cf-connecting-ip');
  if (cf && IP_SHAPE.test(cf)) return cf;
  if (c.var.deps.config.env !== 'production') {
    const local = c.req.header('x-real-ip');
    if (local && IP_SHAPE.test(local)) return local;
    return '127.0.0.1';
  }
  return '0.0.0.0';
}

/**
 * Cloudflare's view of the visitor's network: its AS number, and the country ("T1" is Tor). Nothing is stored; the
 * review checks only read the kind. Outside production, x-test-asn and x-test-country stand in for tests.
 */
export function clientNetwork(c: Ctx): { asn: number | null; country: string | null } {
  const cf = (c.req.raw as Request & { cf?: { asn?: unknown; country?: unknown } }).cf;
  if (cf) return { asn: typeof cf.asn === 'number' ? cf.asn : null, country: typeof cf.country === 'string' ? cf.country : null };
  if (c.var.deps.config.env === 'production') return { asn: null, country: null };
  const asn = Number(c.req.header('x-test-asn'));
  const country = c.req.header('x-test-country');
  return { asn: Number.isInteger(asn) && asn > 0 ? asn : null, country: country && /^[A-Z][A-Z0-9]$/.test(country) ? country : null };
}

/** The /24 (IPv4) or /48 (IPv6) network, so shared networks are grouped, not individuals. */
export function ipPrefix(ip: string): string {
  if (ip.includes(':')) return ip.split(':').slice(0, 3).join(':') + '::/48';
  const p = ip.split('.');
  return p.length === 4 ? `${p[0]}.${p[1]}.${p[2]}.0/24` : ip;
}

/**
 * For pages that read no cookies and show the same thing to everyone. A visitor's browser keeps one for a minute;
 * Cloudflare keeps it for `edgeSeconds`, then for 10 more minutes may show the old copy once while it fetches a new one.
 * A change to a review is therefore seen everywhere within 15 minutes. No s-maxage: it turns that second part off.
 */
export function cachePublic(c: Ctx, edgeSeconds = 300, tags: string[] = []): void {
  c.header('Cache-Control', 'public, max-age=60');
  c.header('Cloudflare-CDN-Cache-Control', `public, max-age=${edgeSeconds}, stale-while-revalidate=600`);
  tagEdge(c, tags);
}

/** What a cached page shows, so it can be purged when that changes. Cloudflare strips the header before visitors see it. */
export const EDGE_TAG = {
  listing: (id: string) => `l-${id}`,
  category: (id: string) => `c-${id}`,
  /** Pages that list products from many categories: home, search, compare, sitemaps. */
  lists: 'lists',
  /** The community hub and its category pages: they change with every question and answer. */
  community: 'community',
  question: (id: string) => `q-${id}`,
  /** The status feed. */
  status: 'status',
  /** The awards page, and every award badge picture: they change when a list is approved or an award is taken away. */
  awards: 'awards',
  /** The terms and privacy pages: they change when a coming change is approved. */
  policies: 'policies',
  /** The transparency reports: they change when a report is approved. */
  transparency: 'transparency',
} as const;

export function tagEdge(c: Ctx, tags: string[]): void {
  c.header('Cache-Tag', ['site', ...tags].join(','));
}
