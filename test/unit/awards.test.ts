import { describe, expect, it } from 'vitest';
import { type AwardFact, BADGE_CODE, badgeCode, type Entrant, judge, lastCountedDay, lastDayBefore, nextSeason, placesFor, seasonAfter, seasonById, shownUntil } from '../../src/modules/discovery/awards-domain';

const DAY = 86_400_000;
const cutoff = new Date('2026-12-16T00:00:00Z');

function facts(listingId: string, n: number, f: Partial<AwardFact> & { daysBefore?: number } = {}): AwardFact[] {
  return Array.from({ length: n }, (_, i) => ({
    listingId,
    rating: f.rating ?? 5,
    parts: f.parts ?? { support: 5, ease_of_use: 4 },
    recommendScore: f.recommendScore ?? 10,
    level: f.level ?? 2,
    publishedAt: new Date(cutoff.getTime() - (f.daysBefore ?? 10) * DAY - i * 60_000),
    repliedAt: f.repliedAt ?? null,
  }));
}

const entrant = (id: string, more: Partial<Entrant> = {}): Entrant => ({ id, name: id.toUpperCase(), slug: id, categoryId: 'crm', ...more });

describe('award seasons', () => {
  it('counts reviews until the 15th and announces on the 1st of the quarter', () => {
    const s = nextSeason(new Date('2026-12-21T06:00:00Z'));
    expect(s.id).toBe('2027-q1');
    expect(s.label).toBe('Q1 2027');
    expect(s.rulesAt.toISOString()).toBe('2026-12-01T00:00:00.000Z');
    expect(s.cutoff.toISOString()).toBe('2026-12-16T00:00:00.000Z');
    expect(lastCountedDay(s).toISOString().slice(0, 10)).toBe('2026-12-15');
    expect(s.announceAt.toISOString()).toBe('2027-01-01T00:00:00.000Z');
    expect(shownUntil(s).toISOString()).toBe('2028-01-01T00:00:00.000Z');
    expect(lastDayBefore(shownUntil(s)).toISOString().slice(0, 10)).toBe('2027-12-31');
    expect(seasonAfter(s).id).toBe('2027-q2');
    expect(seasonById('2027-q2')!.cutoff.toISOString()).toBe('2027-03-16T00:00:00.000Z');
    expect(seasonById('2027-q5')).toBeNull();
    expect(nextSeason(new Date('2027-01-01T00:00:00Z')).id).toBe('2027-q2');
  });

  it('gives one top-10% place per ten listed products, and at least one', () => {
    expect(placesFor(3)).toBe(1);
    expect(placesFor(62)).toBe(6);
  });

  it('makes six-character badge codes from unmistakable letters', () => {
    const code = badgeCode(new Uint8Array([0, 1, 8, 31, 255, 100]));
    expect(code).toMatch(BADGE_CODE);
    expect(code.slice(2)).not.toMatch(/[IO01]/);
  });
});

describe('who wins', () => {
  const listed = new Map([['crm', 20]]);

  it('Top rated: the best ratings with 50 or more verified reviews, within the places', () => {
    const lines = judge(
      [entrant('a'), entrant('b'), entrant('c'), entrant('d')],
      [...facts('a', 60, { rating: 5 }), ...facts('b', 55, { rating: 4 }), ...facts('c', 70, { rating: 3 }), ...facts('d', 49, { rating: 5 })],
      listed,
      cutoff,
    ).filter((l) => l.kind === 'top_rated');
    expect(lines.find((l) => l.listingId === 'a')).toMatchObject({ result: 'wins', rank: 1, value: 5, count: 60 });
    expect(lines.find((l) => l.listingId === 'b')).toMatchObject({ result: 'wins', rank: 2 });
    expect(lines.find((l) => l.listingId === 'c')).toMatchObject({ result: 'short', rank: 3, note: 'Outside the top 10%' });
    expect(lines.find((l) => l.listingId === 'd')).toMatchObject({ result: 'short', rank: null, note: 'Under 50 reviews' });
  });

  it('only verified reviews before the cut-off count', () => {
    const lines = judge(
      [entrant('a')],
      [...facts('a', 49), ...facts('a', 30, { level: 1 }), ...facts('a', 30, { daysBefore: -2 })],
      listed,
      cutoff,
    );
    expect(lines.find((l) => l.kind === 'top_rated')).toMatchObject({ result: 'short', count: 49 });
  });

  it('a held or barred product keeps its line but never takes a place', () => {
    const removed = new Date('2026-10-01T00:00:00Z');
    const lines = judge(
      [entrant('a', { held: 'Case C-118' }), entrant('b', { barred: removed }), entrant('c')],
      [...facts('a', 60), ...facts('b', 60), ...facts('c', 60, { rating: 4 })],
      listed,
      cutoff,
    ).filter((l) => l.kind === 'top_rated');
    expect(lines.find((l) => l.listingId === 'a')).toMatchObject({ result: 'held', note: 'Case C-118', rank: null });
    expect(lines.find((l) => l.listingId === 'b')).toMatchObject({ result: 'barred', note: removed.toISOString() });
    expect(lines.find((l) => l.listingId === 'c')).toMatchObject({ result: 'wins', rank: 1 });
  });

  it('Customers’ choice needs 100 reviews, a 4.5 rating and 90% who would recommend', () => {
    const lines = judge(
      [entrant('a'), entrant('b'), entrant('c')],
      [...facts('a', 100), ...facts('b', 100, { recommendScore: 8 }), ...facts('c', 99)],
      listed,
      cutoff,
    ).filter((l) => l.kind === 'customers_choice');
    expect(lines.find((l) => l.listingId === 'a')?.result).toBe('wins');
    expect(lines.find((l) => l.listingId === 'b')).toMatchObject({ result: 'short', note: 'Under 90% recommend' });
    expect(lines.find((l) => l.listingId === 'c')).toMatchObject({ result: 'short', note: 'Under 100 reviews' });
  });

  it('Rising star: rating up 0.3 and twice the reviews in the last 6 months', () => {
    const lines = judge(
      [entrant('a'), entrant('b')],
      [...facts('a', 10, { rating: 3, daysBefore: 250 }), ...facts('a', 20, { rating: 4, daysBefore: 20 }), ...facts('b', 10, { rating: 3, daysBefore: 250 }), ...facts('b', 19, { rating: 5, daysBefore: 20 })],
      listed,
      cutoff,
    ).filter((l) => l.kind === 'rising_star');
    expect(lines.find((l) => l.listingId === 'a')).toMatchObject({ result: 'wins', value: 1, count: 20 });
    expect(lines.find((l) => l.listingId === 'b')).toMatchObject({ result: 'short', note: 'Reviews not doubled' });
  });

  it('Best support counts only reviews that rate support', () => {
    const lines = judge([entrant('a')], [...facts('a', 29), ...facts('a', 10, { parts: { support: 0, ease_of_use: 5 } })], listed, cutoff);
    expect(lines.find((l) => l.kind === 'best_support')).toMatchObject({ result: 'short', count: 29 });
    expect(lines.find((l) => l.kind === 'easiest')).toMatchObject({ result: 'wins', count: 39 });
  });

  it('Fast responder: 90% answered within 2 days over the last 90 days', () => {
    const quick = (d: number) => new Date(cutoff.getTime() - d * DAY + DAY);
    const lines = judge(
      [entrant('a'), entrant('b')],
      [...facts('a', 10, { daysBefore: 30, repliedAt: quick(30) }), ...facts('b', 10, { daysBefore: 30, repliedAt: quick(27) })],
      listed,
      cutoff,
    ).filter((l) => l.kind === 'fast_responder');
    expect(lines.find((l) => l.listingId === 'a')).toMatchObject({ result: 'wins', value: 100 });
    expect(lines.find((l) => l.listingId === 'b')).toMatchObject({ result: 'short', value: 0 });
  });

  it('High trust: 80% of 30 or more verified reviews with proof of use', () => {
    const lines = judge([entrant('a'), entrant('b')], [...facts('a', 24, { level: 3 }), ...facts('a', 6), ...facts('b', 23, { level: 3 }), ...facts('b', 7)], listed, cutoff).filter(
      (l) => l.kind === 'high_trust',
    );
    expect(lines.find((l) => l.listingId === 'a')).toMatchObject({ result: 'wins', value: 80 });
    expect(lines.find((l) => l.listingId === 'b')).toMatchObject({ result: 'short', value: 77 });
  });
});
