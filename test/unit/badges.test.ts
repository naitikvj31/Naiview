/** Reviewer badge rules (section 49): what earns each badge, how far the next step is, and the words the email uses. */
import { describe, expect, it } from 'vitest';
import { badgeName, badgeProgress, badgeReason, badgesMet, type ReviewerFacts } from '../../src/modules/reviews/domain';

const facts = (f: Partial<ReviewerFacts> = {}): ReviewerFacts => ({ live: 0, liveWithProof: 0, removed: 0, helpful: 0, categories: [], ...f });
const kinds = (f: ReviewerFacts) => badgesMet(f).map((b) => `${b.badge}${b.level > 1 ? b.level : ''}${b.scope ? `:${b.scope}` : ''}`);
const crm = (withProof: number, helpfulAvg: number, median: number | null) => ({ id: 'crm', name: 'CRM', withProof, helpfulAvg, median });

describe('badgesMet', () => {
  it('needs a live review for anything', () => {
    expect(kinds(facts())).toEqual([]);
    expect(kinds(facts({ live: 1 }))).toEqual(['first_review']);
  });

  it('gives Trusted level 2 at 3 proof reviews and level 3 at 10 live, most with proof; never with one removed', () => {
    expect(kinds(facts({ live: 3, liveWithProof: 2 }))).toEqual(['first_review']);
    expect(kinds(facts({ live: 3, liveWithProof: 3 }))).toEqual(['first_review', 'trusted2']);
    expect(kinds(facts({ live: 10, liveWithProof: 5 }))).toEqual(['first_review', 'trusted2']);
    expect(kinds(facts({ live: 10, liveWithProof: 6 }))).toEqual(['first_review', 'trusted3']);
    expect(kinds(facts({ live: 12, liveWithProof: 12, removed: 1 }))).toEqual(['first_review']);
  });

  it('gives Category expert for 5 proof reviews in one category, above its typical review', () => {
    expect(kinds(facts({ live: 5, liveWithProof: 5, categories: [crm(5, 12, 9)] }))).toContain('category_expert:crm');
    expect(kinds(facts({ live: 5, liveWithProof: 5, categories: [crm(5, 9, 9)] }))).not.toContain('category_expert:crm');
    expect(kinds(facts({ live: 5, liveWithProof: 4, categories: [crm(4, 50, null)] }))).not.toContain('category_expert:crm');
  });

  it('gives Helpful voice at 100 helpful votes', () => {
    expect(kinds(facts({ live: 2, helpful: 99 }))).not.toContain('helpful_voice');
    expect(kinds(facts({ live: 2, helpful: 100 }))).toContain('helpful_voice');
  });
});

describe('badgeProgress', () => {
  it('counts towards the next step of each badge', () => {
    const p = badgeProgress(facts({ live: 4, liveWithProof: 2, helpful: 130, categories: [crm(2, 3, null), { ...crm(4, 1, null), id: 'hr' }] }), 0);
    expect(p.first_review).toEqual({ done: 1, of: 1 });
    expect(p.trusted).toEqual({ done: 2, of: 3 });
    expect(p.category_expert).toEqual({ done: 4, of: 5 });
    expect(p.helpful_voice).toEqual({ done: 100, of: 100 });
  });

  it('points level 2 towards level 3, and says why Trusted waits while a review is removed', () => {
    expect(badgeProgress(facts({ live: 6, liveWithProof: 3 }), 2).trusted).toEqual({ done: 6, of: 10, note: 'For level 3, most of them with proof of use.' });
    expect(badgeProgress(facts({ live: 6, liveWithProof: 3, removed: 1 }), 0).trusted.note).toBe('Not while one of your reviews is removed.');
  });
});

describe('badge words', () => {
  it('names levels and categories, and never says verified', () => {
    expect(badgeName({ badge: 'trusted', scope: '', level: 3 })).toBe('Trusted reviewer, level 3');
    expect(badgeName({ badge: 'category_expert', scope: 'crm', level: 1 }, 'CRM')).toBe('Category expert: CRM');
    for (const b of ['first_review', 'trusted', 'category_expert', 'helpful_voice'] as const) {
      expect(badgeReason({ badge: b, scope: '', level: 2 }, 'CRM')).not.toMatch(/verified/i);
    }
  });
});
