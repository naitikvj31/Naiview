/** What each API call does. Checks of the key, its limits and the request's shape are already done when these run. */
import type { z } from 'zod';
import type { Deps } from '../../platform/deps';
import { hitLimit } from '../../platform/store';
import { askedLately, AUTO, noteAsked } from '../automations';
import { categoryById, type ListingRow } from '../catalog';
import { cents, CONVERSION_MSG, leadsPage, recordConversion } from '../commerce';
import { statsFor, toRanked } from '../discovery';
import { emailKey, memberZone, recipientOf } from '../identity';
import { checkEmail, cleanFirstName, inviteOne, type InviteRefusal, invitedSince, inviteState } from '../invites';
import { COMPANY_SIZE, findByPublicId, INDUSTRY, isLive, labelOf, proofLine, publishedPage, repliesFor, REVIEWER_ROLES, type ReplyRow, reviewRef, type ReviewRow } from '../reviews';
import { canEditListing, ownerIds, provedDomain, roleFor } from '../vendors';
import type { ENDPOINTS, EndpointId } from './contract';
import { API, type Cursor, type ProblemCode, readCursor, Refusal, writeCursor } from './domain';
import type { Caller } from './keys';

const DAY = 86_400_000;

interface Call {
  deps: Deps;
  caller: Caller;
  /** Where the call came from: a review a court order hides there is left out, as on the page. */
  country: string | null;
  /** The id of whatever this request makes. The same for every try with one Idempotency-Key. */
  id: string;
}
type Input<K extends EndpointId> = {
  params: z.output<(typeof ENDPOINTS)[K]['params']>;
  query: z.output<(typeof ENDPOINTS)[K]['query']>;
  body: (typeof ENDPOINTS)[K]['body'] extends z.ZodType ? z.output<(typeof ENDPOINTS)[K]['body']> : null;
};
export type Handlers = { [K in EndpointId]: (c: Call, input: Input<K>) => Promise<z.input<(typeof ENDPOINTS)[K]['answer']>> };

const iso = (d: Date) => d.toISOString();

/** One of the caller's own products, or 404: nobody learns which ids exist. */
function own(c: Call, id: string): ListingRow {
  const l = c.caller.listings.find((x) => x.id === id.toLowerCase());
  if (!l) throw new Refusal('not_found');
  return l;
}

async function overallOf(deps: Deps, l: ListingRow) {
  const r = toRanked(l, (await statsFor(deps.db, [l.id])).get(l.id));
  return { average: r.avg, count: r.count };
}

function after(cursor: string | undefined): Cursor | undefined {
  if (!cursor) return undefined;
  const c = readCursor(cursor);
  if (!c) throw new Refusal('invalid_fields', { errors: [{ field: 'cursor', message: 'Use next_cursor from the page before, unchanged.' }] });
  return c;
}

function reviewOut(site: string, l: ListingRow, r: ReviewRow, reply: ReplyRow | undefined) {
  return {
    id: reviewRef(r.publicId),
    listing_id: l.id,
    url: `${site}/products/${l.slug}/reviews#r-${r.publicId}`,
    stars: r.rating,
    title: r.title,
    does_well: r.likesText,
    lets_down: r.dislikesText,
    what_changed: r.problemText || null,
    reviewer: { name: r.displayName, role: labelOf(REVIEWER_ROLES, r.reviewerRole), company_size: labelOf(COMPANY_SIZE, r.companySizeBand), industry: labelOf(INDUSTRY, r.industry) },
    proof: r.verificationLevel ? proofLine(r) : 'Not verified',
    source: r.source as 'organic' | 'invited' | 'incentivized',
    published_at: iso(r.publishedAt!),
    edited_at: r.editedAt ? iso(r.editedAt) : null,
    hidden_in: r.withheldIn,
    reply: reply ? { from: reply.vendorName, text: reply.body, published_at: iso(reply.createdAt), edited_at: reply.editedAt ? iso(reply.editedAt) : null } : null,
  };
}

/** The honest display rule in words: what is shown, and the rating from everything. */
function filterLabel(f: { stars: number | null; from: string | null; to: string | null }, overall: { average: number | null; count: number }): string {
  const days = f.from && f.to ? ` from ${f.from} to ${f.to}` : f.from ? ` from ${f.from} on` : f.to ? ` up to ${f.to}` : '';
  const all = overall.average === null ? `Too few reviews for an overall rating (${overall.count}) on NaiView.` : `Overall ${overall.average.toFixed(1)} of 5 from all ${overall.count} reviews on NaiView.`;
  return `Showing ${f.stars ? `${f.stars}-star` : 'all'} reviews${days}. ${all}`;
}

const inviteOut = (id: string, i: { listingId: string; state: 'sent' | 'opened' | 'closed'; sentAt: Date; expiresAt: Date }) => ({ id, listing_id: i.listingId, status: i.state, sent_at: iso(i.sentAt), expires_at: iso(i.expiresAt) });

const REFUSED: Record<InviteRefusal, ProblemCode> = { paused: 'invites_paused', closed: 'collection_closed', plan: 'plan_limit_reached', stopped: 'opted_out', often: 'asked_recently', open: 'invite_already_open' };
/** These say a date; the page's words for the others speak of the page. */
const OWN_WORDS: InviteRefusal[] = ['paused', 'closed', 'plan'];

export const HANDLERS: Handlers = {
  async get_listing(c, { params }) {
    const l = own(c, params.id);
    const [overall, category] = await Promise.all([overallOf(c.deps, l), categoryById(c.deps.db, l.primaryCategoryId)]);
    return { id: l.id, name: l.name, company: l.companyName, url: `${c.deps.config.siteUrl}/products/${l.slug}`, tagline: l.tagline, category: category?.name ?? null, overall };
  },

  async list_reviews(c, { params, query: q }) {
    const l = own(c, params.id);
    if (q.from && q.to && q.from > q.to) throw new Refusal('invalid_fields', { errors: [{ field: 'to', message: 'Use a day that isn’t before from.' }] });
    const cursor = after(q.cursor);
    const [overall, page] = await Promise.all([
      overallOf(c.deps, l),
      publishedPage(c.deps.db, l.id, {
        stars: q.stars,
        from: q.from ? new Date(`${q.from}T00:00:00Z`) : undefined,
        before: q.to ? new Date(Date.parse(`${q.to}T00:00:00Z`) + DAY) : undefined,
        country: c.country,
        after: cursor && { at: cursor.at, publicId: cursor.id },
        limit: q.limit,
      }),
    ]);
    const replies = await repliesFor(c.deps.db, page.items.map((r) => r.id));
    const last = page.items.at(-1);
    const filter = { stars: q.stars ?? null, from: q.from ?? null, to: q.to ?? null };
    return {
      overall,
      filter: { ...filter, label: filterLabel(filter, overall) },
      reviews: page.items.map((r) => reviewOut(c.deps.config.siteUrl, l, r, replies.get(r.id))),
      next_cursor: page.more && last ? writeCursor({ at: last.publishedAt!, id: last.publicId }) : null,
    };
  },

  async get_review(c, { params }) {
    const r = await findByPublicId(c.deps.db, params.id.toLowerCase().replace(/^r-/, ''));
    if (!r || !isLive(r.status) || (r.withheldIn && r.withheldIn === c.country)) throw new Refusal('not_found');
    const l = own(c, r.listingId);
    const [overall, replies] = await Promise.all([overallOf(c.deps, l), repliesFor(c.deps.db, [r.id])]);
    return { overall, review: reviewOut(c.deps.config.siteUrl, l, r, replies.get(r.id)) };
  },

  async list_leads(c, { query: q }) {
    const listingIds = q.listing_id ? [own(c, q.listing_id).id] : c.caller.listings.map((l) => l.id);
    const page = await leadsPage(c.deps, { vendorId: c.caller.key.vendorId, listingIds, status: q.status, after: after(q.cursor), limit: q.limit });
    const last = page.items.at(-1);
    return {
      leads: page.items.map((r) => ({
        id: r.ref,
        listing_id: r.listingId,
        kind: r.kind,
        status: r.status,
        created_at: iso(r.createdAt),
        buyer: r.details && { name: r.details.name, email: r.details.email, company: r.details.company || null, phone: r.details.phone || null, message: r.details.message || null, company_size: r.details.size || null, language: r.details.language || null },
      })),
      next_cursor: page.more && last ? writeCursor({ at: last.createdAt, id: last.publicId }) : null,
    };
  },

  async send_invite(c, { body }) {
    const { deps, caller } = c;
    const l = own(c, body.listing_id);
    const now = deps.now();
    const vendorId = caller.key.vendorId;
    // Cut off after it was sent: this is the same request again.
    const sent = await inviteState(deps.db, vendorId, c.id, now);
    if (sent) return inviteOut(c.id, sent);
    const tries = await hitLimit(deps.db, `api-invites:${vendorId}`, API.inviteTriesPerDay, 86_400, now);
    if (!tries.ok) throw new Refusal('rate_limited', { detail: `Send ${API.inviteTriesPerDay} invites a day at most.`, retryAfterSec: tries.retryAfterSec });
    const name = cleanFirstName(body.first_name);
    const email = checkEmail(body.email, { own: await provedDomain(deps, vendorId), staff: deps.config.staffDomain });
    if (!name.ok || !email.ok) {
      throw new Refusal('invalid_fields', { errors: [...(name.ok ? [] : [{ field: 'first_name', message: name.message }]), ...(email.ok ? [] : [{ field: 'email', message: email.message }])] });
    }
    const emailHash = await emailKey(deps, email.value);
    const since = new Date(now.getTime() - AUTO.askAgainDays * DAY);
    // Sent in the name of whoever made the key while they are still on the team, then the first owner's.
    const madeBy = caller.key.createdBy;
    const role = madeBy ? await roleFor(deps, madeBy, l) : null;
    const by = madeBy && role && canEditListing(role) ? madeBy : (await ownerIds(deps, vendorId))[0]!;
    // A server has no daytime of its own: the reminder follows the zone of the person it is sent for.
    const maker = await recipientOf(deps, by);
    const zone = (maker && (await memberZone(deps, maker.email))) || 'UTC';
    const askedBefore = async () => (await askedLately(deps.db, l.id, emailHash, now)) || (await invitedSince(deps.db, l.id, emailHash, since));
    const res = await inviteOne(
      deps,
      { listing: l, vendorId, by, zone, auto: { linkId: c.id, apiKeyId: caller.key.id, askedBefore, within: (tx) => noteAsked(tx, l.id, emailHash, now) } },
      { row: 0, firstName: name.value, email: email.value },
      body.days,
    );
    if (res.kind === 'refused') throw new Refusal(REFUSED[res.why ?? 'often'], res.why && OWN_WORDS.includes(res.why) ? { detail: res.message } : {});
    return inviteOut(c.id, { listingId: l.id, state: 'sent', sentAt: now, expiresAt: new Date(now.getTime() + body.days * DAY) });
  },

  async get_invite(c, { params }) {
    const i = await inviteState(c.deps.db, c.caller.key.vendorId, params.id, c.deps.now());
    if (!i) throw new Refusal('not_found');
    own(c, i.listingId);
    return inviteOut(params.id.toLowerCase(), i);
  },

  async post_conversion(c, { body }) {
    const res = await recordConversion(c.deps, {
      listingIds: c.caller.listings.map((l) => l.id),
      apiKeyId: c.caller.key.id,
      input: { clickId: body.click_id, event: body.event, valueCents: body.value_usd === undefined ? null : cents(body.value_usd), occurred: { at: new Date(body.occurred_at), dayOnly: false } },
    });
    if (res.kind === 'missing') throw new Refusal('not_found', { detail: CONVERSION_MSG.unknown });
    if (res.kind === 'expired') throw new Refusal('click_expired');
    if (res.kind === 'invalid') throw new Refusal('invalid_fields', { errors: [{ field: 'occurred_at', message: res.message }] });
    return { id: res.id, listing_id: res.listingId, event: body.event, counted: res.kind === 'counted' };
  },
};
