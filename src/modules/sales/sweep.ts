/** Hourly: offers whose 14 days are over, contacts due by the deletion rule, then leads nobody touched for two years. */
import type { Deps } from '../../platform/deps';
import { sweepContacts } from './contacts';
import { sweepLeads } from './leads';
import { sweepProposals } from './proposals';

export async function sweepSales(deps: Pick<Deps, 'db' | 'now'>): Promise<Record<string, number>> {
  const now = deps.now();
  return { proposalsEnded: await sweepProposals(deps.db, now), salesContacts: await sweepContacts(deps.db, now), salesLeads: await sweepLeads(deps.db, now) };
}
