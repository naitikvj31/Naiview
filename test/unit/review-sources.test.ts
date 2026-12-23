/** Review sources (Z07): the split, category bars and the watch list rules. */
import { describe, expect, it } from 'vitest';
import { categorySplits, sourceTiles, sourceWatch, wholeShares } from '../../src/modules/insights/sources';
import { checkSourceFix } from '../../src/modules/reviews';

const row = (listingId: string, source: string, n: number, avg: number, recent = n) => ({ listingId, source, n, sum: Math.round(n * avg), recent });

describe('review sources (Z07)', () => {
  it('flags more than half incentivized, but not exactly half', () => {
    expect(sourceWatch([row('a', 'incentivized', 6, 4), row('a', 'organic', 5, 4)]).map((w) => w.kind)).toEqual(['over']);
    expect(sourceWatch([row('a', 'incentivized', 5, 4), row('a', 'organic', 5, 4)])).toEqual([]);
  });

  it('opens a gating check for incentivized reviews 0.5★ above the rest only over 30 of them', () => {
    const lines = sourceWatch([row('a', 'incentivized', 30, 4.8), row('a', 'organic', 40, 4.2)]);
    expect(lines).toEqual([expect.objectContaining({ kind: 'incentive_gap', gap: 0.6, n: 30 })]);
    expect(sourceWatch([row('a', 'incentivized', 29, 4.8), row('a', 'organic', 40, 4.2)])).toEqual([]);
    expect(sourceWatch([row('a', 'incentivized', 30, 4.6), row('a', 'organic', 40, 4.2)])).toEqual([]);
  });

  it('asks for an invite-list check when invited reviews average more than 1★ above the rest', () => {
    expect(sourceWatch([row('a', 'invited', 30, 4.8), row('a', 'organic', 10, 3.6)])).toEqual([expect.objectContaining({ kind: 'invited_gap', gap: 1.2 })]);
    // Exactly 1★ is the line, not past it; and too few other reviews mean no average to compare.
    expect(sourceWatch([row('a', 'invited', 30, 4.6), row('a', 'organic', 10, 3.6)])).toEqual([]);
    expect(sourceWatch([row('a', 'invited', 30, 5), row('a', 'organic', 4, 1)])).toEqual([]);
  });

  it('notes a business with no organic reviews lately, after 5 others', () => {
    expect(sourceWatch([row('a', 'invited', 9, 4, 5), row('a', 'organic', 3, 4, 0)])).toEqual([expect.objectContaining({ kind: 'quiet', recent: 5 })]);
    expect(sourceWatch([row('a', 'invited', 9, 4, 4), row('a', 'organic', 3, 4, 0)])).toEqual([]);
    expect(sourceWatch([row('a', 'invited', 9, 4, 5), row('a', 'organic', 3, 4, 1)])).toEqual([]);
  });

  it('lists rule breaks before the rest, the worst first', () => {
    const lines = sourceWatch([
      row('quiet', 'invited', 8, 4),
      row('mild', 'incentivized', 6, 4),
      row('mild', 'organic', 4, 4),
      row('bad', 'incentivized', 9, 4),
      row('bad', 'organic', 1, 4),
    ]);
    expect(lines.map((w) => `${w.kind}:${w.listingId}`)).toEqual(['over:bad', 'over:mild', 'quiet:quiet']);
  });

  it('shares and averages every source, with none for a source nobody used', () => {
    const tiles = sourceTiles([
      { source: 'organic', n: 3, sum: 12 },
      { source: 'invited', n: 1, sum: 5 },
    ]);
    expect(tiles).toEqual([
      { source: 'organic', n: 3, share: 0.75, avg: 4 },
      { source: 'invited', n: 1, share: 0.25, avg: 5 },
      { source: 'incentivized', n: 0, share: 0, avg: null },
    ]);
  });

  it('adds listings up by category, the busiest first, and leaves out listings without one', () => {
    const cats = categorySplits(
      [row('a', 'organic', 2, 4), row('b', 'invited', 5, 4), row('c', 'organic', 1, 4), row('x', 'organic', 9, 4)],
      new Map([
        ['a', 'crm'],
        ['b', 'hr'],
        ['c', 'crm'],
      ]),
    );
    expect(cats).toEqual([
      { categoryId: 'hr', n: 5, counts: { organic: 0, invited: 5, incentivized: 0 } },
      { categoryId: 'crm', n: 3, counts: { organic: 3, invited: 0, incentivized: 0 } },
    ]);
  });

  it('rounds shares so they always add up to 100', () => {
    expect(wholeShares({ organic: 1, invited: 1, incentivized: 1 })).toEqual({ organic: 34, invited: 33, incentivized: 33 });
    expect(wholeShares({ organic: 2, invited: 1, incentivized: 0 })).toEqual({ organic: 67, invited: 33, incentivized: 0 });
    expect(wholeShares({ organic: 0, invited: 0, incentivized: 0 })).toEqual({ organic: 0, invited: 0, incentivized: 0 });
  });

  it('takes the review ID as staff see it, and never sets incentivized by hand', () => {
    expect(checkSourceFix({ review: ' R-AB12CD34 ', to: 'invited', reason: 'Reviewer said the business sent them the link.' })).toEqual({
      ok: true,
      value: { publicId: 'ab12cd34', to: 'invited', reason: 'Reviewer said the business sent them the link.' },
    });
    const bad = checkSourceFix({ review: 'R-12', to: 'incentivized', reason: 'too short' });
    expect(bad.ok ? [] : bad.errors.map((e) => e.field)).toEqual(['review', 'to', 'reason']);
  });
});
