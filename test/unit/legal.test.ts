/** Legal requests (Y07): deadlines by kind, the section 64 rules, and the forms. */
import { describe, expect, it } from 'vitest';
import { checkDecide, checkLog, decisionBlock, dueOf, legalRef, readReviewRefs, reportQuarter } from '../../src/modules/safety/legal-domain';

const NOW = new Date('2026-12-21T06:00:00Z');
const okDecide = { decision: 'remove', source: true, number: true, tell: true, gag: '', note: 'Interim order from the High Court, checked with the registry.' };

describe('legal requests', () => {
  it('runs each clock from when the request arrived', () => {
    expect(dueOf('court', NOW).toISOString()).toBe('2026-12-22T18:00:00.000Z');
    expect(dueOf('intimate', NOW).toISOString()).toBe('2026-12-22T06:00:00.000Z');
    expect(dueOf('police', NOW).toISOString()).toBe('2026-12-24T06:00:00.000Z');
    expect(dueOf('business', NOW).toISOString()).toBe('2027-01-05T06:00:00.000Z');
    expect(legalRef(7)).toBe('LR-007');
  });

  it('keeps the rules of section 64', () => {
    expect(decisionBlock('business', 'remove', 1)).toMatch(/Without a court order/);
    expect(decisionBlock('business', 'keep', 1)).toBeNull();
    expect(decisionBlock('gov', 'remove', 1)).toMatch(/Hide in India only/);
    expect(decisionBlock('gov', 'hide_in', 1)).toBeNull();
    expect(decisionBlock('police', 'remove', 1)).toMatch(/asks for data, not removal/);
    expect(decisionBlock('police', 'share', 0)).toBeNull();
    expect(decisionBlock('privacy', 'share', 1)).toMatch(/only to police or a court/);
    expect(decisionBlock('court', 'keep', 1)).toMatch(/followed, or challenged/);
    expect(decisionBlock('court', 'remove', 0)).toMatch(/No reviews are linked/);
    expect(decisionBlock('intimate', 'remove', 2)).toBeNull();
  });

  it('reads review numbers and links as people paste them', () => {
    expect(readReviewRefs('R-8F2K04XA, r-ab12cd34\nhttps://naiview.com/products/x/reviews#r-zz99yy88 R-8F2K04XA')).toEqual(['8f2k04xa', 'ab12cd34', 'zz99yy88']);
    expect(readReviewRefs('')).toEqual([]);
    expect(readReviewRefs('the bad one')).toBeNull();
  });

  it('checks a logged request', () => {
    const bad = checkLog({ kind: 'x', from: '', about: 'ab', ask: 'Take it down', received: '2027-01-01T10:00', reviews: 'nope' }, NOW, 'UTC');
    expect(bad.ok ? [] : bad.errors.map((e) => e.field)).toEqual(['kind', 'from', 'about', 'received', 'reviews']);
    const ok = checkLog({ kind: 'court', from: 'High Court, CS(OS) 812/2026', about: '2 reviews of a caterer', ask: 'Take down for now', received: '2026-12-20T10:00', reviews: 'R-8F2K04XA' }, NOW, 'UTC');
    expect(ok.ok && ok.value.receivedAt.toISOString()).toBe('2026-12-20T10:00:00.000Z');
    const old = checkLog({ kind: 'court', from: 'High Court, CS(OS) 812/2026', about: '2 reviews of a caterer', ask: 'Take down for now', received: '2026-11-01T10:00', reviews: '' }, NOW, 'UTC');
    expect(old.ok ? [] : old.errors.map((e) => e.message)).toEqual(['Go back 30 days at most.']);
  });

  it('checks a decision: source, order number, gag and note', () => {
    expect(checkDecide(okDecide, 'court', 1).ok).toBe(true);
    const bad = checkDecide({ ...okDecide, source: false, number: false, tell: false, gag: 'short', note: 'too short' }, 'court', 1);
    expect(bad.ok ? [] : bad.errors.map((e) => e.field)).toEqual(['source', 'number', 'gag', 'note']);
    // Asking for more doesn't act, so the order number can wait.
    expect(checkDecide({ ...okDecide, decision: 'more', number: false }, 'court', 1).ok).toBe(true);
    // A private-details complaint has no order number to check.
    expect(checkDecide({ ...okDecide, number: false }, 'privacy', 1).ok).toBe(true);
  });

  it('names the quarter in India time', () => {
    expect(reportQuarter(NOW).name).toBe('Q4 2026');
    expect(reportQuarter(new Date('2026-12-31T19:00:00Z')).name).toBe('Q1 2027');
    expect(reportQuarter(NOW).from.toISOString()).toBe('2026-09-30T18:30:00.000Z');
  });
});
