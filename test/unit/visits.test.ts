/** Visits report rules (C02): days in any zone, country names, and safe CSV cells. */
import { describe, expect, it } from 'vitest';
import { countryName } from '../../src/modules/commerce/domain';
import { isZone, lastDays, zoneFor, zoneLabel } from '../../src/platform/zone';
import { toCsv } from '../../src/platform/text';

describe('lastDays', () => {
  it('counts days in the chosen zone', () => {
    // 00:30 on 23 December in India is still 22 December in UTC.
    const { days, starts } = lastDays(new Date('2026-12-22T19:00:00Z'), 30, 'Asia/Kolkata');
    expect(days).toHaveLength(30);
    expect(days.at(-1)).toBe('2026-12-23');
    expect(days[0]).toBe('2026-11-24');
    expect(new Date(starts[0]!).toISOString()).toBe('2026-11-23T18:30:00.000Z');
    expect(new Date(starts[30]!).toISOString()).toBe('2026-12-23T18:30:00.000Z');
    expect(lastDays(new Date('2026-12-22T18:29:59Z'), 1, 'Asia/Kolkata').days).toEqual(['2026-12-22']);
  });
});

describe('time zones', () => {
  it('handles quarter-hour offsets and summer time', () => {
    const nepal = lastDays(new Date('2026-12-22T18:14:59Z'), 2, 'Asia/Kathmandu');
    expect(nepal.days).toEqual(['2026-12-21', '2026-12-22']); // 23:59:59 in Nepal
    expect(new Date(nepal.starts[2]!).toISOString()).toBe('2026-12-22T18:15:00.000Z');
    // New York moves its clocks on 8 March 2026: that day is 23 hours long.
    const ny = lastDays(new Date('2026-03-09T12:00:00Z'), 2, 'America/New_York');
    expect(ny.days).toEqual(['2026-03-08', '2026-03-09']);
    expect((ny.starts[1]! - ny.starts[0]!) / 3_600_000).toBe(23);
    expect(lastDays(new Date('2026-12-22T23:59:00Z'), 1).days).toEqual(['2026-12-22']);
  });

  it('accepts real zone names only', () => {
    for (const z of ['UTC', 'Asia/Kolkata', 'America/Argentina/Buenos_Aires', 'Etc/GMT+5']) expect(isZone(z), z).toBe(true);
    for (const z of [null, '', 'Mars/Phobos', '../etc/passwd', 'Asia/Kolkata;x=1', 'a'.repeat(70)]) expect(isZone(z), String(z)).toBe(false);
  });

  it('starts from the visitor’s country when it has one zone, else UTC', () => {
    expect(zoneFor('IN')).toBe('Asia/Kolkata');
    expect(zoneFor('AE')).toBe('Asia/Dubai');
    expect(zoneFor('US')).toBe('UTC');
    expect(zoneFor(undefined)).toBe('UTC');
    expect(zoneLabel('Asia/Kolkata')).toBe('India');
    expect(zoneLabel('America/Argentina/Buenos_Aires')).toBe('America/Argentina/Buenos Aires');
  });
});

describe('countryName', () => {
  it('names countries, and says Unknown for anything else', () => {
    expect(countryName('IN')).toBe('India');
    expect(countryName('AE')).toBe('United Arab Emirates');
    for (const c of [null, '', 'XX', 'T1', 'in', 'IND']) expect(countryName(c)).toBe('Unknown');
  });
});

describe('toCsv', () => {
  it('never lets a cell run as a formula, and quotes commas, quotes and new lines', () => {
    expect(toCsv([['=1+1', '+2', '-3', '@x', 'a,b', 'say "hi"', 'two\nlines', 4]])).toBe(`'=1+1,'+2,'-3,'@x,"a,b","say ""hi""","two\nlines",4\r\n`);
  });
});
