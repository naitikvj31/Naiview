/** Status page rules (Q03): uptime, days in the reader's zone, and what the team may post. */
import { readLocal } from '../../src/platform/zone';
import { describe, expect, it } from 'vitest';
import { checkIncident, checkMaintenance, durationText, historyOf, type Incident, partsNow, spanOf, uptimeText } from '../../src/modules/status/domain';

const NOW = new Date('2026-12-21T06:00:00Z');
const MIN = 60_000;
const HOUR = 60 * MIN;

const incident = (o: Partial<Incident>): Incident => ({
  id: crypto.randomUUID(),
  kind: 'incident',
  title: 'Widgets are slower than usual',
  impact: 'down',
  parts: ['widgets'],
  state: 'resolved',
  startsAt: new Date(NOW.getTime() - 26 * HOUR),
  endsAt: new Date(NOW.getTime() - 26 * HOUR + 30 * MIN),
  doneAt: null,
  review: null,
  createdAt: NOW,
  ...o,
});

describe('uptime', () => {
  it('reads 100% only when nothing was down, and rounds down otherwise', () => {
    expect(uptimeText(0, 90 * 24 * HOUR)).toBe('100%');
    expect(uptimeText(MIN, 90 * 24 * HOUR)).toBe('99.99%');
    expect(uptimeText(24 * HOUR, 90 * 24 * HOUR)).toBe('98.88%');
  });

  it('counts down and partly down once, even when they overlap; slower and maintenance are free', () => {
    const items = [
      incident({}),
      incident({ impact: 'partial', startsAt: new Date(NOW.getTime() - 26 * HOUR + 10 * MIN), endsAt: new Date(NOW.getTime() - 26 * HOUR + 40 * MIN) }),
      incident({ impact: 'slow', parts: ['emails'], startsAt: new Date(NOW.getTime() - 5 * HOUR), endsAt: new Date(NOW.getTime() - 4 * HOUR) }),
      incident({ kind: 'maintenance', impact: null, state: null, parts: ['signin'], startsAt: new Date(NOW.getTime() - 3 * HOUR), endsAt: new Date(NOW.getTime() - HOUR) }),
    ];
    const h = Object.fromEntries(historyOf(items, NOW, 'UTC').map((x) => [x.part, x]));
    const window = NOW.getTime() - Date.parse('2026-09-23T00:00:00Z');
    expect(h.widgets!.uptime).toBe(uptimeText(40 * MIN, window));
    expect(h.emails!.uptime).toBe('100%');
    expect(h.signin!.uptime).toBe('100%');
    expect(h.site!.uptime).toBe('100%');
    expect(h.widgets!.days).toHaveLength(90);
    expect(h.widgets!.days.at(-2)).toMatchObject({ day: '2026-12-20', level: 'down' });
    expect(h.widgets!.days.at(-1)!.level).toBe('ok');
    expect(h.emails!.days.at(-1)!.level).toBe('slow');
    expect(h.signin!.days.at(-1)!.level).toBe('maintenance');
    expect(h.widgets!.last).toEqual({ day: '2026-12-20', text: 'partly down for 30 minutes' });
    expect(h.site!.last).toBeNull();
  });

  it('puts a problem on the reader’s own day', () => {
    // 04:00 UTC on 20 Dec is 23:00 on 19 Dec in New York.
    const items = [incident({ startsAt: new Date('2026-12-20T04:00:00Z'), endsAt: new Date('2026-12-20T04:20:00Z') })];
    const ny = historyOf(items, NOW, 'America/New_York').find((x) => x.part === 'widgets')!;
    expect(ny.days.find((d) => d.level !== 'ok')!.day).toBe('2026-12-19');
    const india = historyOf(items, NOW, 'Asia/Kolkata').find((x) => x.part === 'widgets')!;
    expect(india.days.find((d) => d.level !== 'ok')!.day).toBe('2026-12-20');
  });

  it('runs an open problem up to now, and ignores maintenance still to come', () => {
    const open = incident({ state: 'investigating', endsAt: null, startsAt: new Date(NOW.getTime() - 2 * HOUR) });
    expect(spanOf(open, NOW)).toEqual([NOW.getTime() - 2 * HOUR, NOW.getTime()]);
    const coming = incident({ kind: 'maintenance', impact: null, state: null, startsAt: new Date(NOW.getTime() + 2 * HOUR), endsAt: new Date(NOW.getTime() + 3 * HOUR) });
    expect(spanOf(coming, NOW)).toBeNull();
    expect(partsNow([open, coming], NOW).widgets).toBe('down');
    expect(partsNow([coming], new Date(NOW.getTime() + 150 * MIN)).widgets).toBe('maintenance');
    expect(partsNow([coming], new Date(NOW.getTime() + 4 * HOUR)).widgets).toBe('ok');
  });

  it('says how long in plain words', () => {
    expect(durationText(20_000)).toBe('under a minute');
    expect(durationText(22 * MIN)).toBe('22 minutes');
    expect(durationText(3 * HOUR)).toBe('3 hours');
    expect(durationText(72 * HOUR)).toBe('3 days');
  });
});

describe('what the team posts', () => {
  it('reads times in the poster’s zone and refuses impossible dates', () => {
    expect(readLocal('2026-12-24T14:30', 'Asia/Kolkata')!.toISOString()).toBe('2026-12-24T09:00:00.000Z');
    expect(readLocal('2026-12-24T14:30', 'America/New_York')!.toISOString()).toBe('2026-12-24T19:30:00.000Z');
    expect(readLocal('2026-02-30T10:00', 'UTC')).toBeNull();
    expect(readLocal('tomorrow', 'UTC')).toBeNull();
  });

  it('needs parts, how bad, and an update; a start can be back-dated up to 7 days, never in the future', () => {
    const base = { title: 'Widgets are slower than usual', parts: ['widgets'], impact: 'slow', started: '', body: 'Widgets take 4 seconds to load. Reviews and sign-in work.' };
    const ok = checkIncident(base, NOW, 'UTC');
    expect(ok.ok && ok.value.startsAt).toEqual(NOW);
    const bad = checkIncident({ ...base, parts: ['payments'], impact: 'terrible', body: 'short' }, NOW, 'UTC');
    expect(!bad.ok && bad.errors.map((e) => e.field)).toEqual(['parts', 'impact', 'body']);
    const future = checkIncident({ ...base, started: '2026-12-21T07:00' }, NOW, 'UTC');
    expect(!future.ok && future.errors[0]!.message).toMatch(/future/);
    const old = checkIncident({ ...base, started: '2026-12-13T07:00' }, NOW, 'UTC');
    expect(!old.ok && old.errors[0]!.message).toMatch(/7 days/);
    const late = checkIncident({ ...base, started: '2026-12-21T11:00' }, NOW, 'Asia/Kolkata');
    expect(late.ok && late.value.startsAt.toISOString()).toBe('2026-12-21T05:30:00.000Z');
  });

  it('wants maintenance a day ahead, ending after it starts, 12 hours at most', () => {
    const base = { title: 'Database upgrade', parts: ['reviews', 'signin'], starts: '2026-12-23T20:00', ends: '2026-12-23T22:00', body: 'Reading reviews keeps working. Writing reviews and sign-in pause.' };
    expect(checkMaintenance(base, NOW, 'UTC').ok).toBe(true);
    const soon = checkMaintenance({ ...base, starts: '2026-12-21T20:00', ends: '2026-12-21T22:00' }, NOW, 'UTC');
    expect(!soon.ok && soon.errors[0]!.message).toMatch(/24 hours/);
    const backwards = checkMaintenance({ ...base, ends: '2026-12-23T19:00' }, NOW, 'UTC');
    expect(!backwards.ok && backwards.errors[0]!.field).toBe('ends');
    const long = checkMaintenance({ ...base, ends: '2026-12-24T09:00' }, NOW, 'UTC');
    expect(!long.ok && long.errors[0]!.message).toMatch(/12 hours/);
  });
});
