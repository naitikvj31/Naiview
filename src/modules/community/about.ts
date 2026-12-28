/** What a question is about: one product, or a category. And who may post there: a business never speaks unnamed about its own field. */
import type { Db } from '../../platform/db/client';
import type { Deps } from '../../platform/deps';
import type { Viewer } from '../../platform/http/context';
import { type CategoryRow, categoryById, isPublicListing, listedAt, type ListingRow, listingById, listingsOfVendor } from '../catalog';
import { communityPath, companyLine, standingLine, topicPath } from './domain';
import type { AnswerRow, QuestionRow } from './repo';

export interface About {
  /** "Patang CRM", or "accounting software". */
  name: string;
  /** The question's page, and the list it is on. */
  path: string;
  list: string;
  listing: ListingRow | null;
  category: CategoryRow | null;
}

export const questionPath = (slug: string, publicId: string) => `/products/${slug}/questions/${publicId}`;

const aboutListing = (l: ListingRow, publicId: string): About => ({ name: l.name, path: questionPath(l.slug, publicId), list: `/products/${l.slug}/questions`, listing: l, category: null });

/** Null when its listing or category is gone. */
export async function aboutOf(db: Db, q: Pick<QuestionRow, 'listingId' | 'categoryId' | 'publicId' | 'body'>): Promise<About | null> {
  if (q.listingId) {
    const l = await listingById(db, q.listingId);
    return l ? aboutListing(l, q.publicId) : null;
  }
  const category = q.categoryId ? await categoryById(db, q.categoryId) : undefined;
  return category ? { name: category.listName, path: communityPath(q), list: topicPath(category.slug), listing: null, category } : null;
}

/**
 * The line beside an answer's writer. `reviewed`: they have a live review of the question's product, which stays unsaid
 * beside a hidden name: it would narrow down who wrote it.
 */
export function answerLine(a: Pick<AnswerRow, 'vendorId' | 'company' | 'anonymous'>, about: Pick<About, 'listing'>, reviewed: boolean): string | null {
  const l = about.listing;
  if (!l) return companyLine(a);
  return standingLine({ fromBusiness: !!a.vendorId && a.vendorId === l.vendorId, reviewed: reviewed && !a.anonymous }, { company: l.companyName, product: l.name });
}

export interface CommunityFeeds {
  /** Businesses a person is on the team of, or asking to join. */
  teams: (deps: Deps, userId: string) => Promise<string[]>;
  /** Whether the person answers for the listing's business: an active owner, admin or editor. */
  speaksFor: (deps: Deps, userId: string, listing: ListingRow) => Promise<boolean>;
}

/** What the person may do on a category's questions. */
export type TopicStanding =
  | { kind: 'staff' }
  /** Answers for a business with a product in the category. */
  | { kind: 'business'; vendorId: string; company: string }
  /** At a business with a product in the category, without a role that answers for it. */
  | { kind: 'insider'; company: string }
  /** `company`: where they work, when it has a product elsewhere on NaiView. `own`: products that are theirs, or that they ask to run. */
  | { kind: 'member'; company: string | null; own: string[] };

/** "mail.patangcrm.example" is at patangcrm.example too, as hostBelongsTo reads it. */
const domainsOf = (host: string): string[] => {
  const parts = host.toLowerCase().split('.');
  return parts.slice(0, -1).map((_, i) => parts.slice(i).join('.'));
};

/** The person's own products: their teams' listings, and those at their email's domain. */
export async function ownListings(deps: Deps, feeds: CommunityFeeds, v: Pick<Viewer, 'id' | 'emailDomain'>): Promise<{ team: ListingRow[]; domain: ListingRow[] }> {
  const [teams, domain] = await Promise.all([feeds.teams(deps, v.id), Promise.all(domainsOf(v.emailDomain).map((d) => listedAt(deps.db, d)))]);
  const team = (await Promise.all(teams.map((id) => listingsOfVendor(deps.db, id)))).flat();
  return { team, domain: domain.flat() };
}

export async function topicStanding(deps: Deps, feeds: CommunityFeeds, v: Viewer, categoryId: string): Promise<TopicStanding> {
  if (v.kind !== 'member') return { kind: 'staff' };
  const { team, domain } = await ownListings(deps, feeds, v);
  const speaks = async (l: ListingRow) => feeds.speaksFor(deps, v.id, l);
  const here = team.filter((l) => l.primaryCategoryId === categoryId);
  for (const l of here) if (l.vendorId && isPublicListing(l) && (await speaks(l))) return { kind: 'business', vendorId: l.vendorId, company: l.companyName };
  const near = here[0] ?? domain.find((l) => l.primaryCategoryId === categoryId);
  if (near) return { kind: 'insider', company: near.companyName };
  // Someone only asking to join a team doesn't get its name beside theirs.
  let company = domain[0]?.companyName ?? null;
  for (const l of team) company ??= (await speaks(l)) ? l.companyName : null;
  return { kind: 'member', company, own: [...team, ...domain].map((l) => l.id) };
}
