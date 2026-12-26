/** What waits for a second person across the desk (Z05), for the Approvals page and its count in the menu. */
import type { Deps } from '../../platform/deps';
import { awardDraftWaiting } from '../discovery';
import { decisionName, legalRef, legalWaiting } from '../safety';
import { namesOf } from '../staff';
import type { Approval } from './approvals-views';

type Waiting = Omit<Approval, 'by' | 'mine'> & { by: string };

async function waiting(deps: Pick<Deps, 'db'>): Promise<Waiting[]> {
  const [draft, legal] = await Promise.all([awardDraftWaiting(deps.db), legalWaiting(deps.db)]);
  const items: Waiting[] = legal.map((l) => ({
    ref: legalRef(l.number),
    kind: l.what === 'lift' ? 'Show again in India' : 'Legal request',
    what: l.what === 'lift' ? 'The order ended: show the hidden reviews in India again' : `Decided: ${decisionName(l.what)}`,
    by: l.by,
    at: l.at,
    href: `/legal-requests/${l.number}`,
  }));
  if (draft) items.push({ ref: `Awards ${draft.season.label}`, kind: 'Award season', what: `The winners list for ${draft.season.label}`, by: draft.builtBy, at: draft.builtAt, href: '/awards' });
  return items;
}

/** Oldest first: the one that has waited longest is decided first. */
export async function approvalsFor(deps: Deps, me: string): Promise<Approval[]> {
  const items = await waiting(deps);
  const names = await namesOf(deps, items.map((a) => a.by));
  return items
    .map((a) => ({ ...a, by: a.by === me ? 'you' : (names.get(a.by) ?? 'a former colleague'), mine: a.by === me }))
    .sort((a, b) => a.at.getTime() - b.at.getTime());
}

/** For the menu: what this person can approve, without looking up names. */
export async function approvalCount(deps: Pick<Deps, 'db'>, me: string): Promise<number> {
  return (await waiting(deps)).filter((a) => a.by !== me).length;
}
