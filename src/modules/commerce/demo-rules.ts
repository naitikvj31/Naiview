/** Demos at a set time: the hours a business gives, the times they make, what counts as held, and the calendar file. Pure. */
import type { FieldError } from '../../platform/forms';
import { hostBelongsTo, isShortener } from '../../platform/text';
import { clockAt, isZone, localDay, shiftDay, weekdayOf } from '../../platform/zone';
import type { DemoOutcome, Week } from './tables';

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
export const QUARTER = 15 * MIN;

/** `requestsAnswerIn` is how long a rule's person has, in the business's hours, before a request passes on. */
export const DEMO = {
  aheadDays: 30, lengths: [15, 30, 45, 60], notices: [2, 4, 24, 48], daysOffMax: 60, demosADay: 4, demosADayMax: 20, requestsADayMax: 100,
  markHours: 24, askAfterHours: 2, answerDays: 7, noteMax: 500, linkMax: 500, changesPerDay: 20, requestsAnswerIn: 15,
} as const;

export const WEEKDAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'] as const;

// ---- Weekly hours ------------------------------------------------------------------------------------------------

export type WeekForm = { from: string; to: string }[];

/** "09:30" for 570; the end of the day is written 00:00. */
const clock = (minutes: number): string => `${String(Math.floor(minutes / 60) % 24).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
export const weekForm = (week: Week): WeekForm => WEEKDAYS.map((_, i) => ({ from: week[i] ? clock(week[i][0]) : '', to: week[i] ? clock(week[i][1]) : '' }));
export const NINE_TO_FIVE: Week = [[540, 1020], [540, 1020], [540, 1020], [540, 1020], [540, 1020], null, null];

function readClock(v: string): number | null {
  const m = /^([01]\d|2[0-3]):([0-5]\d)(?::00)?$/.exec(v.trim());
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
}

/** A day with both times empty is off. */
export function readWeek(f: WeekForm): { week: Week; errors: FieldError[] } {
  const errors: FieldError[] = [];
  const week = WEEKDAYS.map((name, i): Week[number] => {
    const { from, to } = f[i] ?? { from: '', to: '' };
    if (!from && !to) return null;
    const open = readClock(from);
    const end = readClock(to);
    const close = end === 0 ? 1440 : end;
    if (open === null || close === null) errors.push({ field: open === null ? `from-${i}` : `to-${i}`, message: `${name}: give both times, or leave both empty for a day off.` });
    else if (open % 15 || close % 15) errors.push({ field: open % 15 ? `from-${i}` : `to-${i}`, message: `${name}: use quarter hours, such as 9:15.` });
    else if (close <= open) errors.push({ field: `to-${i}`, message: `${name}: end after you start.` });
    else return [open, close];
    return null;
  });
  if (!errors.length && week.every((d) => !d)) errors.push({ field: 'from-0', message: 'Give hours for at least one day.' });
  return { week, errors };
}

/** When each open stretch begins and ends, from the day of `from` on. A start or end the clocks jump past moves an hour later. */
function* stretches(week: Week, zone: string, from: Date, days: number): Generator<[number, number]> {
  const first = localDay(from, zone);
  for (let i = 0; i <= days; i++) {
    const day = shiftDay(first, i);
    const hours = week[weekdayOf(day)];
    if (!hours) continue;
    const at = (m: number) => (clockAt(zone, day, m) ?? clockAt(zone, day, m + 60)!).getTime();
    yield [at(hours[0]), at(hours[1])];
  }
}

/** `minutes` of open time after `from`. The week has at least one open day. */
export function openMinutesAfter(week: Week, zone: string, from: Date, minutes: number): Date {
  let left = minutes * MIN;
  for (const [open, close] of stretches(week, zone, from, 14)) {
    const start = Math.max(open, from.getTime());
    if (close <= start) continue;
    if (close - start >= left) return new Date(start + left);
    left -= close - start;
  }
  return new Date(from.getTime() + minutes * MIN);
}

/** When it next opens, or null while it is open. */
export function opensAt(week: Week, zone: string, now: Date): Date | null {
  for (const [open, close] of stretches(week, zone, now, 14)) {
    if (close <= now.getTime()) continue;
    return open <= now.getTime() ? null : new Date(open);
  }
  return null;
}

// ---- Demo times --------------------------------------------------------------------------------------------------

export interface Hours {
  zone: string;
  week: Week;
  minutes: number;
  noticeHours: number;
  daysOff: string[];
}

/** Every time the hours allow from now on, in order, before anyone's bookings. */
export function slotTimes(h: Hours, now: Date): Date[] {
  const out: Date[] = [];
  const first = localDay(now, h.zone);
  const from = now.getTime() + h.noticeHours * HOUR;
  const until = now.getTime() + DEMO.aheadDays * DAY;
  for (let i = 0; i <= DEMO.aheadDays; i++) {
    const day = shiftDay(first, i);
    const hours = h.week[weekdayOf(day)];
    if (!hours || h.daysOff.includes(day)) continue;
    for (let m = hours[0]; m + h.minutes <= hours[1]; m += h.minutes) {
      const at = clockAt(h.zone, day, m);
      if (at && at.getTime() >= from && at.getTime() <= until) out.push(at);
    }
  }
  return out;
}

/** The quarter hours a demo takes. */
export const quartersOf = (start: number, minutes: number): number[] => Array.from({ length: minutes / 15 }, (_, i) => start + i * QUARTER);

/** A time as it goes in a link: "2026-12-23T09:30Z". */
export const slotKey = (d: Date): string => `${d.toISOString().slice(0, 16)}Z`;
export function readSlot(v: string | undefined): Date | null {
  if (!v || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}Z$/.test(v)) return null;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) || slotKey(d) !== v ? null : d;
}

export const isDay = (v: string): boolean => /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`)) && new Date(`${v}T00:00:00Z`).toISOString().startsWith(v);

export interface HoursForm {
  zone: string;
  week: WeekForm;
  minutes: string;
  notice: string;
  /** One day off to add, with a last day for a longer break. */
  offFrom: string;
  offTo: string;
  /** Days off to keep. */
  daysOff: string[];
}

export function readHours(f: HoursForm, now: Date): { ok: true; hours: Hours } | { ok: false; errors: FieldError[] } {
  const { week, errors } = readWeek(f.week);
  if (!isZone(f.zone)) errors.push({ field: 'zone', message: 'Choose a time zone from the list.' });
  const minutes = DEMO.lengths.find((x) => String(x) === f.minutes);
  if (!minutes) errors.push({ field: 'minutes', message: 'Choose a length from the list.' });
  const noticeHours = DEMO.notices.find((x) => String(x) === f.notice);
  if (!noticeHours) errors.push({ field: 'notice', message: 'Choose a notice from the list.' });
  const today = localDay(now, isZone(f.zone) ? f.zone : 'UTC');
  const daysOff = new Set(f.daysOff.filter((d) => isDay(d) && d >= today));
  if (f.offFrom || f.offTo) {
    const to = f.offTo || f.offFrom;
    if (!isDay(f.offFrom) || f.offFrom < today) errors.push({ field: 'offFrom', message: 'Choose a day from today on.' });
    else if (!isDay(to) || to < f.offFrom) errors.push({ field: 'offTo', message: 'Choose the same day or a later one.' });
    else for (let d = f.offFrom; d <= to && daysOff.size <= DEMO.daysOffMax; d = shiftDay(d, 1)) daysOff.add(d);
    if (daysOff.size > DEMO.daysOffMax) errors.push({ field: 'offTo', message: `Keep up to ${DEMO.daysOffMax} days off. For a longer break, stop demo times instead.` });
  }
  if (errors.length) return { ok: false, errors };
  return { ok: true, hours: { zone: f.zone, week, minutes: minutes!, noticeHours: noticeHours!, daysOff: [...daysOff].sort() } };
}

// ---- The host's meeting link -------------------------------------------------------------------------------------

const MEETING_HOSTS = ['meet.google.com', 'zoom.us', 'teams.microsoft.com', 'teams.live.com', 'webex.com', 'whereby.com', 'meet.jit.si'];

/** A link buyers will be sent to: only the usual meeting services, or the business's own proved website. */
export function checkMeetingLink(raw: string, proved: string | null): { ok: true; url: string } | { ok: false; message: string } {
  const no = (message: string) => ({ ok: false as const, message });
  const text = raw.trim();
  if (!text) return no('Paste your meeting link.');
  if (text.length > DEMO.linkMax) return no(`Keep the link under ${DEMO.linkMax} characters.`);
  if (!text.toLowerCase().startsWith('https://')) return no('Use a secure link that starts with https://');
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return no('That doesn’t look like a link. Copy it again from your meeting tool.');
  }
  if (url.username || url.password || (url.port && url.port !== '443')) return no('Use a plain link, without a user name, password or port.');
  if (isShortener(url.hostname)) return no('Short links hide where people end up. Paste the full meeting link.');
  if (![...MEETING_HOSTS, ...(proved ? [proved] : [])].some((d) => hostBelongsTo(url.hostname, d))) {
    return no(`Use a Google Meet, Zoom, Microsoft Teams, Webex, Whereby or Jitsi link${proved ? `, or one on ${proved}` : ''}.`);
  }
  if (url.pathname === '/' && !url.search) return no('That is the service’s home page. Paste the link to your own room.');
  return { ok: true, url: url.toString() };
}

// ---- What happened (V04) -----------------------------------------------------------------------------------------

export const OUTCOME_LABEL: Record<DemoOutcome, string> = {
  held: 'It happened',
  no_show: 'The buyer didn’t join',
  moved: 'We agreed on another time',
  cancelled: 'We cancelled it',
};

/** `open`: either side can still say. `unknown`: the week passed and neither did. */
export type DemoResult = 'held' | 'not_held' | 'open' | 'unknown';
export const RESULT_LABEL: Record<DemoResult, string> = { held: 'Held', not_held: 'Not held', open: 'Waiting for answers', unknown: 'Nobody said' };

export const answersEnd = (endsAt: Date): Date => new Date(endsAt.getTime() + DEMO.answerDays * DAY);

/**
 * Held when one side says so and the other doesn't disagree within 7 days, so a buyer who doesn't answer agrees with the
 * host. Two sides that disagree, or a host who says it didn't happen, make it not held.
 */
export function demoResult(d: { endsAt: Date; outcome: DemoOutcome | null; buyerSays: 'yes' | 'no' | null }, now: Date): DemoResult {
  if (d.buyerSays === 'no' || (d.outcome && d.outcome !== 'held')) return 'not_held';
  if (d.outcome === 'held' && d.buyerSays === 'yes') return 'held';
  if (now < answersEnd(d.endsAt)) return 'open';
  return d.outcome || d.buyerSays ? 'held' : 'unknown';
}

// ---- The calendar file -------------------------------------------------------------------------------------------

export interface CalendarEvent {
  uid: string;
  version: number;
  startsAt: Date;
  endsAt: Date;
  updatedAt: Date;
  cancelled: boolean;
  title: string;
  text: string;
  /** The page with the Join button, never the meeting link: calendars are shared more freely than this page. */
  url: string;
}

const stamp = (d: Date): string => d.toISOString().replace(/[-:]|\.\d{3}/g, '');
const escaped = (s: string): string => s.replace(/[\\;,]/g, (c) => `\\${c}`).replace(/\r\n|\r|\n/g, '\\n');

/** Lines longer than 75 bytes continue on the next one, never inside a character (RFC 5545). */
function fold(line: string): string {
  const size = (s: string) => new TextEncoder().encode(s).length;
  let out = '';
  let row = '';
  for (const ch of line) {
    if (size(row) + size(ch) > 74) {
      out += `${row}\r\n `;
      row = '';
    }
    row += ch;
  }
  return out + row;
}

/** Times are written in UTC, so every calendar shows them right in its own zone, on either side of a clock change. */
export function calendarFile(e: CalendarEvent): string {
  return [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//NaiView//Demos//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'BEGIN:VEVENT',
    `UID:${e.uid}@naiview.com`,
    `SEQUENCE:${e.version}`,
    `DTSTAMP:${stamp(e.updatedAt)}`,
    `DTSTART:${stamp(e.startsAt)}`,
    `DTEND:${stamp(e.endsAt)}`,
    `STATUS:${e.cancelled ? 'CANCELLED' : 'CONFIRMED'}`,
    `SUMMARY:${escaped(e.title)}`,
    `DESCRIPTION:${escaped(e.text)}`,
    `LOCATION:${escaped(e.url)}`,
    `URL:${e.url}`,
    'END:VEVENT',
    'END:VCALENDAR',
    '',
  ]
    .map(fold)
    .join('\r\n');
}
