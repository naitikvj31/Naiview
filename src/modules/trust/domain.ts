/** Trust engine rules, version "rules-v0" (sections 10 and 36). Pure: signals in, score and decision out. */
import type { TrustStage } from '../../platform/config';

export const MODEL_VERSION = 'rules-v0';

export interface Signals {
  /** Hard rules act before any score. */
  vendorDomainMatch: boolean;
  /** On the business's team on NaiView, or asking to join it. */
  ownTeamMember: boolean;
  blocked: boolean;
  /** Behaviour and account. */
  accountAgeMinutes: number;
  disposableEmail: boolean;
  deviceNewToday: boolean;
  otherAccountsOnDeviceReviewedListing7d: number;
  sameNetworkReviewsOfListing7d: number;
  /** Network checks: what Cloudflare says about the address, and whose teams used the same network. */
  network: NetworkKind;
  ownTeamNetwork: boolean;
  rivalTeamNetwork: boolean;
  /** On the team of another business with a product in the same category. */
  rivalTeamMember: boolean;
  /** Other accounts that reviewed anything from this network in the last 24 hours. */
  networkAuthorsToday: number;
  formSeconds: number | null;
  totalChars: number;
  maxSimilarity: number;
  rating: number;
  recommend: number;
  incentiveLanguage: boolean;
  verificationLevel: number;
}

interface Reason {
  code: string;
  points: number;
}

type Decision = 'published' | 'in_review' | 'rejected';

export interface Score {
  score: number;
  reasons: Reason[];
  decision: Decision;
}

/** Plain-language explanations shown to the reviewer for each reason code. */
export const REASON_TEXT: Record<string, string> = {
  R140_VENDOR_DOMAIN_MATCH: 'Your email is at the same company as the product. People can’t review their own company’s products.',
  R142_TEAM_MEMBER: 'You’re on this business’s team on NaiView. People can’t review their own company’s products.',
  R150_BLOCKED: 'This account can’t post reviews right now.',
  R120_NEW_ACCOUNT: 'The account is very new.',
  R130_DISPOSABLE_EMAIL: 'The email address is from a throwaway email service.',
  R204_NEAR_DUPLICATE: 'The text is very similar to another review.',
  R230_INCENTIVE_LANGUAGE: 'The text mentions a reward for writing it.',
  R250_FAST_FORM: 'The form was filled in faster than people usually type.',
  R310_DEVICE_CLUSTER: 'Other accounts on the same device reviewed this product recently.',
  R312_NEW_DEVICE: 'The device was first seen today.',
  R320_LISTING_BURST: 'Several reviews of this product came from the same network recently.',
  R322_NETWORK_BURST: 'Many accounts sent reviews from the same network today.',
  R330_HOSTING_NETWORK: 'It was sent from a data centre or hosting network, not a home, office or phone.',
  R332_TOR: 'It was sent through Tor, which hides where it came from.',
  R342_OWN_TEAM_NETWORK: 'The business’s own team used the same network recently.',
  R344_RIVAL_TEAM_NETWORK: 'A rival business’s team used the same network recently.',
  R346_RIVAL_TEAM_MEMBER: 'You’re on the team of another business in the same category.',
  R410_RATING_TEXT_MISMATCH: 'The stars and the 0 to 10 answer disagree.',
};

/**
 * After the launch stage: a score up to `publish`, with a confirmed email, goes live; over `reject` is turned down;
 * anything between waits for a person.
 */
export const THRESHOLDS = { publish: 20, reject: 85 } as const;

/** Each rule in words, for the desk's Trust rules page (O02). A test checks the points against scoreSignals. */
export interface RuleInfo {
  code: string;
  when: string;
  /** Points added, lowest first; a second number applies when `more` holds. */
  points: readonly number[];
  more?: string;
  /** Rejects before any score. */
  hard?: boolean;
}

export const RULES: readonly RuleInfo[] = [
  { code: 'R140_VENDOR_DOMAIN_MATCH', when: 'The reviewer’s email is at the company that makes the product', points: [100], hard: true },
  { code: 'R142_TEAM_MEMBER', when: 'The reviewer is on the business’s team on NaiView, or asking to join it', points: [100], hard: true },
  { code: 'R150_BLOCKED', when: 'The account or its device is on the blocklist', points: [100], hard: true },
  { code: 'R120_NEW_ACCOUNT', when: 'The account is under an hour old', points: [6] },
  { code: 'R130_DISPOSABLE_EMAIL', when: 'The email is from a throwaway email service', points: [2] },
  { code: 'R312_NEW_DEVICE', when: 'The device was first seen today', points: [4] },
  { code: 'R310_DEVICE_CLUSTER', when: 'Another account on the same device reviewed this product in the last 7 days', points: [14, 22], more: 'two or more did' },
  { code: 'R320_LISTING_BURST', when: 'Two other reviews of this product came from the same network in the last 7 days', points: [8, 16], more: 'four or more did' },
  { code: 'R322_NETWORK_BURST', when: '5 other accounts reviewed anything from this network in the last 24 hours', points: [22, 30], more: '10 or more did' },
  { code: 'R332_TOR', when: 'It came through Tor', points: [22] },
  { code: 'R330_HOSTING_NETWORK', when: 'It came from a data centre or hosting network', points: [22] },
  { code: 'R342_OWN_TEAM_NETWORK', when: 'The business’s own team used this network in the last 30 days', points: [30] },
  { code: 'R344_RIVAL_TEAM_NETWORK', when: '3 stars or fewer, from a network a rival’s team used in the last 30 days', points: [25] },
  { code: 'R346_RIVAL_TEAM_MEMBER', when: '3 stars or fewer, from someone on the team of another business in the same category', points: [40] },
  { code: 'R250_FAST_FORM', when: 'Over 12 characters a second, across the whole form', points: [8] },
  { code: 'R204_NEAR_DUPLICATE', when: 'The text is 60% like another review', points: [25, 40], more: 'it is 85% alike' },
  { code: 'R230_INCENTIVE_LANGUAGE', when: 'The text mentions a reward for writing it', points: [15] },
  { code: 'R410_RATING_TEXT_MISMATCH', when: '4 or 5 stars but 4 or less out of 10, or 1 or 2 stars but 8 or more', points: [5] },
];

const INCENTIVE = /\b(gift ?cards?|voucher|paid me|got paid|cashback|free (month|months|plan|subscription) for (this|a|my) review|discount for (this|a|my) review|in exchange for (this|a|my) review|amazon (pay|card))\b/i;

export function hasIncentiveLanguage(text: string): boolean {
  return INCENTIVE.test(text);
}

export type NetworkKind = 'tor' | 'hosting' | 'other';

/**
 * Cloud and hosting networks, by AS number: AWS, Google, Microsoft, DigitalOcean, Linode, OVH, Hetzner, Vultr, Contabo,
 * Oracle, Alibaba, Tencent, Scaleway, Leaseweb, M247, Datacamp. People write reviews from homes, offices and phones;
 * scripts and paid VPNs run from these. Cloudflare's own network (WARP) is left out: many people use it as an app.
 */
const HOSTING_ASNS = new Set([16509, 14618, 15169, 396982, 8075, 14061, 63949, 16276, 24940, 20473, 51167, 31898, 45102, 132203, 12876, 60781, 16265, 9009, 60068]);

/** Cloudflare reports Tor as the country "T1". */
export function networkKind(asn: number | null, country: string | null): NetworkKind {
  if (country === 'T1') return 'tor';
  return asn !== null && HOSTING_ASNS.has(asn) ? 'hosting' : 'other';
}

export function scoreSignals(s: Signals, stage: TrustStage): Score {
  const reasons: Reason[] = [];
  const add = (code: string, points: number) => reasons.push({ code, points });

  if (s.vendorDomainMatch) add('R140_VENDOR_DOMAIN_MATCH', 100);
  if (s.ownTeamMember) add('R142_TEAM_MEMBER', 100);
  if (s.blocked) add('R150_BLOCKED', 100);
  const hard = s.vendorDomainMatch || s.ownTeamMember || s.blocked;

  if (s.accountAgeMinutes < 60) add('R120_NEW_ACCOUNT', 6);
  if (s.disposableEmail) add('R130_DISPOSABLE_EMAIL', 2);
  if (s.deviceNewToday) add('R312_NEW_DEVICE', 4);
  if (s.otherAccountsOnDeviceReviewedListing7d > 0) add('R310_DEVICE_CLUSTER', s.otherAccountsOnDeviceReviewedListing7d >= 2 ? 22 : 14);
  if (s.sameNetworkReviewsOfListing7d >= 2) add('R320_LISTING_BURST', s.sameNetworkReviewsOfListing7d >= 4 ? 16 : 8);
  // Network checks: each alone is over the 20 that publishes, so a person looks. None is proof alone, because
  // offices, co-working spaces and mobile networks are shared by many people.
  if (s.networkAuthorsToday >= 5) add('R322_NETWORK_BURST', s.networkAuthorsToday >= 10 ? 30 : 22);
  if (s.network === 'tor') add('R332_TOR', 22);
  else if (s.network === 'hosting') add('R330_HOSTING_NETWORK', 22);
  if (s.ownTeamNetwork) add('R342_OWN_TEAM_NETWORK', 30);
  if (s.rivalTeamNetwork && s.rating <= 3) add('R344_RIVAL_TEAM_NETWORK', 25);
  // A rival's low rating is not proof of anything: a person reads it.
  if (s.rivalTeamMember && s.rating <= 3) add('R346_RIVAL_TEAM_MEMBER', 40);
  if (s.formSeconds !== null && s.formSeconds > 0 && s.totalChars / s.formSeconds > 12) add('R250_FAST_FORM', 8);
  if (s.maxSimilarity >= 0.6) add('R204_NEAR_DUPLICATE', s.maxSimilarity >= 0.85 ? 40 : 25);
  if (s.incentiveLanguage) add('R230_INCENTIVE_LANGUAGE', 15);
  if ((s.rating >= 4 && s.recommend <= 4) || (s.rating <= 2 && s.recommend >= 8)) add('R410_RATING_TEXT_MISMATCH', 5);

  const score = Math.min(100, reasons.reduce((t, r) => t + r.points, 0));

  let decision: Decision;
  if (hard) decision = 'rejected';
  else if (stage === 'launch') decision = 'in_review'; // first 2,000 reviews: a person checks every one
  else if (score <= THRESHOLDS.publish && s.verificationLevel >= 1) decision = 'published';
  else if (score <= THRESHOLDS.reject) decision = 'in_review';
  else decision = 'rejected';

  return { score, reasons, decision };
}
