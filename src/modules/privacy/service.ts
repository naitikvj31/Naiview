/**
 * Your data and privacy (screen Y02, section 59): download a copy, delete the account with 30 days to change your mind,
 * and the erasure itself. Every step that takes data out or deletes it needs a fresh code first (section 58).
 */
import { and, desc, eq, gte, isNull, lt, or } from 'drizzle-orm';
import { uuidv7 } from '../../platform/crypto';
import type { Db } from '../../platform/db/client';
import type { Deps } from '../../platform/deps';
import type { Viewer } from '../../platform/http/context';
import { audit, emit } from '../../platform/store';
import { formatDate, formatMoment } from '../../platform/text';
import { inZone, zoneLabel } from '../../platform/zone';
import { zip, type ZipEntry } from '../../platform/zip';
import { emailDate, emailMoment, sendEmail } from '../../views/email/send';
import {
  accountExport, bansOf, clearDeletion, deletionsDue, eraseAccount, holdAccounts, holdDueAccount, isBanned, keepPath, markDeletion, markReminded, notify, pendingDeletion, recipientOf, remindersDue, startConfirmation, useConfirmation,
} from '../identity';
import { eraseLeadsOf, forgetInterest, hostingExport, interestExport, leadsExport, returnLeadsOf } from '../commerce';
import { eraseCommunityAuthor, followsExport, forgetFollower, holdPostsOf, pollVotesExport, postReportsExport, postsExport } from '../community';
import { badgesExport, draftsExport, eraseAuthor, forgetVoter, liveReviewCount, proofFilesOf, remindersExport, reportsExport, reviewsExport, votesExport } from '../reviews';
import { apiKeysExport, forgetKeyMaker } from '../api';
import { automationsExport, forgetFromAutomations } from '../automations';
import { forgetInvitee, invitesExport } from '../invites';
import { forgetNewsReader, newsExport } from '../news';
import { forgetShortlist, hiddenSuggestionsExport, shortlistExport } from '../shortlists';
import { fixesBy, forgetChangeAsker, forgetFixer, forgetLogoAsker } from '../catalog';
import { casesForExport, forgetRequester } from '../support';
import { legalExport } from '../safety';
import { forgetSalesContact, salesExport } from '../sales';
import { forgetUser } from '../trust';
import { agenciesExport, billingAloneIds, disputesExport, forgetDisputer, forgetTeamInvites, leaveAllTeams, ownedAlone, teamsOf } from '../vendors';
import { closeBilling, forgetRefundAsker, lockSubs, refundsExport } from '../billing';
import { DAY_MS, DELETION, EMAILED, EXPORT, EXPORT_PARTS, type ExportPart, fileSize, partsOf } from './domain';
import { askHandlers, type AskRow, asksExport, asksOf, forgetAsks, sweepAsks } from './asks';
import { closeUnconfirmed, emailedHandlers } from './emailed';
import { forgetNominees, type Nominee, nomineeExport, nomineeHandlers, nomineeOf, sweepNominees } from './nominees';
import { finishRecoveries, forgetRecoveries, recoveryHandlers } from './recovery';
import { dataExports } from './tables';

type ExportRow = typeof dataExports.$inferSelect;

/** A request the rules turn down after the code was right, such as a third download in 30 days. Nothing is spent. */
export class Refused extends Error {}

const since = (now: Date) => new Date(now.getTime() - EXPORT.windowDays * DAY_MS);

async function recentCopies(db: Db, userId: string, now: Date): Promise<ExportRow[]> {
  return db.select().from(dataExports).where(and(eq(dataExports.userId, userId), gte(dataExports.createdAt, since(now)))).orderBy(desc(dataExports.createdAt));
}

/** Copies the desk made for this person as someone's nominee. */
async function copiesForNominee(db: Db, userId: string, now: Date): Promise<ExportRow[]> {
  return db.select().from(dataExports).where(and(eq(dataExports.toUserId, userId), gte(dataExports.createdAt, since(now)))).orderBy(desc(dataExports.createdAt));
}

/** When this person may ask for another copy, or null when they may now. */
function nextAskOn(copies: ExportRow[], now: Date): Date | null {
  const inWindow = copies.filter((c) => c.createdAt >= since(now));
  if (inWindow.length < EXPORT.perWindow) return null;
  const oldest = inWindow.reduce((a, b) => (a.createdAt < b.createdAt ? a : b));
  return new Date(oldest.createdAt.getTime() + EXPORT.windowDays * DAY_MS);
}

export const nextCopyOn = async (db: Db, userId: string, now: Date): Promise<Date | null> => nextAskOn(await recentCopies(db, userId, now), now);

export interface PrivacyFacts {
  copies: ExportRow[];
  askAgainOn: Date | null;
  liveReviews: number;
  ownedAlone: string[];
  deletion: { at: Date; keepReviews: boolean } | null;
  asks: AskRow[];
  nominee: Nominee | null;
  nomineeCopies: ExportRow[];
}

export async function privacyFacts(deps: Deps, viewer: Viewer): Promise<PrivacyFacts> {
  const now = deps.now();
  const [copies, liveReviews, alone, deletion, asks, nominee, nomineeCopies] = await Promise.all([
    recentCopies(deps.db, viewer.id, now),
    liveReviewCount(deps.db, viewer.id),
    ownedAlone(deps, viewer.id),
    viewer.deleteAt ? pendingDeletion(deps, viewer.id) : null,
    asksOf(deps.db, viewer.id),
    nomineeOf(deps, viewer.id),
    copiesForNominee(deps.db, viewer.id, now),
  ]);
  return { copies, askAgainOn: nextAskOn(copies, now), liveReviews, ownedAlone: alone, deletion: deletion ?? null, asks, nominee, nomineeCopies };
}

type Started = { kind: 'sent'; id: string } | { kind: 'error'; message: string };

export async function askForCopy(deps: Deps, viewer: Viewer, parts: ExportPart[]): Promise<Started> {
  const on = await nextCopyOn(deps.db, viewer.id, deps.now());
  if (on) return { kind: 'error', message: limitMessage(on) };
  return startConfirmation(deps, viewer, 'data.download', { parts });
}

const limitMessage = (on: Date) => `You’ve asked twice in 30 days. You can ask again on ${formatDate(on)}.`;

export async function askToDelete(deps: Deps, viewer: Viewer, keepReviews: boolean, liveReviews: number): Promise<Started> {
  if (viewer.deleteAt) return { kind: 'error', message: 'Your account is already set to be deleted.' };
  if ((await ownedAlone(deps, viewer.id)).length) return { kind: 'error', message: 'Hand over your business pages first.' };
  return startConfirmation(deps, viewer, 'account.delete', { keepReviews, reviews: liveReviews });
}

/** Checks the code and does what it was asked for. `Refused` comes back as a message, with the code unspent. */
export async function confirm(deps: Deps, viewer: Viewer, id: string, code: string) {
  const now = deps.now();
  try {
    return await useConfirmation(deps, viewer, id, code, async (tx, c) => {
      if (c.action === 'data.download') await startCopy(tx, viewer.id, partsOf(c.detail.parts), now);
      else await scheduleDeletion(tx, viewer.id, c.detail.keepReviews === true, now);
    });
  } catch (err) {
    if (err instanceof Refused) return { kind: 'refused' as const, message: err.message };
    throw err;
  }
}

/**
 * `nominee`: the desk makes it for someone's nominee, who alone may download it. `byLink`: its owner can't sign in, so a
 * signed link to their own address downloads it, once.
 */
export async function startCopy(tx: Db, userId: string, parts: ExportPart[], now: Date, { nominee, byLink = false }: { nominee?: { staffId: string; toUserId: string }; byLink?: boolean } = {}): Promise<void> {
  if (!parts.length) throw new Refused('Choose at least one part to download.');
  // Counted again here, inside the transaction, so two confirm pages open at once can't make a third copy.
  await holdAccounts(tx, [userId]);
  const on = await nextCopyOn(tx, userId, now);
  if (on) throw new Refused(nominee ? `This account already had ${EXPORT.perWindow} copies in ${EXPORT.windowDays} days. Another can start on ${formatMoment(on)}.` : limitMessage(on));
  const id = uuidv7(now.getTime());
  await tx.insert(dataExports).values({ id, userId, toUserId: nominee?.toUserId ?? null, byLink, parts, status: 'preparing', createdAt: now });
  const actor = nominee ? { actorId: nominee.staffId, actorKind: 'staff' as const } : { actorId: userId, actorKind: 'user' as const };
  await audit(tx, { ...actor, action: 'data.requested', target: `user:${userId}`, detail: { parts, ...(nominee ? { forNominee: nominee.toUserId } : {}), ...(byLink ? { byLink } : {}) } }, now);
  await emit(tx, 'privacy.copy_asked', { exportId: id }, now);
}

export async function scheduleDeletion(tx: Db, userId: string, keepReviews: boolean, now: Date, staffId?: string): Promise<void> {
  const at = new Date(now.getTime() + DELETION.graceDays * DAY_MS);
  if (!(await markDeletion(tx, userId, at, keepReviews, now, staffId))) throw new Refused(staffId ? 'This account is already set to be deleted.' : 'Your account is already set to be deleted.');
  await emit(tx, 'privacy.delete_scheduled', { userId }, now);
}

/**
 * The desk accepted a nominee's proof. Deleting gives the account the usual 30 days and emails its owner (B03), so an
 * owner who can still act can keep it. Null when done, or why not.
 */
export async function actForNominee(tx: Db, a: { act: 'delete' | 'copy'; subjectId: string; nomineeId: string; staffId: string }, now: Date): Promise<string | null> {
  try {
    if (a.act === 'copy') await startCopy(tx, a.subjectId, [...EXPORT_PARTS], now, { nominee: { staffId: a.staffId, toUserId: a.nomineeId } });
    else await scheduleDeletion(tx, a.subjectId, false, now, a.staffId);
    return null;
  } catch (err) {
    if (err instanceof Refused) return err.message;
    throw err;
  }
}

/** "Keep my account". False when nothing was waiting. `at`: from an emailed link, which cancels only the deletion it was sent for. */
export async function keepAccount(deps: Deps, userId: string, at?: Date): Promise<boolean> {
  const now = deps.now();
  return deps.db.transaction(async (tx) => {
    await holdAccounts(tx, [userId]);
    if (at && (await pendingDeletion({ db: tx }, userId))?.at.getTime() !== at.getTime()) return false;
    if (!(await clearDeletion(tx, userId, now))) return false;
    await emit(tx, 'privacy.delete_cancelled', { userId }, now);
    return true;
  });
}

/** The copy, when it belongs to this person and its link still works. */
export async function readyCopy(deps: Deps, viewer: Viewer, id: string): Promise<{ bytes: Uint8Array<ArrayBuffer>; createdAt: Date } | null> {
  const now = deps.now();
  // A copy made for a nominee is theirs alone: its owner didn't confirm it with a code.
  const mine = or(and(eq(dataExports.userId, viewer.id), isNull(dataExports.toUserId), eq(dataExports.byLink, false)), eq(dataExports.toUserId, viewer.id));
  const [row] = await deps.db.select().from(dataExports).where(and(eq(dataExports.id, id), mine)).limit(1);
  if (!row || row.status !== 'ready' || !row.storeKey || !row.keyBox || !row.expiresAt || row.expiresAt <= now) return null;
  const sealed = await deps.files.get(row.storeKey);
  if (!sealed) return null;
  const bytes = await deps.keys.openFile(sealed, row.keyBox);
  await deps.db.transaction((tx) => audit(tx, { actorId: viewer.id, actorKind: 'user', action: 'data.downloaded', target: `user:${row.userId}`, detail: { exportId: id } }, now));
  return { bytes, createdAt: row.createdAt };
}

const copyPath = async (deps: Pick<Deps, 'keys'>, id: string): Promise<string> => `/privacy/copy/${id}.${await deps.keys.sign('privacy-copy', id)}`;

/** The copy an emailed link is for: null when the link was never ours, false once it was used or has ended. */
export async function linkedCopy(deps: Deps, token: string): Promise<ExportRow | null | false> {
  const m = /^([0-9a-f-]{36})\.([0-9a-f]{32})$/.exec(token);
  if (!m || !(await deps.keys.verify('privacy-copy', m[1]!, m[2]!))) return null;
  const [row] = await deps.db.select().from(dataExports).where(and(eq(dataExports.id, m[1]!), eq(dataExports.byLink, true))).limit(1);
  return row?.status === 'ready' && row.expiresAt && row.expiresAt > deps.now() ? row : false;
}

/** Hands the copy over once and deletes the file. The file is opened first, so a failure there doesn't use up the link. */
export async function takeLinkedCopy(deps: Deps, token: string): Promise<{ bytes: Uint8Array<ArrayBuffer>; createdAt: Date } | null> {
  const now = deps.now();
  const row = await linkedCopy(deps, token);
  if (!row || !row.storeKey || !row.keyBox) return null;
  const sealed = await deps.files.get(row.storeKey);
  if (!sealed) return null;
  const bytes = await deps.keys.openFile(sealed, row.keyBox);
  const first = await deps.db.transaction(async (tx) => {
    const done = await tx
      .update(dataExports)
      .set({ status: 'expired', storeKey: null, keyBox: null, expiresAt: now })
      .where(and(eq(dataExports.id, row.id), eq(dataExports.status, 'ready')))
      .returning({ id: dataExports.id });
    if (!done.length) return false;
    await audit(tx, { actorId: row.userId, actorKind: 'user', action: 'data.downloaded', target: `user:${row.userId}`, detail: { exportId: row.id, byLink: true } }, now);
    await emit(tx, 'privacy.copy_dropped', { storeKey: row.storeKey }, now);
    return true;
  });
  return first ? { bytes, createdAt: row.createdAt } : null;
}

/** Where Keep my account goes in an email: a banned person can't sign in, so theirs is a signed link. */
async function keepLink(deps: Deps, userId: string, at: Date): Promise<{ keepPath: string; signedOut: boolean }> {
  const signedOut = await isBanned(deps.db, userId);
  return { keepPath: signedOut ? await keepPath(deps, userId, at) : '/account/delete/cancel', signedOut };
}

const README: Record<ExportPart, string> = {
  account: 'account.json: your profile, your email choices, your notifications and the business teams you belong to; locks-and-bans.json: your appeals against a lock, and any ban of your account with your appeal and our answer; review-invites.json: invites businesses sent you, while we keep them; automations.json: automations you set up or that email you, API keys you made (not the keys themselves), and orders a business told us about so it can ask you for a review; refunds.json: refunds you asked for on a business’s behalf; shortlist.json: the products you saved and your notes; requests.json: demos and pricing calls you asked businesses for, with any note the business keeps about you; company-interest.json: whether you share your company’s interest, and the pages we noted for it; demo-hosting.json: the meeting links you gave for demos you host; suggestions-hidden.json: products you told us you don’t use; listing-fixes.json: fixes you suggested to product pages and what happened to them; support-cases.json: your cases with NaiView support, every message on them and the kind and size of each file you attached; ownership-claims.json: the ownership disputes you opened, what you wrote and how each ended; nominee.json: the nominee you named; privacy-requests.json: what you asked us about your data and what we answered; news-emails.json: the NaiView news emails we sent you in the last 30 days; sales-contacts.json: what NaiView’s sales team holds about your address, with the notes that name you',
  reviews: 'reviews.json: every review you wrote, with business replies, removal requests and our decisions; legal-cases.json: claims and copyright notices about your reviews, what you answered and the kind and size of any file you sent; badges.json: the reviewer badges you hold; questions.json: the questions you asked and the answers you wrote, with our decisions, and your poll votes; following.json: the questions and categories you follow',
  reports: 'reports.json: the reports you sent about reviews; helpful-votes.json: the reviews you voted on; question-reports.json: the reports you sent about questions and answers',
  signins: 'sign-ins.json: the devices you signed in on, your passkeys, and what you did with your account',
  proofs: 'proof-files: proof files a moderator hasn’t decided on yet (decided ones are already deleted)',
};

/** Builds the ZIP file for one copy. Runs from the outbox, so a failure is retried. */
/** Fixes this person suggested, without who at the business or the desk handled them. */
async function fixesExport(deps: Deps, userId: string) {
  return (await fixesBy(deps.db, userId)).map((f) => ({
    ref: f.ref, listingId: f.listingId, field: f.field, shown: f.shown, suggested: f.suggested, source: f.sourceUrl, status: f.status, sentAt: f.createdAt, checkedAt: f.decidedAt, note: f.note,
  }));
}

async function buildCopy(deps: Deps, row: ExportRow): Promise<ZipEntry[] | null> {
  const me = await accountExport(deps, row.userId);
  if (!me) return null;
  const json = (v: unknown) => `${JSON.stringify(v, null, 2)}\n`;
  const entries: ZipEntry[] = [];
  for (const part of row.parts) {
    if (part === 'account') {
      entries.push({ name: 'account.json', data: json({ ...me.account, notifications: me.notifications, businessTeams: await teamsOf(deps, row.userId), agencies: await agenciesExport(deps, row.userId) }) });
      entries.push({ name: 'locks-and-bans.json', data: json({ lockAppeals: me.appeals, bans: await bansOf(deps.db, row.userId) }) });
      entries.push({ name: 'review-invites.json', data: json(await invitesExport(deps, row.userId)) });
      entries.push({ name: 'automations.json', data: json({ ...(await automationsExport(deps, row.userId)), apiKeys: await apiKeysExport(deps.db, row.userId) }) });
      entries.push({ name: 'refunds.json', data: json(await refundsExport(deps.db, row.userId)) });
      entries.push({ name: 'shortlist.json', data: json(await shortlistExport(deps.db, row.userId)) });
      entries.push({ name: 'requests.json', data: json(await leadsExport(deps, row.userId)) });
      entries.push({ name: 'company-interest.json', data: json(await interestExport(deps.db, row.userId)) });
      entries.push({ name: 'demo-hosting.json', data: json(await hostingExport(deps, row.userId)) });
      entries.push({ name: 'suggestions-hidden.json', data: json(await hiddenSuggestionsExport(deps.db, row.userId)) });
      entries.push({ name: 'listing-fixes.json', data: json(await fixesExport(deps, row.userId)) });
      entries.push({ name: 'support-cases.json', data: json(await casesForExport(deps, row.userId)) });
      entries.push({ name: 'nominee.json', data: json(await nomineeExport(deps, row.userId)) });
      entries.push({ name: 'privacy-requests.json', data: json(await asksExport(deps.db, row.userId)) });
      entries.push({ name: 'ownership-claims.json', data: json(await disputesExport(deps, row.userId)) });
      entries.push({ name: 'sales-contacts.json', data: json(await salesExport(deps, me.account.email)) });
      entries.push({ name: 'news-emails.json', data: json(await newsExport(deps.db, row.userId)) });
    }
    if (part === 'reviews') {
      const mine = await reviewsExport(deps.db, row.userId);
      entries.push({ name: 'reviews.json', data: json(mine) });
      entries.push({ name: 'legal-cases.json', data: json(await legalExport(deps.db, mine.map((r) => r.id))) });
      entries.push({ name: 'badges.json', data: json(await badgesExport(deps.db, row.userId)) });
      entries.push({ name: 'review-reminders.json', data: json(await remindersExport(deps.db, row.userId)) });
      entries.push({ name: 'review-drafts.json', data: json(await draftsExport(deps.db, row.userId)) });
      entries.push({ name: 'following.json', data: json(await followsExport(deps.db, row.userId)) });
      entries.push({ name: 'questions.json', data: json({ ...(await postsExport(deps.db, row.userId)), pollVotes: await pollVotesExport(deps.db, row.userId) }) });
    }
    if (part === 'reports') {
      entries.push({ name: 'reports.json', data: json(await reportsExport(deps.db, row.userId)) });
      entries.push({ name: 'helpful-votes.json', data: json(await votesExport(deps.db, row.userId)) });
      entries.push({ name: 'question-reports.json', data: json(await postReportsExport(deps.db, row.userId)) });
    }
    if (part === 'signins') entries.push({ name: 'sign-ins.json', data: json({ signIns: me.signIns, passkeys: me.passkeys, history: me.history }) });
    if (part === 'proofs') entries.push(...(await proofFilesOf(deps, row.userId)));
  }
  // A nominee reads this file instead of the account holder, and lives by their own clock.
  const zone = (!row.toUserId && me.account.timeZone) || 'UTC';
  const readme = [
    'Your NaiView data',
    '',
    `Asked for on ${inZone(zone, () => formatMoment(row.createdAt))} ${zone === 'UTC' ? 'UTC' : `${zoneLabel(zone)} time`}. Times in the files are in UTC (ISO 8601).`,
    '',
    'What is here:',
    ...row.parts.map((p) => `- ${README[p]}`),
    '',
    'Left out: the results of our fake-review checks, because they would help people get fake reviews past us.',
    'Questions: privacy@naiview.com',
    '',
  ].join('\n');
  return [{ name: 'README.txt', data: readme }, ...entries];
}

/** Events this module reacts to: building copies and its emails (B02 to B06). */
export const privacyHandlers: Record<string, (deps: Deps, p: Record<string, unknown>) => Promise<void>> = {
  ...recoveryHandlers,
  ...askHandlers,
  ...nomineeHandlers,
  ...emailedHandlers,
  'privacy.copy_asked': async (deps, p) => {
    const [row] = await deps.db.select().from(dataExports).where(eq(dataExports.id, String(p.exportId))).limit(1);
    if (!row || row.status !== 'preparing') return;
    const entries = await buildCopy(deps, row);
    if (!entries) {
      await deps.db.delete(dataExports).where(eq(dataExports.id, row.id));
      return;
    }
    const now = deps.now();
    const { sealed, keyBox } = await deps.keys.sealFile(zip(entries, now));
    // One key per copy, so a retry overwrites its own file instead of leaving one behind.
    const storeKey = `copy-${row.id}`;
    await deps.files.put(storeKey, sealed);
    await deps.db.transaction(async (tx) => {
      const done = await tx
        .update(dataExports)
        .set({ status: 'ready', storeKey, keyBox, size: sealed.length, readyAt: now, expiresAt: new Date(now.getTime() + (row.byLink ? EMAILED.copyHours * 3_600_000 : EXPORT.linkDays * DAY_MS)) })
        .where(and(eq(dataExports.id, row.id), eq(dataExports.status, 'preparing')))
        .returning({ id: dataExports.id });
      if (done.length) await emit(tx, 'privacy.copy_ready', { exportId: row.id }, now);
    });
  },

  'privacy.copy_ready': async (deps, p) => {
    const [row] = await deps.db.select().from(dataExports).where(eq(dataExports.id, String(p.exportId))).limit(1);
    if (row?.status !== 'ready' || !row.expiresAt) return;
    if (row.toUserId) {
      await notify(deps.db, row.toUserId, { key: `nominee-copy:${row.id}`, kind: 'account', text: 'The copy you asked for as a nominee is ready to download.', href: '/account/privacy#nominee-copies' }, deps.now());
      return;
    }
    const to = await recipientOf(deps, row.userId);
    if (to) {
      await sendEmail(deps, to.email, 'B02', {
        firstName: to.firstName,
        size: fileSize(row.size ?? 0),
        expires: emailMoment(row.expiresAt),
        downloadPath: row.byLink ? await copyPath(deps, row.id) : `/account/privacy/copies/${row.id}`,
        signedOut: row.byLink,
      });
    }
  },

  'privacy.copy_dropped': async (deps, p) => deps.files.delete(String(p.storeKey)),

  'privacy.delete_scheduled': async (deps, p) => {
    const userId = String(p.userId);
    const [to, d, live] = await Promise.all([recipientOf(deps, userId), pendingDeletion(deps, userId), liveReviewCount(deps.db, userId)]);
    if (d) ledger(deps, { event: 'delete_scheduled', userId, at: d.at.toISOString(), keepReviews: d.keepReviews });
    if (to && d) await sendEmail(deps, to.email, 'B03', { firstName: to.firstName, date: emailDate(d.at), keepReviews: d.keepReviews, reviews: live, ...(await keepLink(deps, userId, d.at)) });
  },

  'privacy.delete_soon': async (deps, p) => {
    const userId = String(p.userId);
    const [to, d] = await Promise.all([recipientOf(deps, userId), pendingDeletion(deps, userId)]);
    if (to && d) await sendEmail(deps, to.email, 'B04', { firstName: to.firstName, date: emailDate(d.at), keepPath: (await keepLink(deps, userId, d.at)).keepPath });
  },

  'privacy.delete_cancelled': async (deps, p) => {
    const userId = String(p.userId);
    const [to, d] = await Promise.all([recipientOf(deps, userId), pendingDeletion(deps, userId)]);
    if (!d) ledger(deps, { event: 'delete_cancelled', userId });
    // Asked to delete again since: that email (B03) says what is true now.
    if (to && !d) await sendEmail(deps, to.email, 'B05', { firstName: to.firstName, signedOut: await isBanned(deps.db, userId) });
  },

  // The account is gone, so its address travels encrypted in the event, and the event is deleted 7 days after it is sent.
  'privacy.erased': async (deps, p) => {
    const to = JSON.parse(await deps.keys.decrypt(String(p.to))) as { email: string; firstName: string };
    await sendEmail(deps, to.email, 'B06', { firstName: to.firstName, keepReviews: p.keepReviews === true, reviews: Number(p.reviews) || 0 });
  },
};

/**
 * Delete requests and "Keep my account" are also written to the log, which lives outside the database. After a
 * restore, replaying the entries made since the restore point puts back what people asked for (docs/BACKUPS.md).
 * Erasures need no entry: a restored account whose date has passed is erased again within the hour.
 */
export type LedgerEntry = { event: 'delete_scheduled'; userId: string; at: string; keepReviews: boolean } | { event: 'delete_cancelled'; userId: string };

function ledger(deps: Deps, entry: LedgerEntry): void {
  deps.log('info', 'privacy ledger', entry);
}

/** Applies ledger entries in the order given. Each one is safe to apply twice. */
export async function replayLedger(deps: Deps, entries: LedgerEntry[]): Promise<{ applied: number; already: number; gone: number }> {
  const now = deps.now();
  const out = { applied: 0, already: 0, gone: 0 };
  for (const e of entries) {
    const user = await pendingDeletion(deps, e.userId);
    if (user === undefined) {
      out.gone++;
      continue;
    }
    const changed = await deps.db.transaction(async (tx) => {
      if (e.event === 'delete_cancelled') return clearDeletion(tx, e.userId, now);
      if (user && user.at.getTime() === Date.parse(e.at) && user.keepReviews === e.keepReviews) return false;
      if (user) await clearDeletion(tx, e.userId, now);
      return markDeletion(tx, e.userId, new Date(e.at), e.keepReviews, now);
    });
    out[changed ? 'applied' : 'already']++;
  }
  return out;
}

/** Erases one account whose 30 days are over. Everything in one transaction: it happens whole or not at all. */
async function erase(deps: Deps, user: { id: string; emailHash: string; deleteKeepReviews: boolean | null }): Promise<boolean> {
  const now = deps.now();
  const keep = user.deleteKeepReviews ?? true;
  const [to, live, billing] = await Promise.all([recipientOf(deps, user.id), liveReviewCount(deps.db, user.id), billingAloneIds(deps.db, user.id)]);
  return deps.db.transaction(async (tx) => {
    if (!(await holdDueAccount(tx, user.id, now))) return false;
    // Before any review or audit lock, in the order every billing change takes them.
    await lockSubs(tx, billing);
    await holdPostsOf(tx, user.id);
    await forgetSalesContact(deps, tx, user.emailHash);
    const reviews = await eraseAuthor(tx, user.id, keep, now);
    await eraseCommunityAuthor(tx, user.id, keep, now);
    await forgetFollower(tx, user.id);
    await forgetVoter(tx, user.id);
    await forgetShortlist(tx, user.id);
    await forgetFixer(tx, user.id);
    await forgetChangeAsker(tx, user.id);
    await forgetLogoAsker(tx, user.id);
    await forgetRequester(tx, user.id, now);
    await eraseLeadsOf(tx, user.id, now);
    await forgetInterest(tx, user.id);
    await forgetDisputer(tx, user.id, now);
    const teams = await leaveAllTeams(tx, user.id, now);
    // Nobody is left to stop these plans, so they stop. Invoices stay for as long as tax law asks, without this person.
    for (const vendorId of billing) await closeBilling(tx, vendorId, now);
    await forgetRefundAsker(tx, user.id);
    // After the teams: a request coming in now waits for that, then sees the person is gone.
    await returnLeadsOf(tx, user.id, now);
    await forgetUser(tx, user.id);
    await forgetInvitee(tx, user.emailHash, now);
    await forgetFromAutomations(tx, user.id, user.emailHash, now);
    await forgetKeyMaker(tx, user.id);
    await forgetTeamInvites(tx, user.emailHash);
    await forgetRecoveries(tx, user.id);
    await forgetAsks(tx, user.id, now);
    await forgetNominees(tx, user.id);
    await forgetNewsReader(tx, user.id);
    const copies = await tx.delete(dataExports).where(or(eq(dataExports.userId, user.id), eq(dataExports.toUserId, user.id))).returning({ storeKey: dataExports.storeKey });
    for (const { storeKey } of copies) if (storeKey) await emit(tx, 'privacy.copy_dropped', { storeKey }, now);
    await eraseAccount(tx, user, { keptReviews: reviews.kept, deletedReviews: reviews.deleted, leftTeams: teams }, now);
    if (to) await emit(tx, 'privacy.erased', { to: await deps.keys.encrypt(JSON.stringify({ email: to.email, firstName: to.firstName })), keepReviews: keep, reviews: live }, now);
    return true;
  });
}

/** Hourly: reminders 3 days before, erasures that are due, and copies whose link has ended. */
export async function sweepPrivacy(deps: Deps): Promise<{ deletionReminders: number; erased: number; copiesEnded: number; copyRows: number; recovered: number; privacyUnconfirmed: number; privacyAsks: number; nominees: number }> {
  const now = deps.now();
  const recovered = await finishRecoveries(deps);
  let deletionReminders = 0;
  for (const u of await remindersDue(deps.db, now, new Date(now.getTime() + DELETION.remindDays * DAY_MS), 100)) {
    await deps.db.transaction(async (tx) => {
      if (await markReminded(tx, u.id, now)) {
        await emit(tx, 'privacy.delete_soon', { userId: u.id }, now);
        deletionReminders++;
      }
    });
  }
  let erased = 0;
  for (const u of await deletionsDue(deps.db, now, 25)) {
    try {
      if (await erase(deps, u)) erased++;
    } catch (err) {
      // One that fails waits for the next hour; the others still go.
      deps.log('error', 'erasing an account failed', { userId: u.id, error: String(err) });
    }
  }
  // The file goes first: if marking the row fails, the next run deletes it again, which is harmless.
  const ended = await deps.db.select({ id: dataExports.id, storeKey: dataExports.storeKey }).from(dataExports).where(and(eq(dataExports.status, 'ready'), lt(dataExports.expiresAt, now)));
  for (const e of ended) {
    if (e.storeKey) await deps.files.delete(e.storeKey);
    await deps.db.update(dataExports).set({ status: 'expired', storeKey: null, keyBox: null }).where(eq(dataExports.id, e.id));
  }
  const old = await deps.db.delete(dataExports).where(lt(dataExports.createdAt, new Date(now.getTime() - EXPORT.keepRowDays * DAY_MS))).returning({ storeKey: dataExports.storeKey });
  for (const o of old) if (o.storeKey) await deps.files.delete(o.storeKey);
  return { deletionReminders, erased, copiesEnded: ended.length, copyRows: old.length, recovered, privacyUnconfirmed: await closeUnconfirmed(deps.db, now), privacyAsks: await sweepAsks(deps.db, now), nominees: await sweepNominees(deps.db, now) };
}
