/** Trust engine rules, version "rules-v0" (sections 10 and 36). Pure: signals in, score and decision out. */
import type { TrustStage } from '../../platform/config';

export const MODEL_VERSION = 'rules-v0';

export interface Signals {
  /** Hard rules act before any score. */
  vendorDomainMatch: boolean;
  blocked: boolean;
  /** Behaviour and account. */
  accountAgeMinutes: number;
  disposableEmail: boolean;
  deviceNewToday: boolean;
  otherAccountsOnDeviceReviewedListing7d: number;
  sameNetworkReviewsOfListing7d: number;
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
  R150_BLOCKED: 'This account can’t post reviews right now.',
  R120_NEW_ACCOUNT: 'The account is very new.',
  R130_DISPOSABLE_EMAIL: 'The email address is from a throwaway email service.',
  R204_NEAR_DUPLICATE: 'The text is very similar to another review.',
  R230_INCENTIVE_LANGUAGE: 'The text mentions a reward for writing it.',
  R250_FAST_FORM: 'The form was filled in faster than people usually type.',
  R310_DEVICE_CLUSTER: 'Other accounts on the same device reviewed this product recently.',
  R312_NEW_DEVICE: 'The device was first seen today.',
  R320_LISTING_BURST: 'Several reviews of this product came from the same network recently.',
  R410_RATING_TEXT_MISMATCH: 'The stars and the 0 to 10 answer disagree.',
};

const INCENTIVE = /\b(gift ?cards?|voucher|paid me|got paid|cashback|free (month|months|plan|subscription) for (this|a|my) review|discount for (this|a|my) review|in exchange for (this|a|my) review|amazon (pay|card))\b/i;

export function hasIncentiveLanguage(text: string): boolean {
  return INCENTIVE.test(text);
}

export function scoreSignals(s: Signals, stage: TrustStage): Score {
  const reasons: Reason[] = [];
  const add = (code: string, points: number) => reasons.push({ code, points });

  if (s.vendorDomainMatch) add('R140_VENDOR_DOMAIN_MATCH', 100);
  if (s.blocked) add('R150_BLOCKED', 100);
  const hard = s.vendorDomainMatch || s.blocked;

  if (s.accountAgeMinutes < 60) add('R120_NEW_ACCOUNT', 6);
  if (s.disposableEmail) add('R130_DISPOSABLE_EMAIL', 2);
  if (s.deviceNewToday) add('R312_NEW_DEVICE', 4);
  if (s.otherAccountsOnDeviceReviewedListing7d > 0) add('R310_DEVICE_CLUSTER', s.otherAccountsOnDeviceReviewedListing7d >= 2 ? 22 : 14);
  if (s.sameNetworkReviewsOfListing7d >= 2) add('R320_LISTING_BURST', s.sameNetworkReviewsOfListing7d >= 4 ? 16 : 8);
  if (s.formSeconds !== null && s.formSeconds > 0 && s.totalChars / s.formSeconds > 12) add('R250_FAST_FORM', 8);
  if (s.maxSimilarity >= 0.6) add('R204_NEAR_DUPLICATE', s.maxSimilarity >= 0.85 ? 40 : 25);
  if (s.incentiveLanguage) add('R230_INCENTIVE_LANGUAGE', 15);
  if ((s.rating >= 4 && s.recommend <= 4) || (s.rating <= 2 && s.recommend >= 8)) add('R410_RATING_TEXT_MISMATCH', 5);

  const score = Math.min(100, reasons.reduce((t, r) => t + r.points, 0));

  let decision: Decision;
  if (hard) decision = 'rejected';
  else if (stage === 'launch') decision = 'in_review'; // first 2,000 reviews: a person checks every one
  else if (score <= 20 && s.verificationLevel >= 1) decision = 'published';
  else if (score <= 85) decision = 'in_review';
  else decision = 'rejected';

  return { score, reasons, decision };
}
