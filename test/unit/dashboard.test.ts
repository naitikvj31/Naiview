/** Reputation health (S03): each part from what the business can act on, and parts that can't be measured yet left out. */
import { describe, expect, it } from 'vitest';
import { healthOf, pricesStale } from '../../src/modules/vendors/dashboard';

const NOW = new Date('2026-12-21T06:00:00Z');
const DAY = 86_400_000;
const pulse = (o: Partial<Parameters<typeof healthOf>[0]> = {}) => ({ live: 0, ratingSum: 0, verified: 0, last30: 0, prev30: 0, last90: 0, weeks: Array(12).fill(0), ...o });
const full = {
  tagline: 'CRM for small teams',
  description: 'Leads, deals and follow-ups.',
  pricing: { plans: [{ name: 'Starter', priceCents: 900, unit: 'per user a month', bestFor: 'Small teams', trialDays: 14 }], checkedAt: new Date(NOW.getTime() - 10 * DAY).toISOString() },
  attributes: { features: ['Leads', 'Deals', 'Reports'], integrations: ['Gmail'], founded: 2019, teamSize: '11_50', languages: ['English'], supportHours: '9 to 6' },
};
const part = (h: ReturnType<typeof healthOf>, key: string) => h.parts.find((p) => p.key === key)!;

describe('reputation health', () => {
  it('scores rating, recency, replies, proof and profile', () => {
    const h = healthOf(pulse({ live: 20, ratingSum: 90, verified: 15, last90: 5 }), 80, full, NOW);
    expect(part(h, 'rating').score).toBe(88); // 4.5 of 5
    expect(part(h, 'recent').score).toBe(50);
    expect(part(h, 'recent').hint).toBe('5 in the last 90 days. 10 or more scores 100.');
    expect(part(h, 'replies').score).toBe(80);
    expect(part(h, 'proof').score).toBe(75);
    expect(part(h, 'profile').score).toBe(100);
    expect(part(h, 'profile').hint).toBeNull();
    expect(h.score).toBe(Math.round((88 + 50 + 80 + 75 + 100) / 5));
  });

  it('leaves out what it cannot measure yet, and says when it will show', () => {
    const h = healthOf(pulse({ live: 2, ratingSum: 10 }), null, { ...full, tagline: '', attributes: {} }, NOW);
    expect(part(h, 'rating')).toMatchObject({ score: null, hint: 'Shows after 3 live reviews.' });
    expect(part(h, 'replies')).toMatchObject({ score: null, hint: 'Shows once 3 reviews are 2 days old.' });
    expect(part(h, 'proof').score).toBe(0);
    expect(part(h, 'profile').hint).toBe('Add a tagline, 3 features, integrations and 4 more.');
    const measured = [part(h, 'recent').score!, 0, part(h, 'profile').score!];
    expect(h.score).toBe(Math.round(measured.reduce((a, b) => a + b, 0) / 3));
  });

  it('caps recent reviews at 100 and never lets old prices score full marks', () => {
    const old = { ...full, pricing: { ...full.pricing, checkedAt: new Date(NOW.getTime() - 120 * DAY).toISOString() } };
    expect(pricesStale(old, NOW)).toBe(true);
    expect(pricesStale(full, NOW)).toBe(false);
    expect(pricesStale({ pricing: null }, NOW)).toBe(false);
    const h = healthOf(pulse({ live: 40, ratingSum: 200, last90: 25 }), 100, old, NOW);
    expect(part(h, 'recent').score).toBe(100);
    expect(part(h, 'profile').score).toBe(90);
    expect(part(h, 'profile').hint).toBe('Check your prices: they drop out of search after 90 days.');
  });
});
