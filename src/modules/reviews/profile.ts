/** Public reviewer profiles (B07): off by default, and only reviews written under the name the profile shows. */
import type { Deps } from '../../platform/deps';
import { allCategories, listingsByIds } from '../catalog';
import { profileByHandle, profilesOf } from '../identity';
import { type BadgeView, badgesOf } from './badges';
import { liveUnderName, type ReviewRow } from './repo';

/** Enough for a profile page; someone with more sees the newest. */
const PROFILE_MAX = 50;

const profilePath = (handle: string) => `/reviewers/${handle}`;

/**
 * Which review cards link to their writer's profile. Only when the profile is on and the card carries the very name
 * the profile shows, so a review posted anonymously or under another name is never tied to it.
 */
export async function profileLinksFor(deps: Pick<Deps, 'db'>, rows: ReviewRow[]): Promise<Map<string, string>> {
  const profiles = await profilesOf(deps, [...new Set(rows.map((r) => r.authorId))]);
  const out = new Map<string, string>();
  for (const r of rows) {
    const p = profiles.get(r.authorId);
    if (p && p.name === r.displayName) out.set(r.id, profilePath(p.handle));
  }
  return out;
}

interface ProfileItem {
  review: ReviewRow;
  product: { name: string; slug: string };
  category: string;
}

export interface ProfileView {
  name: string;
  since: Date;
  items: ProfileItem[];
  helpful: number;
  categories: number;
  withProof: number;
  badges: BadgeView[];
}

/** `country` is the visitor's: reviews a government order hides there are left out. */
export async function reviewerProfile(deps: Pick<Deps, 'db'>, handle: string, country: string | null): Promise<ProfileView | null> {
  const who = await profileByHandle(deps, handle);
  if (!who) return null;
  const rows = await liveUnderName(deps.db, who.userId, who.name, PROFILE_MAX, country);
  const [listings, cats, badges] = await Promise.all([listingsByIds(deps.db, [...new Set(rows.map((r) => r.listingId))]), allCategories(deps.db), badgesOf(deps.db, who.userId)]);
  const listingOf = new Map(listings.map((l) => [l.id, l]));
  const catName = new Map(cats.map((c) => [c.id, c.name]));
  const items = rows.flatMap((r) => {
    const l = listingOf.get(r.listingId);
    return l ? [{ review: r, product: { name: l.name, slug: l.slug }, category: catName.get(l.primaryCategoryId) ?? '' }] : [];
  });
  return {
    name: who.name,
    since: who.since,
    items,
    helpful: items.reduce((n, i) => n + i.review.helpfulCount, 0),
    categories: new Set(items.map((i) => i.category)).size,
    withProof: items.filter((i) => i.review.verificationLevel >= 2).length,
    badges,
  };
}
