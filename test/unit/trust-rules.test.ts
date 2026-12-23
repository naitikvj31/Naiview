/** The Trust rules page (O02) describes the scoring: every rule listed, with the points scoreSignals really adds. */
import { describe, expect, it } from 'vitest';
import { REASON_TEXT, RULES, scoreSignals, type Signals } from '../../src/modules/trust/domain';

const BASE: Signals = {
  vendorDomainMatch: false, ownTeamMember: false, rivalTeamMember: false, blocked: false, accountAgeMinutes: 1000, disposableEmail: false, deviceNewToday: false,
  otherAccountsOnDeviceReviewedListing7d: 0, sameNetworkReviewsOfListing7d: 0, network: 'other', ownTeamNetwork: false,
  rivalTeamNetwork: false, networkAuthorsToday: 0, formSeconds: null, totalChars: 500, maxSimilarity: 0, rating: 4,
  recommend: 8, incentiveLanguage: false, verificationLevel: 1,
};

/** For each rule: signals that just meet it, and (for two-step rules) signals for the higher step and just under. */
const TRIGGERS: Record<string, { low: Partial<Signals>; high?: Partial<Signals>; under?: Partial<Signals> }> = {
  R140_VENDOR_DOMAIN_MATCH: { low: { vendorDomainMatch: true } },
  R142_TEAM_MEMBER: { low: { ownTeamMember: true } },
  R150_BLOCKED: { low: { blocked: true } },
  R120_NEW_ACCOUNT: { low: { accountAgeMinutes: 59 }, under: { accountAgeMinutes: 60 } },
  R130_DISPOSABLE_EMAIL: { low: { disposableEmail: true } },
  R312_NEW_DEVICE: { low: { deviceNewToday: true } },
  R310_DEVICE_CLUSTER: { low: { otherAccountsOnDeviceReviewedListing7d: 1 }, high: { otherAccountsOnDeviceReviewedListing7d: 2 } },
  R320_LISTING_BURST: { low: { sameNetworkReviewsOfListing7d: 2 }, high: { sameNetworkReviewsOfListing7d: 4 }, under: { sameNetworkReviewsOfListing7d: 1 } },
  R322_NETWORK_BURST: { low: { networkAuthorsToday: 5 }, high: { networkAuthorsToday: 10 }, under: { networkAuthorsToday: 4 } },
  R332_TOR: { low: { network: 'tor' } },
  R330_HOSTING_NETWORK: { low: { network: 'hosting' } },
  R342_OWN_TEAM_NETWORK: { low: { ownTeamNetwork: true } },
  R344_RIVAL_TEAM_NETWORK: { low: { rivalTeamNetwork: true, rating: 3, recommend: 5 }, under: { rivalTeamNetwork: true, rating: 4 } },
  R346_RIVAL_TEAM_MEMBER: { low: { rivalTeamMember: true, rating: 3, recommend: 5 }, under: { rivalTeamMember: true, rating: 4 } },
  R250_FAST_FORM: { low: { formSeconds: 10, totalChars: 121 }, under: { formSeconds: 10, totalChars: 120 } },
  R204_NEAR_DUPLICATE: { low: { maxSimilarity: 0.6 }, high: { maxSimilarity: 0.85 }, under: { maxSimilarity: 0.59 } },
  R230_INCENTIVE_LANGUAGE: { low: { incentiveLanguage: true } },
  R410_RATING_TEXT_MISMATCH: { low: { rating: 5, recommend: 4 }, under: { rating: 5, recommend: 5 } },
};

const pointsFor = (code: string, s: Partial<Signals>) => scoreSignals({ ...BASE, ...s }, 'steady').reasons.filter((r) => r.code === code).map((r) => r.points);

describe('trust rules page', () => {
  it('lists every reason code once, each with words for the reviewer', () => {
    expect(RULES.map((r) => r.code).toSorted()).toEqual(Object.keys(REASON_TEXT).toSorted());
    expect(Object.keys(TRIGGERS).toSorted()).toEqual(Object.keys(REASON_TEXT).toSorted());
    expect(scoreSignals(BASE, 'steady').reasons).toEqual([]);
  });

  it('shows the points the scoring adds, at each step, and nothing just under', () => {
    for (const rule of RULES) {
      const t = TRIGGERS[rule.code]!;
      expect(pointsFor(rule.code, t.low), rule.code).toEqual([rule.points[0]]);
      if (rule.points.length > 1) expect(pointsFor(rule.code, t.high!), rule.code).toEqual([rule.points[1]]);
      else expect(t.high, rule.code).toBeUndefined();
      if (t.under) expect(pointsFor(rule.code, t.under), rule.code).toEqual([]);
      if (rule.hard) expect(scoreSignals({ ...BASE, ...t.low }, 'steady').decision).toBe('rejected');
    }
  });
});
