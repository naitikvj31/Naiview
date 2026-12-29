/** Demo times from a business's weekly hours, across clock changes, and the rules around a booking. */
import { describe, expect, it } from 'vitest';
import { calendarFile, checkMeetingLink, demoResult, type Hours, NINE_TO_FIVE, openMinutesAfter, opensAt, readHours, readSlot, readWeek, slotKey, slotTimes } from '../../src/modules/commerce/demo-rules';
import { companyDomain, pageSeen, strengthOf } from '../../src/modules/commerce/interest';
import type { Week } from '../../src/modules/commerce/tables';
import { clockAt } from '../../src/platform/zone';

const HOUR = 3_600_000;
const hours = (zone: string, more: Partial<Hours> = {}): Hours => ({ zone, week: NINE_TO_FIVE, minutes: 60, noticeHours: 2, daysOff: [], ...more });
/** The demo times on one UTC day, as "HH:MM". */
const on = (times: Date[], day: string) => times.filter((t) => t.toISOString().startsWith(day)).map((t) => t.toISOString().slice(11, 16));

describe('demo times keep to the business’s own clock', () => {
  it('moves with the US clock change, spring and autumn', () => {
    const spring = slotTimes(hours('America/New_York'), new Date('2027-03-10T12:00:00Z'));
    expect(on(spring, '2027-03-12')).toEqual(['14:00', '15:00', '16:00', '17:00', '18:00', '19:00', '20:00', '21:00']); // 9 am EST
    expect(on(spring, '2027-03-15')).toEqual(['13:00', '14:00', '15:00', '16:00', '17:00', '18:00', '19:00', '20:00']); // 9 am EDT
    const autumn = slotTimes(hours('America/New_York'), new Date('2027-11-03T12:00:00Z'));
    expect(on(autumn, '2027-11-05')[0]).toBe('13:00');
    expect(on(autumn, '2027-11-08')[0]).toBe('14:00');
  });

  it('moves with the UK clock change, spring and autumn', () => {
    const spring = slotTimes(hours('Europe/London'), new Date('2027-03-24T12:00:00Z'));
    expect(on(spring, '2027-03-26')[0]).toBe('09:00'); // GMT
    expect(on(spring, '2027-03-29')[0]).toBe('08:00'); // BST
    const autumn = slotTimes(hours('Europe/London'), new Date('2027-10-27T12:00:00Z'));
    expect(on(autumn, '2027-10-29')[0]).toBe('08:00');
    expect(on(autumn, '2027-11-01')[0]).toBe('09:00');
  });

  it('skips the hour the clocks jump past, and uses the first of an hour they show twice', () => {
    expect(clockAt('America/New_York', '2027-03-14', 150)).toBeNull();
    expect(clockAt('America/New_York', '2027-11-07', 90)?.toISOString()).toBe('2027-11-07T05:30:00.000Z');
    const sunday: Week = [null, null, null, null, null, null, [60, 240]];
    const jump = slotTimes(hours('America/New_York', { week: sunday }), new Date('2027-03-10T12:00:00Z'));
    expect(on(jump, '2027-03-14')).toEqual(['06:00', '07:00']); // 1 am EST, then 3 am EDT: 2 am never comes
    const back = slotTimes(hours('America/New_York', { week: sunday }), new Date('2027-11-03T12:00:00Z'));
    expect(on(back, '2027-11-07')).toEqual(['05:00', '07:00', '08:00']); // the second 1 am is the first demo's end
    for (const list of [jump, back]) for (let i = 1; i < list.length; i++) expect(list[i]!.getTime() - list[i - 1]!.getTime()).toBeGreaterThanOrEqual(HOUR);
  });

  it('keeps the notice, the days off and 30 days ahead', () => {
    const now = new Date('2026-12-21T06:00:00Z'); // Monday, 11:30 am in India
    const times = slotTimes(hours('Asia/Kolkata', { daysOff: ['2026-12-22'] }), now);
    expect(times[0]!.toISOString()).toBe('2026-12-21T08:30:00.000Z'); // 2 pm, the first full hour 2 hours on
    expect(on(times, '2026-12-22')).toEqual([]);
    expect(times.at(-1)!.getTime()).toBeLessThanOrEqual(now.getTime() + 30 * 24 * HOUR);
    expect(times.every((t) => t.getTime() >= now.getTime() + 2 * HOUR)).toBe(true);
  });

  it('counts the 15 minutes to answer in working hours only', () => {
    const friday = new Date('2026-12-25T11:50:00Z'); // 5:20 pm in India, 10 minutes before closing at 5:30
    const week: Week = [[570, 1050], [570, 1050], [570, 1050], [570, 1050], [570, 1050], null, null];
    expect(openMinutesAfter(week, 'Asia/Kolkata', friday, 15).toISOString()).toBe('2026-12-28T04:05:00.000Z'); // Monday 9:35 am
    expect(opensAt(week, 'Asia/Kolkata', friday)).toBeNull();
    expect(opensAt(week, 'Asia/Kolkata', new Date('2026-12-26T06:00:00Z'))?.toISOString()).toBe('2026-12-28T04:00:00.000Z');
  });
});

describe('what a business types', () => {
  it('reads weekly hours, with a message for each mistake', () => {
    const blank = Array.from({ length: 7 }, () => ({ from: '', to: '' }));
    expect(readWeek(blank).errors[0]?.message).toBe('Give hours for at least one day.');
    const week = blank.map((d, i) => (i === 0 ? { from: '09:00', to: '17:30' } : i === 1 ? { from: '09:10', to: '12:00' } : i === 2 ? { from: '14:00', to: '13:00' } : i === 3 ? { from: '10:00', to: '' } : d));
    expect(readWeek(week).errors.map((e) => e.message)).toEqual(['Tuesday: use quarter hours, such as 9:15.', 'Wednesday: end after you start.', 'Thursday: give both times, or leave both empty for a day off.']);
    expect(readWeek(blank.map((d, i) => (i === 4 ? { from: '18:00', to: '00:00' } : d))).week[4]).toEqual([1080, 1440]);
  });

  it('takes only listed lengths, notices and zones, and days off from today', () => {
    const now = new Date('2026-12-21T06:00:00Z');
    const form = { zone: 'Asia/Kolkata', week: Array.from({ length: 7 }, (_, i) => (i < 5 ? { from: '10:00', to: '13:00' } : { from: '', to: '' })), minutes: '30', notice: '24', offFrom: '2026-12-24', offTo: '2026-12-26', daysOff: ['2026-12-01'] };
    const ok = readHours(form, now);
    expect(ok.ok && ok.hours.daysOff).toEqual(['2026-12-24', '2026-12-25', '2026-12-26']);
    const bad = readHours({ ...form, zone: 'Mars/Base', minutes: '20', notice: '1', offFrom: '2026-12-20' }, now);
    expect(!bad.ok && bad.errors.map((e) => e.field)).toEqual(['zone', 'minutes', 'notice', 'offFrom']);
  });

  it('takes a meeting link only over https, from a meeting service or the business’s own site', () => {
    const msg = (raw: string, proved: string | null = null) => {
      const r = checkMeetingLink(raw, proved);
      return r.ok ? r.url : r.message;
    };
    expect(msg('https://meet.google.com/abc-defg-hij')).toBe('https://meet.google.com/abc-defg-hij');
    expect(msg('https://us02web.zoom.us/j/123456789')).toBe('https://us02web.zoom.us/j/123456789');
    expect(msg('http://meet.google.com/abc-defg-hij')).toBe('Use a secure link that starts with https://');
    expect(msg('https://bit.ly/3abc')).toBe('Short links hide where people end up. Paste the full meeting link.');
    expect(msg('https://meet.google.com/')).toBe('That is the service’s home page. Paste the link to your own room.');
    expect(msg('https://user:pw@zoom.us/j/1')).toBe('Use a plain link, without a user name, password or port.');
    expect(msg('https://meet.google.com.evil.example/x')).toContain('Use a Google Meet, Zoom');
    expect(msg('https://calls.patangcrm.example/room/7', 'patangcrm.example')).toBe('https://calls.patangcrm.example/room/7');
    expect(msg('javascript:alert(1)')).toBe('Use a secure link that starts with https://');
  });

  it('reads a time from a link only in its one exact form', () => {
    const at = new Date('2026-12-22T04:30:00Z');
    expect(slotKey(at)).toBe('2026-12-22T04:30Z');
    expect(readSlot('2026-12-22T04:30Z')?.getTime()).toBe(at.getTime());
    for (const bad of ['2026-12-22T04:30', '2026-12-22T04:30:00Z', '2026-02-30T04:30Z', '2026-12-22T24:30Z', undefined]) expect(readSlot(bad)).toBeNull();
  });
});

describe('whether a demo was held', () => {
  const endsAt = new Date('2026-12-22T05:00:00Z');
  const later = (days: number) => new Date(endsAt.getTime() + days * 24 * HOUR);

  it('is held when one side says so and the other doesn’t say no within 7 days', () => {
    expect(demoResult({ endsAt, outcome: 'held', buyerSays: null }, later(1))).toBe('open');
    expect(demoResult({ endsAt, outcome: 'held', buyerSays: null }, later(7))).toBe('held');
    expect(demoResult({ endsAt, outcome: null, buyerSays: 'yes' }, later(7))).toBe('held');
    expect(demoResult({ endsAt, outcome: 'held', buyerSays: 'yes' }, later(1))).toBe('held');
  });

  it('is not held when either side says it wasn’t, and unknown when nobody says', () => {
    expect(demoResult({ endsAt, outcome: 'held', buyerSays: 'no' }, later(1))).toBe('not_held');
    expect(demoResult({ endsAt, outcome: 'no_show', buyerSays: null }, later(8))).toBe('not_held');
    expect(demoResult({ endsAt, outcome: null, buyerSays: null }, later(8))).toBe('unknown');
  });
});

describe('the calendar file', () => {
  it('is in UTC, escapes text and folds long lines without splitting a character', () => {
    const file = calendarFile({
      uid: 'demo-4k2p7m9xqa', version: 2, startsAt: new Date('2026-12-22T04:30:00Z'), endsAt: new Date('2026-12-22T05:00:00Z'), updatedAt: new Date('2026-12-21T06:00:00Z'), cancelled: true,
      title: 'Patang CRM demo with Riya, Kapoor; of Patang Labs — a long title that has to fold across more than one line ✓', text: 'Join it on NaiView', url: 'https://naiview.com/account/demos/4k2p7m9xqa',
    });
    expect(file).toContain('DTSTART:20261222T043000Z\r\nDTEND:20261222T050000Z');
    expect(file).toContain('SEQUENCE:2\r\n');
    expect(file).toContain('STATUS:CANCELLED');
    expect(file).toContain('Riya\\, Kapoor\\; of');
    const lines = file.split('\r\n');
    expect(lines.every((l) => new TextEncoder().encode(l).length <= 75)).toBe(true);
    expect(lines.some((l) => l.startsWith(' '))).toBe(true);
    expect(file.endsWith('END:VCALENDAR\r\n')).toBe(true);
  });
});

describe('company interest', () => {
  it('notes only product, pricing, alternatives and comparison pages', () => {
    expect(pageSeen('/products/patang-crm/pricing')).toEqual({ kind: 'pricing', slugs: ['patang-crm'] });
    expect(pageSeen('/products/patang-crm/reviews')).toEqual({ kind: 'page', slugs: ['patang-crm'] });
    expect(pageSeen('/compare/ledgerleaf-vs-patang-crm')).toEqual({ kind: 'compare', slugs: ['ledgerleaf', 'patang-crm'] });
    for (const p of ['/account', '/products/patang-crm/demo', '/compare/patang-crm', '/search?q=crm']) expect(pageSeen(p)).toBeNull();
  });

  it('knows a company only from a work email, and grades the signs', () => {
    expect(companyDomain('Northwind.example')).toBe('northwind.example');
    expect(companyDomain('gmail.com')).toBeNull();
    expect([strengthOf(0), strengthOf(2), strengthOf(3), strengthOf(5), strengthOf(6)]).toEqual(['Low', 'Low', 'Medium', 'Medium', 'High']);
  });
});
