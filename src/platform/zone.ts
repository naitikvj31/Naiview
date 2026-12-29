import { AsyncLocalStorage } from 'node:async_hooks';

/**
 * Time zones. NaiView is used worldwide, so nothing here assumes one country. A signed-in page shows times in the
 * reader's zone: the browser's (the nv_tz cookie), else their country's, else UTC. Pages that everyone shares, and
 * that the edge caches, use UTC.
 */

const DAY_MS = 86_400_000;

/** Zones offered in pickers. Offsets are all whole quarter hours, which the visits report relies on. */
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

/** Where NaiView's team works. Desk deadlines count its working days, and staff emails use it until we know the person's own zone; nothing a user sees depends on it. */
export const TEAM_ZONE = 'Asia/Kolkata';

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
/** Browsers still report the older names of these zones. */
const RENAMED: Record<string, string> = { 'Asia/Calcutta': 'Asia/Kolkata', 'Asia/Katmandu': 'Asia/Kathmandu' };
export const zoneLabel = (z: string): string => ZONES.find(([k]) => k === (RENAMED[z] ?? z))?.[1] ?? z.replace(/_/g, ' ');

/** A time zone picker's choice and list: an older name such as Asia/Calcutta picks the entry already listed, not a second India; a zone not listed goes first. */
export function zoneChoices(zone: string): { value: string; options: [string, string][] } {
  const listed = RENAMED[zone] ?? zone;
  return ZONES.some(([z]) => z === listed) ? { value: listed, options: ZONES } : { value: zone, options: [[zone, zoneLabel(zone)], ...ZONES] };
}

// Building a formatter costs far more than using one, so each zone's is built once.
const PARTS = new Map<string, Intl.DateTimeFormat>();
function partsOf(zone: string, at: number): Record<string, string> {
  let f = PARTS.get(zone);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', { timeZone: zone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' });
    PARTS.set(zone, f);
  }
  return Object.fromEntries(f.formatToParts(new Date(at)).map((x) => [x.type, x.value]));
}

/** Minutes the zone is ahead of UTC at that moment. */
function offsetMinutes(zone: string, at: number): number {
  const p = partsOf(zone, at);
  const asUtc = Date.UTC(Number(p.year), Number(p.month) - 1, Number(p.day), Number(p.hour), Number(p.minute), Number(p.second));
  return Math.round((asUtc - Math.floor(at / 1000) * 1000) / 60_000);
}

/** The hour of the day (0 to 23) in the zone. */
export const localHour = (at: Date, zone: string): number => Number(partsOf(zone, at.getTime()).hour);

/** The calendar day in the zone, as YYYY-MM-DD. */
export function localDay(at: Date, zone: string): string {
  const p = partsOf(zone, at.getTime());
  return `${p.year}-${p.month}-${p.day}`;
}

/** `days` working days after `from`: Monday to Friday where the team works. */
export function addWorkingDays(from: Date, days: number): Date {
  const day = DAY_MS;
  let t = from.getTime();
  let left = days;
  while (left > 0) {
    t += day;
    const weekday = new Date(Date.parse(`${localDay(new Date(t), TEAM_ZONE)}T00:00:00Z`)).getUTCDay();
    if (weekday !== 0 && weekday !== 6) left--;
  }
  return new Date(t);
}

/** When a calendar day (YYYY-MM-DD) begins in the zone. */
export function dayStart(zone: string, ymd: string): number {
  const guess = Date.parse(`${ymd}T00:00:00Z`);
  const first = guess - offsetMinutes(zone, guess) * 60_000;
  return guess - offsetMinutes(zone, first) * 60_000;
}

export const shiftDay = (ymd: string, days: number): string => new Date(Date.parse(`${ymd}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);

/** The last n days in the zone, oldest first, as YYYY-MM-DD, and when each begins, plus when the next day begins. */
export function lastDays(now: Date, n: number, zone = 'UTC'): { days: string[]; starts: number[] } {
  const today = localDay(now, zone);
  const days = Array.from({ length: n }, (_, i) => shiftDay(today, i - n + 1));
  return { days, starts: [...days, shiftDay(today, 1)].map((d) => dayStart(zone, d)) };
}

/** 0 for Monday to 6 for Sunday. */
export const weekdayOf = (ymd: string): number => (new Date(`${ymd}T00:00:00Z`).getUTCDay() + 6) % 7;

/**
 * The moment a clock in the zone shows this time on this day, or null when the clocks jump past it that day. A time the
 * clocks show twice is the first of the two.
 */
export function clockAt(zone: string, ymd: string, minutes: number): Date | null {
  const wall = Date.parse(`${ymd}T00:00:00Z`) + minutes * 60_000;
  const real = [wall - DAY_MS, wall + DAY_MS]
    .map((near) => wall - offsetMinutes(zone, near) * 60_000)
    .filter((t) => t + offsetMinutes(zone, t) * 60_000 === wall);
  return real.length ? new Date(Math.min(...real)) : null;
}

const LOCAL = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/;

/** A datetime-local value read in `zone`, or null. */
export function readLocal(v: string, zone: string): Date | null {
  const m = LOCAL.exec(v.trim());
  if (!m) return null;
  const [, , mo, d, h, mi] = m.map(Number) as number[];
  if (mo! < 1 || mo! > 12 || d! < 1 || d! > 31 || h! > 23 || mi! > 59) return null;
  const ymd = `${m[1]}-${m[2]}-${m[3]}`;
  if (new Date(`${ymd}T00:00:00Z`).toISOString().slice(0, 10) !== ymd) return null;
  return new Date(dayStart(zone, ymd) + h! * 3_600_000 + mi! * 60_000);
}

const reading = new AsyncLocalStorage<string>();

/** Runs `fn` with times shown in `zone`. */
export const inZone = <T>(zone: string, fn: () => T): T => reading.run(zone, fn);

/** The zone this request shows times in; UTC outside a signed-in page. */
export const currentZone = (): string => reading.getStore() ?? 'UTC';
