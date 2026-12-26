/** The second step a business change needs (J08): team changes and removal requests. */
import type { Ctx } from '../../platform/http/context';
import { businessSecondStep } from '../identity';
import { firstJoinedAt } from './repo';

/** Null to go ahead; otherwise where the person goes first. `back` is the page to return to afterwards. */
export async function stepFirst(c: Ctx, back: string): Promise<Response | null> {
  return businessSecondStep(c, (await firstJoinedAt(c.var.deps.db, c.var.viewer!.id)) ?? c.var.deps.now(), back);
}
