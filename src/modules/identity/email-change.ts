/**
 * Changing the account's email (A09 to A12, part of P05 and U02). The new address is proved with a code, then the change
 * waits, so the owner can stop someone who got into a signed-in browser: the old address gets a link to cancel it. When
 * the wait ends, codes go to the new address, every device is signed out and old reset links stop working.
 */
import { uuidv7 } from '../../platform/crypto';
import type { Deps } from '../../platform/deps';
import type { Viewer } from '../../platform/http/context';
import { audit, emit } from '../../platform/store';
import { emailDomain, maskEmail, normalizeEmail } from '../../platform/text';
import { emailDate, sendEmail } from '../../views/email/send';
import { MSG } from './domain';
import * as repo from './repo';
import { type ConfirmResult, dropOpenEmailChange, placeOf, startConfirmation, summariseAgent, useConfirmation } from './service';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

export const EMAIL_CHANGE = { waitHours: 72, newDeviceWaitHours: 96, keepEndedDays: 30, perRun: 100 } as const;

const EC_MSG = {
  same: 'That’s already your email.',
  waiting: 'A change is already waiting. Cancel it first to ask for another.',
  deleting: 'Your account is set to be deleted, so its email can’t change. Keep your account first.',
  taken: 'That address is already on another NaiView account, so it can’t move to yours. Nothing changed.',
  notSent: 'We couldn’t email your current address about the change, so nothing changed. Try again in a few minutes.',
} as const;

type Signed = Pick<Viewer, 'id' | 'sessionId'>;
type Fail = { kind: 'error'; message: string };

export interface PendingChange {
  newMasked: string;
  dueAt: Date;
}

/** The change this account is waiting on, if any. */
export async function pendingEmailChange(deps: Pick<Deps, 'db' | 'keys'>, userId: string): Promise<PendingChange | null> {
  const row = await repo.findOpenEmailChange(deps.db, userId);
  return row ? { newMasked: maskEmail(await deps.keys.decrypt(row.newEmailEnc)), dueAt: row.dueAt } : null;
}

/** Checks the new address and sends it a code (A10). Nothing changes until the code comes back. */
export async function startEmailChange(deps: Deps, viewer: Signed, raw: string): Promise<{ kind: 'sent'; id: string } | Fail> {
  const v = raw.trim();
  if (!v) return { kind: 'error', message: MSG.emailEmpty };
  const email = normalizeEmail(v);
  if (!email) return { kind: 'error', message: MSG.emailBad };
  if (emailDomain(email) === deps.config.staffDomain) return { kind: 'error', message: MSG.staffEmail };
  const user = await repo.findUserById(deps.db, viewer.id);
  if (!user) return { kind: 'error', message: MSG.sendFailed };
  if (user.deleteAt) return { kind: 'error', message: EC_MSG.deleting };
  const newHash = await deps.keys.hash('email', email);
  if (newHash === user.emailHash) return { kind: 'error', message: EC_MSG.same };
  if (await repo.findOpenEmailChange(deps.db, viewer.id)) return { kind: 'error', message: EC_MSG.waiting };
  // Whether another account uses the address is only said after its code comes back, so this form can't be used to
  // find out who has an account.
  return startConfirmation(deps, viewer, 'email.change', { newEnc: await deps.keys.encrypt(email), newHash, newDomain: emailDomain(email), newMasked: maskEmail(email) });
}

export type ConfirmChangeResult = ConfirmResult | { kind: 'opened'; dueAt: Date } | Fail;

/** The new address's code: opens the wait and tells the old address (A09), in the same transaction as the code is spent. */
export async function confirmEmailChange(deps: Deps, viewer: Signed, id: string, code: string, where: { userAgent: string; country: string | null }): Promise<ConfirmChangeResult> {
  const out: { v: { kind: 'opened'; dueAt: Date } | Fail } = { v: { kind: 'error', message: MSG.sendFailed } };
  const result = await useConfirmation(deps, viewer, id, code, async (tx, c) => {
    if (c.action !== 'email.change') throw new Error('not an email change');
    const now = deps.now();
    const d = c.detail;
    const user = await repo.findUserById(tx, viewer.id);
    if (!user) return;
    if (user.deleteAt) return void (out.v = { kind: 'error', message: EC_MSG.deleting });
    if (await repo.findUserByEmailHash(tx, String(d.newHash))) return void (out.v = { kind: 'error', message: EC_MSG.taken });
    if (await repo.findOpenEmailChange(tx, viewer.id)) return void (out.v = { kind: 'error', message: EC_MSG.waiting });
    const newDevice = await repo.sessionIsNewDevice(tx, viewer.sessionId);
    const dueAt = new Date(now.getTime() + (newDevice ? EMAIL_CHANGE.newDeviceWaitHours : EMAIL_CHANGE.waitHours) * HOUR);
    const changeId = uuidv7(now.getTime());
    await repo.openEmailChange(tx, {
      id: changeId,
      userId: viewer.id,
      oldEmailEnc: user.emailEnc,
      newEmailHash: String(d.newHash),
      newEmailEnc: String(d.newEnc),
      newEmailDomain: String(d.newDomain),
      device: summariseAgent(where.userAgent),
      country: where.country,
      createdAt: now,
      dueAt,
    });
    await audit(tx, { actorId: viewer.id, actorKind: 'user', action: 'email.change_asked', target: `user:${viewer.id}`, detail: { newDomain: String(d.newDomain), dueAt: dueAt.toISOString(), newDevice } }, now);
    await emit(tx, 'email_change.asked', { changeId }, now);
    out.v = { kind: 'opened', dueAt };
  });
  return result.kind === 'done' ? out.v : result;
}

/** Cancel from Your account. */
export async function cancelMyEmailChange(deps: Deps, userId: string): Promise<boolean> {
  const now = deps.now();
  return deps.db.transaction((tx) => dropOpenEmailChange(tx, userId, now, 'account', { id: userId, kind: 'user' }));
}

/** The link in A09. Signed, and it works only while that change waits. */
async function cancelPath(deps: Pick<Deps, 'keys'>, changeId: string): Promise<string> {
  return `/account/email/cancel/${changeId}.${await deps.keys.sign('email-change-cancel', changeId)}`;
}

/** The waiting change a cancel link names, or null when the link is wrong or the change already ended. */
export async function changeForLink(deps: Pick<Deps, 'db' | 'keys'>, token: string): Promise<{ id: string; userId: string; newMasked: string; dueAt: Date } | null> {
  const m = /^([0-9a-f-]{36})\.([0-9a-f]{32})$/.exec(token);
  if (!m || !(await deps.keys.verify('email-change-cancel', m[1]!, m[2]!))) return null;
  const row = await repo.findEmailChange(deps.db, m[1]!);
  if (!row || row.endedAt) return null;
  return { id: row.id, userId: row.userId, newMasked: maskEmail(await deps.keys.decrypt(row.newEmailEnc)), dueAt: row.dueAt };
}

/**
 * Cancel from the old address. Whoever holds it can already sign in with a code, and saying no means someone else asked,
 * so every device is signed out too.
 */
export async function cancelByLink(deps: Deps, token: string): Promise<{ signedOut: number } | null> {
  const change = await changeForLink(deps, token);
  if (!change) return null;
  const now = deps.now();
  return deps.db.transaction(async (tx) => {
    const open = await repo.findOpenEmailChange(tx, change.userId);
    if (open?.id !== change.id) return null;
    await dropOpenEmailChange(tx, change.userId, now, 'link', { id: change.userId, kind: 'user' });
    return { signedOut: await repo.revokeAllSessions(tx, change.userId, now) };
  });
}

/** Hourly: finishes every change whose wait is over. */
export async function finishEmailChanges(deps: Deps): Promise<{ emailsChanged: number; emailChangesDropped: number; emailChangesDeleted: number }> {
  const now = deps.now();
  let changed = 0;
  let dropped = 0;
  for (const row of await repo.dueEmailChanges(deps.db, now, EMAIL_CHANGE.perRun)) {
    const outcome = await deps.db.transaction(async (tx) => {
      const user = await repo.findUserById(tx, row.userId);
      if (!user) return null;
      if (user.state === 'suspended' || user.state === 'banned' || user.deleteAt) {
        return (await dropOpenEmailChange(tx, user.id, now, 'locked', { id: null, kind: 'system' })) ? 'dropped' : null;
      }
      // Someone signed up with the address during the wait.
      if (await repo.findUserByEmailHash(tx, row.newEmailHash)) {
        if (!(await repo.endEmailChange(tx, row.id, 'taken', now))) return null;
        await audit(tx, { actorId: null, actorKind: 'system', action: 'email.change_cancelled', target: `user:${user.id}`, detail: { why: 'taken' } }, now);
        await emit(tx, 'email_change.cancelled', { changeId: row.id }, now);
        return 'dropped';
      }
      if (!(await repo.endEmailChange(tx, row.id, 'changed', now))) return null;
      await repo.updateUser(tx, user.id, { emailHash: row.newEmailHash, emailEnc: row.newEmailEnc, emailDomain: row.newEmailDomain, updatedAt: now });
      const sessions = await repo.revokeAllSessions(tx, user.id, now);
      await repo.endPasswordResetsOf(tx, user.id, now);
      await audit(tx, { actorId: null, actorKind: 'system', action: 'email.changed', target: `user:${user.id}`, detail: { from: user.emailDomain, to: row.newEmailDomain, sessions } }, now);
      await emit(tx, 'email_change.done', { changeId: row.id }, now);
      return 'changed';
    });
    if (outcome === 'changed') changed++;
    if (outcome === 'dropped') dropped++;
  }
  const deleted = await repo.deleteEndedEmailChanges(deps.db, new Date(now.getTime() - EMAIL_CHANGE.keepEndedDays * DAY));
  return { emailsChanged: changed, emailChangesDropped: dropped, emailChangesDeleted: deleted };
}

const firstNameOf = (u: { displayName: string | null }) => u.displayName?.split(/\s+/)[0] || 'there';

/** A09 to the old address when a change opens; A11 to both when it finishes; A12 to both when it is cancelled. */
export const emailChangeHandlers: Record<string, (deps: Deps, p: Record<string, unknown>) => Promise<void>> = {
  'email_change.asked': async (deps, p) => {
    const row = await repo.findEmailChange(deps.db, String(p.changeId));
    const user = row && !row.endedAt ? await repo.findUserById(deps.db, row.userId) : undefined;
    if (!row || !user) return;
    await sendEmail(deps, await deps.keys.decrypt(row.oldEmailEnc), 'A09', {
      firstName: firstNameOf(user),
      when: emailDate(row.createdAt),
      device: row.device,
      place: placeOf(row.country),
      newEmail: await deps.keys.decrypt(row.newEmailEnc),
      due: emailDate(row.dueAt),
      cancelPath: await cancelPath(deps, row.id),
    });
  },
  'email_change.done': async (deps, p) => {
    const row = await repo.findEmailChange(deps.db, String(p.changeId));
    const user = row ? await repo.findUserById(deps.db, row.userId) : undefined;
    if (!row || !user) return;
    const v = { firstName: firstNameOf(user), oldEmail: await deps.keys.decrypt(row.oldEmailEnc), newEmail: await deps.keys.decrypt(row.newEmailEnc) };
    // One of the two addresses has no account, so both follow the account the change is about.
    await sendEmail(deps, v.oldEmail, 'A11', v, user.language);
    await sendEmail(deps, v.newEmail, 'A11', v, user.language);
  },
  'email_change.cancelled': async (deps, p) => {
    const row = await repo.findEmailChange(deps.db, String(p.changeId));
    const user = row ? await repo.findUserById(deps.db, row.userId) : undefined;
    if (!row || !user) return;
    const v = { firstName: firstNameOf(user), oldEmail: await deps.keys.decrypt(row.oldEmailEnc), newEmail: await deps.keys.decrypt(row.newEmailEnc) };
    await sendEmail(deps, v.oldEmail, 'A12', v, user.language);
    await sendEmail(deps, v.newEmail, 'A12', v, user.language);
  },
};
