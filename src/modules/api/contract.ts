/**
 * What the API takes and gives, once: the routes check requests against these, the developer page prints them, and the
 * OpenAPI file is made from them.
 */
import { z } from 'zod';
import { CLICK_ID, CONVERSION_EVENTS, CONVERSION_MSG, CONVERSION, cents, LEAD_KINDS, LEAD_STATUSES } from '../commerce';
import { INVITE, INVITE_MSG } from '../invites';
import { API, type ProblemCode } from './domain';
import type { Scope } from './tables';

const ID = 'Use an id as the API or your API keys page gives it.';
const id = z.guid({ error: ID });
const listingId = id.meta({ description: 'The listing’s id, from your API keys page.' });
/** R-1A2B3C4D as pages show it, or without the R-. */
const reviewId = z.string().regex(/^(R-)?[0-9a-z]{8}$/i, { error: 'Use a review id like R-04EZJAZR.' });
const moment = z.iso.datetime({ offset: true });
const limit = z.coerce.number({ error: `Use 1 to ${API.pageMax}.` }).int({ error: `Use 1 to ${API.pageMax}.` }).min(1, { error: `Use 1 to ${API.pageMax}.` }).max(API.pageMax, { error: `Use 1 to ${API.pageMax}.` }).default(API.pageDefault).meta({ description: 'How many to give, 20 unless you say.' });
const cursor = z.string().max(80, { error: 'Use next_cursor from the page before, unchanged.' }).optional().meta({ description: 'next_cursor from the page before.' });
const nextCursor = z.string().nullable().meta({ description: 'Send it as cursor for the next page. Null on the last one.' });
const day = (words: string) => z.iso.date({ error: 'Use a date like 2026-12-01.' }).optional().meta({ description: words });
const stars = 'Use a whole number from 1 to 5.';

const rating = z.object({
  average: z.number().nullable().meta({ description: 'Average stars to one decimal, or null under 3 reviews.' }),
  count: z.number().int().meta({ description: 'All published reviews.' }),
});

const review = z.object({
  id: z.string(),
  listing_id: z.string(),
  url: z.string(),
  stars: z.number().int(),
  title: z.string(),
  does_well: z.string(),
  lets_down: z.string(),
  what_changed: z.string().nullable(),
  reviewer: z.object({ name: z.string().meta({ description: 'As the reviewer chose to show it.' }), role: z.string().nullable(), company_size: z.string().nullable(), industry: z.string().nullable() }),
  proof: z.string().meta({ description: 'What we checked, in the words the page shows.' }),
  source: z.enum(['organic', 'invited', 'incentivized']).meta({ description: 'Show it with the review when it isn’t organic.' }),
  published_at: moment,
  edited_at: moment.nullable(),
  hidden_in: z.string().nullable().meta({ description: 'A country where a government order hides this review. Don’t show it there.' }),
  reply: z.object({ from: z.string(), text: z.string(), published_at: moment, edited_at: moment.nullable() }).nullable(),
});

const lead = z.object({
  id: z.string(),
  listing_id: z.string(),
  kind: z.enum(LEAD_KINDS),
  status: z.enum(LEAD_STATUSES),
  created_at: moment,
  buyer: z
    .object({ name: z.string(), email: z.string(), company: z.string().nullable(), phone: z.string().nullable(), message: z.string().nullable(), company_size: z.string().nullable(), language: z.string().nullable() })
    .nullable()
    .meta({ description: 'Null once the buyer took the request back or a year passed. Delete your copy then too.' }),
});

const invite = z.object({
  id: z.string(),
  listing_id: z.string(),
  status: z.enum(['sent', 'opened', 'closed']).meta({ description: 'Closed: the link was used, cancelled or ran out. We don’t say which, so no review leads back to a customer.' }),
  sent_at: moment,
  expires_at: moment,
});

export interface Endpoint {
  method: 'get' | 'post';
  path: string;
  scope: Scope;
  title: string;
  about: string;
  /** Every part of the address; unknown query fields are refused, so a misspelt filter never goes unnoticed. */
  params: z.ZodObject;
  query: z.ZodObject;
  body: z.ZodObject | null;
  /** The status of a good answer, and its body. */
  status: 200 | 201;
  answer: z.ZodObject;
  problems: readonly ProblemCode[];
  /** Values for the examples, all fictional. */
  example: { path: string; body?: Record<string, unknown>; answer: Record<string, unknown> };
}

const EX = {
  listing: '0193e4a0-1c00-7000-8000-00000000a001',
  invite: '0193f2b4-6d10-7a41-9c52-3f0e8a7d1b20',
  conversion: '0193f2b7-02c8-7f13-8a66-51d2c94e7a08',
};

const exampleReview = {
  id: 'R-04EZJAZR',
  listing_id: EX.listing,
  url: 'https://naiview.com/products/ledgerleaf/reviews#r-04ezjazr',
  stars: 4,
  title: 'Quick to file',
  does_well: 'Returns take half the time they used to.',
  lets_down: 'Reports are slow to load at the end of a month.',
  what_changed: null,
  reviewer: { name: 'Aarav S.', role: 'Manager', company_size: '11–50 people', industry: 'Retail' },
  proof: 'Email confirmed',
  source: 'invited',
  published_at: '2026-12-12T09:30:00.000Z',
  edited_at: null,
  hidden_in: null,
  reply: { from: 'LedgerLeaf', text: 'Thanks, Aarav. Faster reports are on the way.', published_at: '2026-12-13T06:00:00.000Z', edited_at: null },
};

export const ENDPOINTS = {
  get_listing: {
    method: 'get',
    path: '/v1/listings/{id}',
    scope: 'listings:read',
    title: 'Get a listing',
    about: 'One of your products, with its overall rating.',
    params: z.object({ id: listingId }),
    query: z.strictObject({}),
    body: null,
    status: 200,
    answer: z.object({ id: z.string(), name: z.string(), company: z.string(), url: z.string(), tagline: z.string(), category: z.string().nullable(), overall: rating }),
    problems: [],
    example: {
      path: `/v1/listings/${EX.listing}`,
      answer: { id: EX.listing, name: 'LedgerLeaf', company: 'LedgerLeaf', url: 'https://naiview.com/products/ledgerleaf', tagline: 'Accounts and returns for small shops', category: 'Accounting software', overall: { average: 4.3, count: 27 } },
    },
  },
  list_reviews: {
    method: 'get',
    path: '/v1/listings/{id}/reviews',
    scope: 'reviews:read',
    title: 'List a listing’s reviews',
    about: 'Published reviews, newest first. Every answer has the overall rating from all reviews and the filter you used. When you show a filtered list, show both beside it.',
    params: z.object({ id: listingId }),
    query: z.strictObject({
      stars: z.coerce.number({ error: stars }).int({ error: stars }).min(1, { error: stars }).max(5, { error: stars }).optional().meta({ description: 'Only reviews with this many stars.' }),
      from: day('Published on this day or later (UTC).'),
      to: day('Published on this day or earlier (UTC).'),
      limit,
      cursor,
    }),
    body: null,
    status: 200,
    answer: z.object({
      overall: rating,
      filter: z.object({ stars: z.number().int().nullable(), from: z.string().nullable(), to: z.string().nullable(), label: z.string().meta({ description: 'The filter and the overall rating in words, ready to show.' }) }),
      reviews: z.array(review),
      next_cursor: nextCursor,
    }),
    problems: [],
    example: {
      path: `/v1/listings/${EX.listing}/reviews?stars=4&limit=1`,
      answer: {
        overall: { average: 4.3, count: 27 },
        filter: { stars: 4, from: null, to: null, label: 'Showing 4-star reviews. Overall 4.3 of 5 from all 27 reviews on NaiView.' },
        reviews: [exampleReview],
        next_cursor: 'MTc5NzA2NzgwMDAwMC4wNGV6amF6cg',
      },
    },
  },
  get_review: {
    method: 'get',
    path: '/v1/reviews/{id}',
    scope: 'reviews:read',
    title: 'Get a review',
    about: 'One published review of your product, with your reply. A review that comes down answers 404, so take it off your site too.',
    params: z.object({ id: reviewId }),
    query: z.strictObject({}),
    body: null,
    status: 200,
    answer: z.object({ overall: rating, review }),
    problems: [],
    example: { path: '/v1/reviews/R-04EZJAZR', answer: { overall: { average: 4.3, count: 27 }, review: exampleReview } },
  },
  list_leads: {
    method: 'get',
    path: '/v1/leads',
    scope: 'leads:read',
    title: 'List leads',
    about: 'Buyers who asked you for a demo or a pricing call, newest first. They agreed to share their details for that request only, so don’t add them to a mailing list.',
    params: z.object({}),
    query: z.strictObject({ listing_id: listingId.optional(), status: z.enum(LEAD_STATUSES, { error: `Use ${LEAD_STATUSES.join(', ')}.` }).optional().meta({ description: 'Only leads with this status.' }), limit, cursor }),
    body: null,
    status: 200,
    answer: z.object({ leads: z.array(lead), next_cursor: nextCursor }),
    problems: [],
    example: {
      path: '/v1/leads?status=new&limit=1',
      answer: {
        leads: [{ id: 'L-7KQ2M9', listing_id: EX.listing, kind: 'demo', status: 'new', created_at: '2026-12-20T08:15:00.000Z', buyer: { name: 'Meera Nair', email: 'meera@buyer.example', company: 'Clay & Co', phone: null, message: 'Can it handle two shops?', company_size: '11-50', language: 'English' } }],
        next_cursor: null,
      },
    },
  },
  send_invite: {
    method: 'post',
    path: '/v1/invites',
    scope: 'invites:write',
    title: 'Send a review invite',
    about: `Emails one customer a link to review your product, with the message saved on your invites page. Invite every customer who agreed to your emails, not only happy ones, and never offer anything for a review. Each invite counts toward your plan’s invites for the month.`,
    params: z.object({}),
    query: z.strictObject({}),
    body: z.strictObject({
      listing_id: listingId,
      first_name: z.string({ error: INVITE_MSG.nameEmpty }).max(100, { error: INVITE_MSG.nameBad }).meta({ description: 'Letters only, 40 characters at most.' }),
      email: z.string({ error: INVITE_MSG.emailEmpty }).max(320, { error: INVITE_MSG.emailBad }).meta({ description: 'The customer’s email. We keep it encrypted, and delete it 30 days after the invite ends.' }),
      consent: z.literal(true, { error: INVITE_MSG.consent }).meta({ description: 'True only if this person bought or used the product and agreed to hear from you.' }),
      days: z.number({ error: INVITE_MSG.days }).int({ error: INVITE_MSG.days }).min(1, { error: INVITE_MSG.days }).max(INVITE.daysMax, { error: INVITE_MSG.days }).default(INVITE.daysMax).meta({ description: 'How many days the link works.' }),
    }),
    status: 201,
    answer: invite,
    problems: ['invites_paused', 'collection_closed', 'plan_limit_reached', 'invite_already_open', 'asked_recently', 'opted_out'],
    example: {
      path: '/v1/invites',
      body: { listing_id: EX.listing, first_name: 'Riya', email: 'riya@customer.example', consent: true },
      answer: { id: EX.invite, listing_id: EX.listing, status: 'sent', sent_at: '2026-12-21T06:00:00.000Z', expires_at: '2027-01-20T06:00:00.000Z' },
    },
  },
  get_invite: {
    method: 'get',
    path: '/v1/invites/{id}',
    scope: 'invites:write',
    title: 'Get an invite’s status',
    about: 'How far an invite got. It never says who wrote a review, or whether this customer did.',
    params: z.object({ id }),
    query: z.strictObject({}),
    body: null,
    status: 200,
    answer: invite,
    problems: [],
    example: { path: `/v1/invites/${EX.invite}`, answer: { id: EX.invite, listing_id: EX.listing, status: 'opened', sent_at: '2026-12-21T06:00:00.000Z', expires_at: '2027-01-20T06:00:00.000Z' } },
  },
  post_conversion: {
    method: 'post',
    path: '/v1/conversions',
    scope: 'conversions:write',
    title: 'Report a conversion',
    about: `Tells us what a visit from NaiView led to, for your Visits report. Keep the nv_click value from the address the buyer arrived on; it works for ${CONVERSION.clickDays} days. Each click and event counts once.`,
    params: z.object({}),
    query: z.strictObject({}),
    body: z.strictObject({
      click_id: z.string({ error: CONVERSION_MSG.click }).regex(CLICK_ID, { error: CONVERSION_MSG.click }).meta({ description: 'The nv_click value.' }),
      event: z.enum(CONVERSION_EVENTS, { error: CONVERSION_MSG.event }),
      value_usd: z.number({ error: CONVERSION_MSG.value }).min(0, { error: CONVERSION_MSG.value }).max(CONVERSION.valueMaxCents / 100, { error: CONVERSION_MSG.value }).refine((v) => cents(v) !== null, { error: CONVERSION_MSG.value }).optional().meta({ description: 'What it was worth in US dollars, with 2 decimals at most.' }),
      occurred_at: z.iso.datetime({ offset: true, error: CONVERSION_MSG.time }).meta({ description: 'When it happened, with a time zone.' }),
    }),
    status: 201,
    answer: z.object({ id: z.string(), listing_id: z.string(), event: z.enum(CONVERSION_EVENTS), counted: z.boolean().meta({ description: 'False when this click and event were counted before.' }) }),
    problems: ['click_expired', 'personal_data_not_allowed'],
    example: {
      path: '/v1/conversions',
      body: { click_id: 'c_7KQ2M9XA', event: 'paid', value_usd: 200, occurred_at: '2026-12-20T10:30:00Z' },
      answer: { id: EX.conversion, listing_id: EX.listing, event: 'paid', counted: true },
    },
  },
} as const satisfies Record<string, Endpoint>;
export type EndpointId = keyof typeof ENDPOINTS;

/** Errors any call can get, then the ones a call with a body adds. */
const ALWAYS: ProblemCode[] = ['missing_key', 'invalid_key', 'missing_scope', 'not_found', 'invalid_fields', 'rate_limited', 'too_many_bad_keys', 'server_error'];
const WITH_BODY: ProblemCode[] = ['invalid_json', 'idempotency_key_required', 'request_in_progress', 'body_too_large', 'unsupported_media_type', 'idempotency_key_reused'];
export const problemsOf = (e: Endpoint): ProblemCode[] => [...ALWAYS, ...(e.body ? WITH_BODY : []), ...e.problems];

/** get_listing → get-listing, its place on the developer page. */
export const anchorOf = (id: string): string => id.replace(/_/g, '-');
