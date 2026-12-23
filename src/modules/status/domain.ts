/** NaiView status (screen Q03): the parts of NaiView, what each state means, form checks and how uptime adds up. */
import type { FieldError } from '../../platform/forms';
import { charCount, plural, tidyText } from '../../platform/text';
import { dayStart, lastDays, localDay } from '../../platform/zone';

/** Only parts that exist. Payments and the API join when they are built. */
export const PARTS = [
  ['site', 'Website and search'],
  ['reviews', 'Writing and checking reviews'],
  ['signin', 'Sign-in and accounts'],
  ['business', 'Business dashboard'],
  ['widgets', 'Widgets'],
  ['emails', 'Emails'],
] as const;
export type Part = (typeof PARTS)[number][0];
export const partName = (p: Part): string => PARTS.find(([k]) => k === p)![1];

export type Impact = 'slow' | 'partial' | 'down';
export const IMPACTS: [Impact, string][] = [
  ['slow', 'Slower than usual'],
  ['partial', 'Partly down'],
  ['down', 'Down'],
];
const isImpact = (v: string): v is Impact => IMPACTS.some(([k]) => k === v);

export type IncidentState = 'investigating' | 'identified' | 'monitoring' | 'resolved';
export const STATES: [IncidentState, string][] = [
  ['investigating', 'Looking into it'],
  ['identified', 'Found the cause'],
  ['monitoring', 'Watching'],
  ['resolved', 'Fixed'],
];
export const isState = (v: string): v is IncidentState => STATES.some(([k]) => k === v);
export const stateName = (s: IncidentState): string => STATES.find(([k]) => k === s)![1];

export const STATUS = {
  titleMin: 10,
  titleMax: 80,
  bodyMin: 20,
  bodyMax: 600,
  reviewMin: 40,
  reviewMax: 600,
  /** Days shown for each part. */
  days: 90,
  /** Maintenance posted later than this counts as downtime, so it can't hide an outage. */
  noticeHours: 24,
  maxMaintenanceHours: 12,
  maxAheadDays: 60,
  /** How far back a start time may go, for a problem found late. */
  backdateDays: 7,
  /** Each incident gets a written review within this many working days of the fix. */
  reviewWorkingDays: 5,
  /** Incidents are deleted this long after they end: the page shows 90 days. */
  keepDays: 400,
  pastShown: 3,
};

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

export interface Incident {
  id: string;
  kind: 'incident' | 'maintenance';
  title: string;
  /** Null for maintenance. */
  impact: Impact | null;
  parts: Part[];
  /** Null for maintenance: its phase follows the clock. */
  state: IncidentState | null;
  startsAt: Date;
  /** An incident's fix, or the end planned for maintenance. */
  endsAt: Date | null;
  /** Maintenance finished before its planned end. */
  doneAt: Date | null;
  review: string | null;
  createdAt: Date;
}

export type Phase = 'coming' | 'now' | 'done';

/** Maintenance follows its planned times, unless the team marks it done early. */
export function phaseOf(m: Incident, now: Date): Phase {
  const end = (m.doneAt ?? m.endsAt ?? m.startsAt).getTime();
  if (now.getTime() < m.startsAt.getTime()) return 'coming';
  return now.getTime() < end ? 'now' : 'done';
}

/** When it ran, up to now. Null if it hasn't begun. */
export function spanOf(x: Incident, now: Date): [number, number] | null {
  const start = x.startsAt.getTime();
  if (start > now.getTime()) return null;
  const end = x.kind === 'incident' ? (x.endsAt ?? now).getTime() : Math.min((x.doneAt ?? x.endsAt ?? now).getTime(), now.getTime());
  return [start, Math.max(start, end)];
}

export type Level = 'ok' | 'maintenance' | 'slow' | 'partial' | 'down';
const RANK: Record<Level, number> = { ok: 0, maintenance: 1, slow: 2, partial: 3, down: 4 };
export const levelOf = (x: Incident): Level => x.impact ?? 'maintenance';
const worse = (a: Level, b: Level): Level => (RANK[b] > RANK[a] ? b : a);
export const worstLevel = (ls: Level[]): Level => ls.reduce(worse, 'ok');

export const LEVEL_NAME: Record<Level, string> = {
  ok: 'Working',
  maintenance: 'Paused for maintenance',
  slow: 'Slower than usual',
  partial: 'Partly down',
  down: 'Down',
};

/** What each part is doing right now. */
export function partsNow(items: Incident[], now: Date): Record<Part, Level> {
  const out = Object.fromEntries(PARTS.map(([k]) => [k, 'ok'])) as Record<Part, Level>;
  for (const x of items) {
    const live = x.kind === 'incident' ? x.state !== 'resolved' && x.startsAt.getTime() <= now.getTime() : phaseOf(x, now) === 'now';
    if (!live) continue;
    for (const p of x.parts) out[p] = worse(out[p], levelOf(x));
  }
  return out;
}

export function durationText(ms: number): string {
  const m = Math.round(ms / MIN);
  if (m < 1) return 'under a minute';
  if (m < 120) return plural(m, 'minute');
  const h = Math.round(ms / HOUR);
  if (h < 48) return plural(h, 'hour');
  return plural(Math.round(ms / DAY), 'day');
}

interface DayMark {
  day: string;
  level: Level;
  /** What happened that day, for the bar's label. */
  notes: string[];
}

export interface PartHistory {
  part: Part;
  days: DayMark[];
  /** Down and partly down count; slower and announced maintenance don't. */
  uptime: string;
  /** The newest problem in the 90 days. */
  last: { day: string; text: string } | null;
}

/** Minutes covered by the spans, counting overlaps once. */
function covered(spans: [number, number][]): number {
  const s = [...spans].sort((a, b) => a[0] - b[0]);
  let total = 0;
  let cur: [number, number] | null = null;
  for (const [a, b] of s) {
    if (!cur || a > cur[1]) {
      if (cur) total += cur[1] - cur[0];
      cur = [a, b];
    } else cur[1] = Math.max(cur[1], b);
  }
  if (cur) total += cur[1] - cur[0];
  return total;
}

/** "100%" only when nothing was down; otherwise rounded down, so a short outage never reads as 100%. */
export function uptimeText(downMs: number, windowMs: number): string {
  if (downMs <= 0) return '100%';
  const pct = Math.floor(10_000 * (1 - downMs / windowMs)) / 100;
  return `${Math.min(pct, 99.99).toFixed(2)}%`;
}

/** The 90 days for each part, in the reader's zone, with uptime. */
export function historyOf(items: Incident[], now: Date, zone: string): PartHistory[] {
  const { days, starts } = lastDays(now, STATUS.days, zone);
  const from = starts[0]!;
  const windowMs = now.getTime() - from;
  return PARTS.map(([part]) => {
    const marks: DayMark[] = days.map((day) => ({ day, level: 'ok', notes: [] }));
    const down: [number, number][] = [];
    let last: PartHistory['last'] = null;
    let lastAt = -Infinity;
    for (const x of items) {
      if (!x.parts.includes(part)) continue;
      const span = spanOf(x, now);
      if (!span || span[1] < from) continue;
      const [a, b] = [Math.max(span[0], from), span[1]];
      const level = levelOf(x);
      if (level === 'partial' || level === 'down') down.push([a, b]);
      const note = `${LEVEL_NAME[level].toLowerCase()} for ${durationText(span[1] - span[0])}`;
      for (let i = 0; i < days.length; i++) {
        if (starts[i + 1]! <= a || starts[i]! > b) continue;
        marks[i]!.level = worse(marks[i]!.level, level);
        marks[i]!.notes.push(`${x.title}: ${note}`);
      }
      if (span[0] > lastAt) {
        lastAt = span[0];
        last = { day: localDay(new Date(span[0]), zone), text: note };
      }
    }
    return { part, days: marks, uptime: uptimeText(covered(down), windowMs), last };
  });
}

/** The day a YYYY-MM-DD begins, for showing it as a date. */
export const dayDate = (zone: string, ymd: string): Date => new Date(dayStart(zone, ymd));

// ---- Forms --------------------------------------------------------------------------------------------

export interface IncidentForm {
  title: string;
  parts: string[];
  impact: string;
  /** datetime-local, in the poster's zone; blank means now. */
  started: string;
  body: string;
}
export interface MaintenanceForm {
  title: string;
  parts: string[];
  starts: string;
  ends: string;
  body: string;
}
export interface UpdateForm {
  state: string;
  impact: string;
  body: string;
}

type Checked<T> = { ok: true; value: T } | { ok: false; errors: FieldError[] };

const LOCAL = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/;

/** A datetime-local value read in `zone`, or null. */
export function readLocal(v: string, zone: string): Date | null {
  const m = LOCAL.exec(v.trim());
  if (!m) return null;
  const [, , mo, d, h, mi] = m.map(Number) as number[];
  if (mo! < 1 || mo! > 12 || d! < 1 || d! > 31 || h! > 23 || mi! > 59) return null;
  const ymd = `${m[1]}-${m[2]}-${m[3]}`;
  if (new Date(`${ymd}T00:00:00Z`).toISOString().slice(0, 10) !== ymd) return null;
  return new Date(dayStart(zone, ymd) + h! * HOUR + mi! * MIN);
}

function text(field: string, v: string, min: number, max: number, what: string, errors: FieldError[]): string {
  const t = tidyText(v);
  const n = charCount(t);
  if (n < min) errors.push({ field, message: n === 0 ? `Write ${what}.` : `Write at least ${min} characters.` });
  else if (n > max) errors.push({ field, message: `Keep it under ${max + 1} characters.` });
  return t;
}

function partsOf(v: string[], errors: FieldError[]): Part[] {
  const parts = PARTS.map(([k]) => k).filter((k) => v.includes(k));
  if (!parts.length) errors.push({ field: 'parts', message: 'Choose at least one part of NaiView.' });
  return parts;
}

export function checkIncident(f: IncidentForm, now: Date, zone: string): Checked<{ title: string; parts: Part[]; impact: Impact; startsAt: Date; body: string }> {
  const errors: FieldError[] = [];
  const title = text('title', f.title, STATUS.titleMin, STATUS.titleMax, 'what people see', errors);
  const parts = partsOf(f.parts, errors);
  if (!isImpact(f.impact)) errors.push({ field: 'impact', message: 'Choose how bad it is.' });
  let startsAt = now;
  if (f.started.trim()) {
    const at = readLocal(f.started, zone);
    if (!at) errors.push({ field: 'started', message: 'Enter a date and time.' });
    else if (at.getTime() > now.getTime()) errors.push({ field: 'started', message: 'It can’t start in the future. Planned work is maintenance.' });
    else if (now.getTime() - at.getTime() > STATUS.backdateDays * DAY) errors.push({ field: 'started', message: `Go back ${STATUS.backdateDays} days at most.` });
    else startsAt = at;
  }
  const body = text('body', f.body, STATUS.bodyMin, STATUS.bodyMax, 'the first update', errors);
  return errors.length ? { ok: false, errors } : { ok: true, value: { title, parts, impact: f.impact as Impact, startsAt, body } };
}

export function checkMaintenance(f: MaintenanceForm, now: Date, zone: string): Checked<{ title: string; parts: Part[]; startsAt: Date; endsAt: Date; body: string }> {
  const errors: FieldError[] = [];
  const title = text('title', f.title, STATUS.titleMin, STATUS.titleMax, 'what people see', errors);
  const parts = partsOf(f.parts, errors);
  const startsAt = readLocal(f.starts, zone);
  const endsAt = readLocal(f.ends, zone);
  if (!startsAt) errors.push({ field: 'starts', message: 'Enter a date and time.' });
  else if (startsAt.getTime() - now.getTime() < STATUS.noticeHours * HOUR)
    errors.push({ field: 'starts', message: `Start at least ${STATUS.noticeHours} hours from now. Work that can’t wait is an incident.` });
  else if (startsAt.getTime() - now.getTime() > STATUS.maxAheadDays * DAY) errors.push({ field: 'starts', message: `Plan at most ${STATUS.maxAheadDays} days ahead.` });
  if (!endsAt) errors.push({ field: 'ends', message: 'Enter a date and time.' });
  else if (startsAt && endsAt.getTime() <= startsAt.getTime()) errors.push({ field: 'ends', message: 'End after it starts.' });
  else if (startsAt && endsAt.getTime() - startsAt.getTime() > STATUS.maxMaintenanceHours * HOUR)
    errors.push({ field: 'ends', message: `Keep it to ${STATUS.maxMaintenanceHours} hours or less.` });
  const body = text('body', f.body, STATUS.bodyMin, STATUS.bodyMax, 'what stops working and what keeps working', errors);
  return errors.length ? { ok: false, errors } : { ok: true, value: { title, parts, startsAt: startsAt!, endsAt: endsAt!, body } };
}

export function checkUpdate(f: UpdateForm): Checked<{ state: IncidentState; impact: Impact; body: string }> {
  const errors: FieldError[] = [];
  if (!isState(f.state)) errors.push({ field: 'state', message: 'Choose where it stands.' });
  if (!isImpact(f.impact)) errors.push({ field: 'impact', message: 'Choose how bad it is.' });
  const body = text('body', f.body, STATUS.bodyMin, STATUS.bodyMax, 'the update', errors);
  return errors.length ? { ok: false, errors } : { ok: true, value: { state: f.state as IncidentState, impact: f.impact as Impact, body } };
}

/** The last word on maintenance that ends early. */
export function checkNote(v: string): Checked<string> {
  const errors: FieldError[] = [];
  const t = text('body', v, STATUS.bodyMin, STATUS.bodyMax, 'the last update', errors);
  return errors.length ? { ok: false, errors } : { ok: true, value: t };
}

export function checkReview(v: string): Checked<string> {
  const errors: FieldError[] = [];
  const t = text('review', v, STATUS.reviewMin, STATUS.reviewMax, 'what happened and what you changed', errors);
  return errors.length ? { ok: false, errors } : { ok: true, value: t };
}
