/** The second step a business change needs (J08): team changes and removal requests. */
import type { Ctx } from '../../platform/http/context';
import { businessSecondStep } from '../identity';
import { firstJoinedAt } from './repo';

/**
 * The same, with no 7 days to turn two-step on first: for a change that sends data to another system or lets one in.
 * An email code alone never adds a webhook.
 */
export const stepAlways = (c: Ctx, back: string): Promise<Response | null> => businessSecondStep(c, new Date(0), back);

/** Null to go ahead; otherwise where the person goes first. `back` is the page to return to afterwards. */
export async function stepFirst(c: Ctx, back: string): Promise<Response | null> {
  return businessSecondStep(c, (await firstJoinedAt(c.var.deps.db, c.var.viewer!.id)) ?? c.var.deps.now(), back);
}
