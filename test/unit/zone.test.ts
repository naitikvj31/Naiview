/** Time zones, worldwide: a signed-in reader's own zone, UTC on shared pages, and the team's working days. */
import { Hono } from 'hono';
import { describe, expect, it } from 'vitest';
import { readerZone, withReaderZone } from '../../src/platform/http/context';
import { formatDate, formatMoment } from '../../src/platform/text';
import { addWorkingDays, currentZone, inZone, localDay, localHour, ZONES, zoneChoices } from '../../src/platform/zone';
import { emailDate, emailMoment } from '../../src/views/email/send';

const LATE = new Date('2026-12-31T20:30:00Z'); // 1 Jan, 2 am in India; still 31 Dec in New York

describe('dates follow the zone of the request', () => {
  it('uses UTC outside a signed-in page', () => {
    expect(currentZone()).toBe('UTC');
    expect(formatDate(LATE)).toBe('31 Dec 2026');
    expect(formatMoment(LATE)).toBe('31 Dec 2026, 8:30 pm');
  });

  it('uses the reader’s zone inside one, and only there', () => {
    expect(inZone('Asia/Kolkata', () => formatMoment(LATE))).toBe('1 Jan 2027, 2:00 am');
    expect(inZone('America/New_York', () => formatDate(LATE))).toBe('31 Dec 2026');
    expect(formatDate(LATE)).toBe('31 Dec 2026');
  });

  it('keeps each request’s zone apart when they overlap', async () => {
    const slow = (zone: string) => inZone(zone, async () => {
      await new Promise((r) => setTimeout(r, 5));
      return formatDate(LATE);
    });
    expect(await Promise.all([slow('Asia/Kolkata'), slow('America/New_York')])).toEqual(['1 Jan 2027', '31 Dec 2026']);
  });

  it('knows the hour and the day anywhere', () => {
    expect(localHour(LATE, 'Asia/Kathmandu')).toBe(2); // 2:15 am, UTC+5:45
    expect(localDay(LATE, 'Pacific/Auckland')).toBe('2027-01-01');
    expect(localDay(LATE, 'America/Los_Angeles')).toBe('2026-12-31');
  });
});

describe('dates in emails', () => {
  it('are written for the recipient, whoever’s request is running', () => {
    const [day, moment] = inZone('Asia/Tokyo', () => [emailDate(LATE), emailMoment(LATE)]);
    inZone('Pacific/Auckland', () => {
      expect(day!.write('America/New_York')).toBe('31 Dec 2026');
      expect(day!.write('Asia/Kolkata')).toBe('1 Jan 2027');
      expect(moment!.write('Asia/Kolkata')).toBe('Fri 1 Jan 2027, 2:00 am IST');
    });
  });

  it('name UTC when the recipient’s zone isn’t known, even when put into other words', () => {
    expect(emailDate(LATE).write(null)).toBe('31 Dec 2026 (UTC)');
    expect(emailDate(LATE, 'UTC').write(null)).toBe('31 Dec 2026 (UTC)');
    expect(emailDate(LATE, 'Asia/Kolkata').write(null)).toBe('1 Jan 2027');
    expect(emailMoment(LATE).write(null)).toBe('Thu 31 Dec 2026, 8:30 pm UTC');
    expect(inZone('Asia/Tokyo', () => `${emailDate(LATE)}`)).toBe('31 Dec 2026 (UTC)');
    expect(emailMoment(LATE).within((at) => `Since ${at}`).write(null)).toBe('Since Thu 31 Dec 2026, 8:30 pm UTC');
  });
});

describe('the reader’s zone', () => {
  const app = new Hono();
  app.get('/zone', (c) => c.json(readerZone(c as never)));
  app.get('/date', withReaderZone as never, (c) => c.text(formatDate(LATE)));
  const ask = async (path: string, headers: Record<string, string> = {}) => (await app.request(path, { headers })).text();

  it('takes the browser’s zone from the plain nv_tz cookie, as the script sets it', async () => {
    expect(JSON.parse(await ask('/zone', { cookie: 'nv_tz=Asia%2FTokyo' }))).toEqual({ zone: 'Asia/Tokyo', guessed: false });
    expect(await ask('/date', { cookie: 'nv_tz=Asia%2FKolkata' })).toBe('1 Jan 2027');
  });

  it('falls back to the country, then UTC, and ignores a made-up zone', async () => {
    expect(JSON.parse(await ask('/zone', { 'cf-ipcountry': 'IN' }))).toEqual({ zone: 'Asia/Kolkata', guessed: true });
    expect(JSON.parse(await ask('/zone', { 'cf-ipcountry': 'US' }))).toEqual({ zone: 'UTC', guessed: true });
    expect(JSON.parse(await ask('/zone', { cookie: 'nv_tz=Mars%2FOlympus', 'cf-ipcountry': 'JP' }))).toEqual({ zone: 'Asia/Tokyo', guessed: true });
    expect(await ask('/date')).toBe('31 Dec 2026');
  });
});

describe('team working days', () => {
  it('skips the weekend where the team works', () => {
    // Friday 25 Dec 2026, 3 pm in India: 3 working days later is Wednesday 30 Dec.
    const due = addWorkingDays(new Date('2026-12-25T09:30:00Z'), 3);
    expect(due.toISOString()).toBe('2026-12-30T09:30:00.000Z');
  });
});

describe('a time zone picker', () => {
  it('picks the listed India for the older name Asia/Calcutta, and lists a zone it lacks first', () => {
    expect(zoneChoices('Asia/Calcutta')).toEqual({ value: 'Asia/Kolkata', options: ZONES });
    expect(zoneChoices('Asia/Kolkata')).toEqual({ value: 'Asia/Kolkata', options: ZONES });
    const other = zoneChoices('Pacific/Chatham');
    expect(other.value).toBe('Pacific/Chatham');
    expect(other.options[0]).toEqual(['Pacific/Chatham', 'Pacific/Chatham']);
    expect(other.options).toHaveLength(ZONES.length + 1);
  });
});
