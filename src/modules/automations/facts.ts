/** What an automation may say when it runs, read fresh each time. Only what is public or already shown to that business. */
import type { Deps } from '../../platform/deps';
import { num, publicDate } from '../../platform/text';
import { type ListingRow, needsOf } from '../catalog';
import { leadSummary } from '../commerce';
import { AWARDS, promiseState, seasonWins, statsFor } from '../discovery';
import { newReviewFacts, repliesFor, replyCounts, weekFacts } from '../reviews';
import type { orders, runs } from './tables';

export interface Facts {
  /** The webhook event's name. */
  type: string;
  headline: string;
  rows: [string, string][];
  button: string;
  path: string;
  data: Record<string, unknown>;
}
export type Read = Facts | { skip: string };

type Run = typeof runs.$inferSelect;
type Order = typeof orders.$inferSelect;

const DAY = 86_400_000;
const OUTCOME: Record<string, string> = { kept: 'The review stays', changed: 'The reviewer was asked to change it', removed: 'The review was removed', put_back: 'The review is back' };
const GONE = 'The review isn’t live now.';

export async function factsFor(deps: Deps, run: Run, listing: ListingRow, order: Order | undefined): Promise<Read> {
  const base = `/business/listings/${listing.slug}`;
  const s = run.subject;
  const { trigger, setting } = run.spec;

  if (trigger === 'review' || trigger === 'waiting') {
    const r = s.reviewId ? await newReviewFacts(deps.db, s.reviewId) : undefined;
    if (!r || r.listingId !== listing.id) return { skip: GONE };
    if (setting.stars && !setting.stars.includes(r.stars)) return { skip: 'The review’s stars changed.' };
    if (trigger === 'waiting' && (await repliesFor(deps.db, [s.reviewId!])).size) return { skip: 'The review has a reply now.' };
    const days = setting.days ?? 0;
    return {
      type: trigger === 'review' ? 'review.published' : 'review.waiting',
      headline: trigger === 'review' ? `A new review of ${listing.name}` : `A review of ${listing.name} has waited ${days} ${days === 1 ? 'day' : 'days'} for a reply`,
      rows: [['Stars', `${r.stars} of 5`], ['Title', r.title], ['Review', r.excerpt], ['From', r.by]],
      button: 'Reply to this review',
      path: `${base}/reviews/${r.publicId}/reply`,
      data: { review: { id: r.publicId, stars: r.stars, title: r.title, excerpt: r.excerpt, by: r.by }, ...(trigger === 'waiting' ? { days_waiting: days } : {}) },
    };
  }

  if (trigger === 'decided') {
    const what = s.decision === 'appeal' ? 'An appeal' : 'Your removal request';
    const outcome = s.outcome ?? 'kept';
    return {
      type: 'decision.made',
      headline: `${what} about review ${s.ref} is decided`,
      rows: [['Decision', OUTCOME[outcome]!], ['Product', listing.name]],
      button: 'See your reviews',
      path: `${base}/reviews`,
      data: { decision: { about: s.decision, review_id: s.ref, outcome } },
    };
  }

  if (trigger === 'earned' && s.award) {
    const win = (await seasonWins(deps.db, s.seasonId ?? '')).find((w) => w.code === s.award && w.listingId === listing.id);
    if (!win) return { skip: 'The award was taken back.' };
    const award = `${AWARDS[win.kind].name} in ${win.category}, ${win.season.label}`;
    return {
      type: 'award.earned',
      headline: `${listing.name} earned an award`,
      rows: [['Award', award], ['Based on', `${num(win.count)} verified reviews`]],
      button: 'See your badges',
      path: `${base}/badges`,
      data: { award: { name: AWARDS[win.kind].name, category: win.category, season: win.season.label, reviews: win.count } },
    };
  }

  if (trigger === 'earned') {
    const [needs, stats] = await Promise.all([needsOf(deps.db, listing.primaryCategoryId), statsFor(deps.db, [listing.id])]);
    const need = needs.find((n) => n.id === s.needId);
    const answers = need && stats.get(listing.id)?.needs?.[need.id];
    if (!need || !answers || !listing.promises.includes(need.id) || promiseState(answers) !== 'kept') return { skip: 'The promise doesn’t show as kept now.' };
    return {
      type: 'promise.kept',
      headline: `Reviewers say ${listing.name} keeps a promise`,
      rows: [['Promise', need.name], ['Based on', `${num(answers.yes)} of ${num(answers.total)} reviewers saying it works`]],
      button: 'See your promises',
      path: `${base}/promises`,
      data: { promise: { name: need.name, yes: answers.yes, answers: answers.total } },
    };
  }

  if (trigger === 'request') {
    const l = s.leadId ? await leadSummary(deps.db, s.leadId) : null;
    if (!l || l.listingId !== listing.id) return { skip: 'The request isn’t there now.' };
    if (l.withdrawn) return { skip: 'The buyer took the request back.' };
    return {
      type: 'request.created',
      headline: `A buyer asked about ${listing.name}`,
      rows: [['They asked for', l.kind], ['Request', l.ref]],
      button: 'Open the request',
      path: `${base}/leads/${l.publicId}`,
      data: { request: { id: l.ref, kind: l.kind } },
    };
  }

  if (trigger === 'weekly') {
    const to = run.createdAt;
    const from = new Date(to.getTime() - 7 * DAY);
    const [w, replies] = await Promise.all([weekFacts(deps.db, listing.id, from, to), replyCounts(deps.db, listing.id)]);
    const rating = w.live ? Math.round((w.ratingSum / w.live) * 10) / 10 : null;
    return {
      type: 'week.summary',
      headline: `The week for ${listing.name}`,
      rows: [['New reviews', num(w.fresh)], ['Reviews in all', num(w.live)], ['Average rating', rating === null ? 'No reviews yet' : `${rating.toFixed(1)} of 5`], ['Waiting for a reply', num(replies.needs)]],
      button: 'See your reviews',
      path: `${base}/reviews`,
      data: { week: { from: from.toISOString(), to: to.toISOString(), new_reviews: w.fresh, reviews: w.live, average_rating: rating, waiting_for_reply: replies.needs } },
    };
  }

  if (!order) return { skip: 'The order’s details were deleted.' };
  const ref = await deps.keys.decrypt(order.refEnc);
  const f = order.facts;
  const rows: [string, string][] = [['Order', ref], ['Told us on', publicDate(order.receivedAt)]];
  if (f.value !== undefined) rows.push(['Value', `${f.currency} ${num(f.value)}`]);
  if (f.product) rows.push(['Item', f.product]);
  if (f.country) rows.push(['Country', f.country]);
  return {
    type: 'order.delivered',
    headline: `An order from ${listing.companyName} was delivered`,
    rows,
    button: 'Open the run log',
    path: `${base}/automations/log/${run.id}`,
    data: { order: { id: ref, ...f } },
  };
}
