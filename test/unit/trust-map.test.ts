/** Trust Map rules (G02, section 9): who qualifies, how places are scaled, zones, quarters and the question form. */
import { describe, expect, it } from 'vitest';
import { checkQuestion, periodLabel, periodOf, placeView, sizeRank, type Tally, tally, zoneOf } from '../../src/modules/discovery/trust-map';

function t(id: string, o: Partial<Tally> & { n: number; avg?: number }): Tally {
  const avg = o.avg ?? 4;
  const verified = o.verified ?? o.n;
  return {
    listingId: id, n: o.n, verified, ratingSum: avg * o.n, weightedSum: avg * o.n, weightTotal: o.n,
    satParts: o.satParts ?? { sum: avg * o.n, count: o.n }, parts: o.parts ?? { support: { sum: avg * o.n, count: o.n } },
    newer: o.newer ?? Math.ceil(o.n / 2), older: o.older ?? Math.floor(o.n / 2), interest: o.interest ?? 0, size: o.size ?? 0,
  };
}

describe('who is on the map', () => {
  it('needs 10 counted reviews and half of them proof-verified; everyone else is listed with the rule they miss', () => {
    const v = placeView([t('a', { n: 12, avg: 4.6 }), t('b', { n: 12, verified: 5 }), t('c', { n: 9 }), t('d', { n: 0 }), t('e', { n: 20, avg: 3.4, verified: 10 })]);
    expect(v.points.map((p) => p.listingId).sort()).toEqual(['a', 'e']);
    expect(v.out).toEqual([
      { listingId: 'b', n: 12, verifiedPct: 42, rule: 'unverified' },
      { listingId: 'c', n: 9, verifiedPct: 100, rule: 'few' },
      { listingId: 'd', n: 0, verifiedPct: 0, rule: 'few' },
    ]);
  });

  it('scales each measure across every reviewed product, so a lone qualifier still has a real place', () => {
    const v = placeView([t('a', { n: 12, avg: 4.8, newer: 10, older: 2 }), t('b', { n: 4, avg: 3.0, newer: 1, older: 3 })]);
    expect(v.points).toHaveLength(1);
    expect(v.points[0]).toMatchObject({ listingId: 'a', sat: 100, pres: 80, n: 12, verifiedPct: 100 });
  });

  it('puts a field of one in the middle', () => {
    const v = placeView([t('a', { n: 10 })]);
    expect(v.points[0]).toMatchObject({ sat: 50, pres: 50 });
  });

  it('weighs presence by volume, growth, buyer interest and company size', () => {
    const v = placeView([t('big', { n: 30, interest: 50, size: 4, newer: 20, older: 10 }), t('small', { n: 10, interest: 0, size: 0, newer: 5, older: 5 })]);
    const [big, small] = ['big', 'small'].map((id) => v.points.find((p) => p.listingId === id)!);
    expect(big!.pres).toBe(100);
    expect(small!.pres).toBe(0);
  });

  it('names the part reviewers rate highest', () => {
    const v = placeView([t('a', { n: 10, parts: { support: { sum: 40, count: 10 }, value: { sum: 47, count: 10 } } })]);
    expect(v.points[0]!.best).toEqual({ part: 'value', avg: 4.7 });
  });

  it('orders the zones leaders first', () => {
    expect(zoneOf(50, 50)).toBe('Proven leaders');
    expect(zoneOf(80, 49)).toBe('Fan favourites');
    expect(zoneOf(49, 80)).toBe('Established names');
    expect(zoneOf(10, 10)).toBe('Ones to watch');
  });
});

describe('counting reviews', () => {
  it('splits the year in two halves, counts proof and keeps only the satisfaction parts in that average', () => {
    const now = new Date('2026-12-21T00:00:00Z');
    const half = new Date(now.getTime() - 182 * 86_400_000);
    const fact = (daysAgo: number, level: number) => ({
      listingId: 'a', rating: 4, verificationLevel: level, trustWeight: 1, companySizeBand: '11_50',
      parts: { ease_of_use: 4, support: 5, value: 0, features: 2, setup: 3 }, publishedAt: new Date(now.getTime() - daysAgo * 86_400_000),
    });
    const [a] = tally(['a'], [fact(10, 2), fact(300, 1), fact(20, 3), { ...fact(5, 2), listingId: 'gone' }], half, new Map([['a', 7]]), new Map([['a', 2]]));
    expect(a).toMatchObject({ n: 3, verified: 2, newer: 2, older: 1, interest: 7, size: 2, satParts: { sum: 27, count: 6 } });
    expect(a!.parts['features']).toEqual({ sum: 6, count: 3 });
    expect(a!.parts['value']).toBeUndefined();
  });

  it('reads the team size a listing states', () => {
    expect(['1-10', '11-50', '51-200', '201-1000', '1000+', '1,200 people', undefined, 'unknown'].map(sizeRank)).toEqual([0, 1, 2, 3, 4, 4, 0, 0]);
  });
});

describe('quarters', () => {
  it('names the quarter in UTC', () => {
    expect(periodOf(new Date('2026-12-21T06:00:00Z'))).toBe('2026-Q4');
    expect(periodOf(new Date('2027-01-01T00:00:00Z'))).toBe('2027-Q1');
    expect(periodOf(new Date('2027-06-30T23:59:59Z'))).toBe('2027-Q2');
    expect(periodLabel('2026-Q4')).toBe('Q4 2026');
  });
});

describe('“Think a position is wrong?”', () => {
  const products = new Set(['patang-crm']);
  it('needs a product from the category, 20 to 500 characters and a work email', () => {
    const r = checkQuestion({ product: 'nope', text: 'too short', email: 'me@gmail.com' }, products);
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.errors).toEqual([
      { field: 'product', message: 'Choose the product.' },
      { field: 'text', message: 'Explain in 20 to 500 characters. You have 9.' },
      { field: 'email', message: 'Use your work email, so we can check who is asking.' },
    ]);
    const bad = checkQuestion({ product: 'patang-crm', text: 'x'.repeat(30), email: 'not an email' }, products);
    expect(!bad.ok && bad.errors).toEqual([{ field: 'email', message: 'Enter your work email, like you@company.com.' }]);
  });

  it('tidies what it keeps', () => {
    expect(checkQuestion({ product: 'patang-crm', text: '  The review count looks low for this quarter.  ', email: ' Asha@Firm.example ' }, products)).toEqual({
      ok: true, product: 'patang-crm', text: 'The review count looks low for this quarter.', email: 'asha@firm.example',
    });
  });
});
