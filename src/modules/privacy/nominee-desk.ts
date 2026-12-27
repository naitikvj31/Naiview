/** The desk's answer to a nominee (B10): what it did, if anything. The proof is deleted with the answer. */
import { and, eq, isNotNull } from 'drizzle-orm';
import type { Deps } from '../../platform/deps';
import { audit, emit } from '../../platform/store';
import { actForNominee } from './service';
import { privacyAsks } from './tables';

export type NomineeAct = 'delete' | 'copy' | 'none';

export async function answerNominee(deps: Deps, staffId: string, ref: string, act: NomineeAct, answer: string): Promise<{ kind: 'sent' | 'gone' } | { kind: 'error'; message: string }> {
  const now = deps.now();
  return deps.db.transaction(async (tx) => {
    const [a] = await tx
      .select()
      .from(privacyAsks)
      .where(and(eq(privacyAsks.ref, ref), eq(privacyAsks.status, 'open'), isNotNull(privacyAsks.aboutUserId)))
      .for('update')
      .limit(1);
    if (!a) return { kind: 'gone' as const };
    if (act !== 'none') {
      if (!a.proofKey) return { kind: 'error' as const, message: 'No proof has come yet, so we can’t act.' };
      const why = await actForNominee(tx, { act, subjectId: a.aboutUserId!, nomineeId: a.userId, staffId }, now);
      if (why) return { kind: 'error' as const, message: why };
    }
    await tx
      .update(privacyAsks)
      .set({ status: 'answered', answer, answeredBy: staffId, answeredAt: now, proofKey: null, proofBox: null, proofType: null, proofSize: null })
      .where(eq(privacyAsks.id, a.id));
    if (a.proofKey) await emit(tx, 'privacy.copy_dropped', { storeKey: a.proofKey }, now);
    await audit(tx, { actorKind: 'staff', actorId: staffId, action: 'privacy.answered', target: ref, detail: { late: now > a.dueAt, act } }, now);
    await emit(tx, 'privacy.answered', { id: a.id }, now);
    return { kind: 'sent' as const };
  });
}
