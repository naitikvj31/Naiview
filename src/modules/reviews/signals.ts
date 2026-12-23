/** What the trust engine is told about a review, or about an edit to one (sections 10, 53). */
import type { Deps } from '../../platform/deps';
import type { Db } from '../../platform/db/client';
import type { Viewer } from '../../platform/http/context';
import { charCount, isDisposableEmailDomain, jaccard, shingles } from '../../platform/text';
import { type ListingRow, listingsOfVendor } from '../catalog';
import { hasIncentiveLanguage, isBlocked, linkDevice, type NetworkKind, otherAccountsOnDevice, type scoreReview, teamsOnNetwork } from '../trust';
import { isOwnCompany } from './domain';
import * as repo from './repo';

export type Signals = Parameters<typeof scoreReview>[3];

export interface Scored {
  /** The review: an edit is scored against the review it changes, so its own words are never "similar to another review". */
  id: string;
  listing: ListingRow;
  viewer: Viewer;
  words: { title: string; likes: string; dislikes: string; problem: string; rating: number; recommend: number };
  ipPrefixHash: string;
  network: NetworkKind;
  deviceHash: string | null;
  formSeconds: number | null;
  /** Businesses the writer is on the team of, or asking to join, on NaiView. */
  teams: string[];
}

/** True when any of these businesses, other than the product's own, has a product in its category. */
async function anyRival(tx: Db, vendorIds: string[], listing: ListingRow): Promise<boolean> {
  for (const vendorId of vendorIds) {
    if (vendorId === listing.vendorId) continue;
    if ((await listingsOfVendor(tx, vendorId)).some((l) => l.primaryCategoryId === listing.primaryCategoryId)) return true;
  }
  return false;
}

export async function signalsFor(deps: Pick<Deps, 'keys' | 'now'>, tx: Db, r: Scored): Promise<Signals> {
  const now = deps.now();
  const week = new Date(now.getTime() - 7 * 86_400_000);
  let deviceNewToday = false;
  let clusterCount = 0;
  if (r.deviceHash) {
    const firstSeen = await linkDevice(tx, r.deviceHash, r.viewer.id, now);
    deviceNewToday = now.getTime() - firstSeen.getTime() < 86_400_000;
    const others = await otherAccountsOnDevice(tx, r.deviceHash, r.viewer.id, now);
    clusterCount = await repo.countByAuthorsSince(tx, r.listing.id, others, week);
  }
  const sameNetwork = await repo.countByNetworkSince(tx, r.listing.id, r.ipPrefixHash, r.viewer.id, week);
  const networkAuthorsToday = await repo.countNetworkAuthorsSince(tx, r.ipPrefixHash, r.viewer.id, new Date(now.getTime() - 86_400_000));
  const teams = await teamsOnNetwork(tx, r.ipPrefixHash, now);
  const ownTeamNetwork = r.listing.vendorId !== null && teams.includes(r.listing.vendorId);
  const rivalTeamNetwork = await anyRival(tx, teams, r.listing);
  const text = `${r.words.likes}\n${r.words.dislikes}\n${r.words.problem}`;
  const mine = shingles(text);
  let maxSimilarity = 0;
  for (const other of await repo.otherTexts(tx, r.listing.id, r.id)) {
    maxSimilarity = Math.max(maxSimilarity, jaccard(mine, shingles(other)));
    if (maxSimilarity >= 0.85) break;
  }
  const blockHashes = [await deps.keys.hash('user', r.viewer.id), ...(r.deviceHash ? [r.deviceHash] : [])];
  return {
    vendorDomainMatch: isOwnCompany(r.viewer, r.listing),
    ownTeamMember: r.listing.vendorId !== null && r.teams.includes(r.listing.vendorId),
    rivalTeamMember: await anyRival(tx, r.teams, r.listing),
    blocked: await isBlocked(tx, blockHashes, now),
    accountAgeMinutes: (now.getTime() - r.viewer.createdAt.getTime()) / 60_000,
    disposableEmail: isDisposableEmailDomain(r.viewer.emailDomain),
    deviceNewToday,
    otherAccountsOnDeviceReviewedListing7d: clusterCount,
    sameNetworkReviewsOfListing7d: sameNetwork,
    network: r.network,
    ownTeamNetwork,
    rivalTeamNetwork,
    networkAuthorsToday,
    formSeconds: r.formSeconds,
    totalChars: charCount(text) + charCount(r.words.title),
    maxSimilarity,
    rating: r.words.rating,
    recommend: r.words.recommend,
    incentiveLanguage: hasIncentiveLanguage(`${r.words.title}\n${text}`),
    verificationLevel: Math.min(r.viewer.verificationLevel, 1),
  };
}
