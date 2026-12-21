/** Promises use cases: what a business says its product does, next to what reviewers say. */
import type { Deps } from '../../platform/deps';
import { audit } from '../../platform/store';
import { addPromise, type ListingRow, type NeedRow, needsOf, removePromise } from '../catalog';
import { type NeedAnswers, needCounts, places, rankByNeeds } from '../discovery';

export interface Standing {
  need: NeedRow;
  answers: NeedAnswers | undefined;
  /** Place among the category's products with enough answers, or null without enough answers. */
  rank: number | null;
  ranked: number;
  promised: boolean;
}

/** Where a listing stands on every need of its category. */
export async function standings(deps: Deps, l: ListingRow): Promise<Standing[]> {
  const needs = await needsOf(deps.db, l.primaryCategoryId);
  const [all, counts] = await Promise.all([places(deps.db, l.primaryCategoryId), needCounts(deps.db, l.primaryCategoryId, needs.map((n) => n.id))]);
  return needs.map((need, i) => {
    const ranked = rankByNeeds(all.map((p) => ({ id: p.id, counts: [counts.get(p.id)?.[i]] })), 1);
    const at = ranked.findIndex((r) => r.id === l.id);
    return { need, answers: counts.get(l.id)?.[i], rank: at < 0 ? null : at + 1, ranked: ranked.length, promised: l.promises.includes(need.id) };
  });
}

export type PromiseChange = 'made' | 'withdrawn' | 'full' | 'unknown';

/** Makes or withdraws one promise. Reviewers' answers stay either way. */
export async function changePromise(deps: Deps, l: ListingRow, userId: string, needSlug: string, make: boolean): Promise<PromiseChange> {
  const need = (await needsOf(deps.db, l.primaryCategoryId)).find((n) => n.slug === needSlug);
  if (!need) return 'unknown';
  const already = l.promises.includes(need.id);
  if (already === make) return make ? 'made' : 'withdrawn';
  return deps.db.transaction(async (tx) => {
    const done = make ? await addPromise(tx, l.id, need.id) : await removePromise(tx, l.id, need.id);
    if (!done) return make ? 'full' : 'withdrawn';
    await audit(tx, { actorId: userId, actorKind: 'user', action: make ? 'promise.make' : 'promise.withdraw', target: `listing:${l.id}`, detail: { need: need.slug } }, deps.now());
    return make ? 'made' : 'withdrawn';
  });
}
