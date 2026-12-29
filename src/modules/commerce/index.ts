import type { Db } from '../../platform/db/client';
import type { Deps } from '../../platform/deps';
import { emit } from '../../platform/store';
import { demoMailHandlers } from './demo-mail';
import { remindDemos } from './demos';
import { interestHandlers } from './interest';
import { passLeads } from './lead-rules';
import { leadMailHandlers } from './leads';
import { leadTeamHandlers } from './lead-team';

export { commerceRoutes } from './routes';
export { buyerActivity, interestSince, visitLinks } from './service';

export const leadEmailHandlers = { ...leadMailHandlers, ...leadTeamHandlers, ...demoMailHandlers, ...interestHandlers };
export { eraseLeadsOf, leadsExport, leadSummary, requestsOpen, sweepLeads } from './leads';
export { returnLeadsOf } from './lead-team';
export { hostingExport } from './demos';
export { sweepDemoSlots } from './demo-store';
export { forgetInterest, interestExport, sweepInterest } from './interest';

/** Every 5 minutes: demo reminders, and requests nobody answered. Their emails wait in the outbox, saved with the change. */
export async function runDemoClock(deps: Pick<Deps, 'db' | 'now'>): Promise<number> {
  const now = deps.now();
  const hand = (tx: Db, leadId: string, to: string) => emit(tx, 'lead.assigned', { leadId, to }, now);
  return (await remindDemos(deps)) + (await passLeads(deps, hand));
}
