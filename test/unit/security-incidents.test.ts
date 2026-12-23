/** Security incident rules (X06): which clocks run, when they are late, and what a review needs. */
import { describe, expect, it } from 'vitest';
import { certInDraft, checkNotice, checkOpen, checkReview, closeBlock, clocksOf, openParties, type SecurityIncident } from '../../src/modules/safety';

const HOUR = 3_600_000;
const NOW = new Date('2026-12-21T06:00:00.000Z');
const base: SecurityIncident = {
  id: 'x',
  number: 42,
  title: 'Flood of sign-in code requests',
  summary: 'Thousands of code requests from one hosting network.',
  impact: '',
  severity: 'sev2',
  state: 'open',
  breach: 'unknown',
  noticedAt: new Date(NOW.getTime() - HOUR),
  breachAt: null,
  told: {},
  leadId: 'l',
  commsId: null,
  scribeId: null,
  containedAt: null,
  closedAt: null,
  review: null,
  createdAt: NOW,
};
const row = (x: SecurityIncident, party: string, now = NOW) => clocksOf(x, now).find((c) => c.party === party)!;

describe('incident clocks', () => {
  it('runs CERT-In from when it was noticed, and says when it is late', () => {
    expect(row(base, 'certin')).toMatchObject({ status: '5 h left', tone: 'warn', pending: true });
    expect(row(base, 'certin', new Date(NOW.getTime() + 5 * HOUR + 30 * 60_000))).toMatchObject({ status: 'Late by 30 min', tone: 'bad' });
    const late = { ...base, told: { certin: { how: 'told' as const, at: new Date(NOW.getTime() + 6 * HOUR).toISOString(), note: 'Sent', by: 'l' } } };
    expect(row(late, 'certin')).toMatchObject({ status: 'Told 1 h late', tone: 'warn', pending: false, note: '21 Dec 2026, 12:00 pm: Sent' });
  });

  it('runs the breach clocks only once a breach is found', () => {
    expect(row(base, 'board')).toMatchObject({ status: 'Breach not decided', pending: true });
    expect(row({ ...base, breach: 'no' }, 'people')).toMatchObject({ status: 'No breach found', tone: 'ok' });
    const found = { ...base, breach: 'yes' as const, breachAt: NOW };
    expect(row(found, 'board').status).toBe('72 h left');
    expect(row(found, 'eu').status).toBe('72 h left');
    expect(row(found, 'people')).toMatchObject({ status: 'Not told yet', pending: true });
    expect(openParties(base)).toEqual(['certin', 'businesses']);
    expect(openParties(found)).toEqual(['certin', 'board', 'people', 'eu', 'businesses']);
    const skipped = { ...found, told: { eu: { how: 'skipped' as const, at: NOW.toISOString(), note: 'No EU or UK residents', by: 'l' } } };
    expect(row(skipped, 'eu')).toMatchObject({ status: 'Not needed', note: 'No EU or UK residents' });
    expect(openParties(skipped)).not.toContain('eu');
  });
});

describe('closing', () => {
  it('waits for the breach answer and every legal clock; telling businesses is optional', () => {
    const told = (at = NOW) => ({ how: 'told' as const, at: at.toISOString(), note: 'Sent', by: 'l' });
    expect(closeBlock(base, NOW)).toBe('Decide if personal data was breached first.');
    expect(closeBlock({ ...base, breach: 'no' }, NOW)).toBe('Record CERT-In first: told, or not needed.');
    expect(closeBlock({ ...base, breach: 'no', told: { certin: told() } }, NOW)).toBeNull();
    const found = { ...base, breach: 'yes' as const, breachAt: NOW, told: { certin: told() } };
    expect(closeBlock(found, NOW)).toBe('Record Data Protection Board, Affected people and EU or UK regulator first: told, or not needed.');
  });
});

describe('incident forms', () => {
  it('reads times in the staff member’s zone and refuses the future', () => {
    const ok = checkOpen({ title: 'Flood of code requests', severity: 'sev1', noticed: '2026-12-21T09:30', summary: 'Thousands of code requests at once.', breach: 'no' }, NOW, 'Asia/Kolkata');
    expect(ok.ok && ok.value.noticedAt.toISOString()).toBe('2026-12-21T04:00:00.000Z');
    const future = checkOpen({ title: 'Flood of code requests', severity: 'sev1', noticed: '2026-12-21T12:00', summary: 'Thousands of code requests at once.', breach: 'no' }, NOW, 'Asia/Kolkata');
    expect(future.ok).toBe(false);
  });

  it('settles a clock only for parties still open', () => {
    expect(checkNotice({ party: 'board', how: 'told', at: '', note: 'Emailed the Board' }, ['certin'], NOW, 'UTC').ok).toBe(false);
    expect(checkNotice({ party: 'certin', how: 'maybe', at: '', note: 'Emailed CERT-In' }, ['certin'], NOW, 'UTC').ok).toBe(false);
    expect(checkNotice({ party: 'certin', how: 'told', at: '', note: 'Form sent, ref 1234' }, ['certin'], NOW, 'UTC').ok).toBe(true);
  });

  it('asks SEV1 and SEV2 for a review; others may skip it but not write a token one', () => {
    expect(checkReview('', 'sev1').ok).toBe(false);
    expect(checkReview('', 'sev3')).toEqual({ ok: true, value: '' });
    expect(checkReview('Fixed it.', 'sev4').ok).toBe(false);
    expect(checkReview('A limit per network was missing; it now stops at 20 an hour.', 'sev2').ok).toBe(true);
  });
});

it('drafts the CERT-In text in India time with the timeline', () => {
  const text = certInDraft({ ...base, impact: 'About 30 people saw a bot check.' }, [{ at: new Date('2026-12-21T03:55:00Z'), step: 'Turnstile forced', detail: 'For that network' }], 'Vikram Rao');
  expect(text).toContain('Our reference: INC-0042');
  expect(text).toContain('Noticed: 21 Dec 2026, 10:30 am IST');
  expect(text).toContain('- 21 Dec 2026, 9:25 am: Turnstile forced. For that network');
  expect(text).toContain('Impact: About 30 people saw a bot check.');
  expect(text).toContain('Contact: Vikram Rao, security@naiview.com');
});
