/** Public interface of the identity module. Other modules import only from here. */
import { lockEmailHandlers } from './appeals';
import { banEmailHandlers } from './bans';
import { emailChangeHandlers } from './email-change';
import { passkeyEmailHandlers } from './passkeys';
import { passwordEmailHandlers } from './passwords';
import { identityEmailHandlers as accountHandlers } from './service';
import { twoStepEmailHandlers } from './two-step';

export { decideLockAppeal, type LockAppealLine, lockAppealByRef, lockAppealList, openLockAppealCount } from './appeals';
export {
  approveBan, askBan, banAppealForTeam, banAppealList, banByRef, type BanLine, banOfPerson, bansOf, bansWaiting, decideBanAppeal, isBanned, keepPath, openBanAppealCount, readKeepToken, sendBackBan, sweepBans,
} from './bans';
export { banRoutes } from './ban-routes';
export { BAN, BAN_REASONS, type BusinessRole, CONFIRM, LOCK_APPEAL, OTP, PASSWORD, parseCode, SESSION_DAYS, SIGN_IN_METHODS, type SignInMethod } from './domain';
export { TWO_STEP } from './two-step-domain';
export { EMAIL_CHANGE, finishEmailChanges } from './email-change';
export { emailChangeRoutes } from './email-change-routes';
export { passkeyRoutes } from './passkey-routes';
export { passwordRoutes } from './password-routes';
export { sendResetByStaff } from './passwords';
export { identityRoutes, requireViewer, setFlash, signInWithCode, takeFlash, withViewer } from './routes';
export {
  accountExport, accountFacts, accountIdOf, clearDeletion, clearSecondStep, placeOf, secureAccount, summariseAgent, confirmationView, deletionsDue, emailKey, emailKeyOf, emailStopPath, eraseAccount, findPeople, holdAccounts, holdDueAccount, lockAccount, lockAccounts,
  markDeletion, markReminded, memberZone, newsAddressOf, pendingDeletion, type PersonLine, type PersonView, personFor, profileByHandle, profilesOf, recipientOf, remindersDue, resendConfirmation, signOutEverywhere, startConfirmation,
  sweepIdentity, teammates, unlockAccount, useConfirmation, type ConfirmResult,
} from './service';
export { activeUserIdsAfter, anyActiveAccount, memberCounts, newsReaderCount, newsReadersAfter, setSessionRules, signInNumbers } from './repo';
export { twoStepSince, twoStepUsers } from './two-step';
export { businessGraceEnds, businessSecondStep, dropPendingSignIn, pendingSignIn, twoStepRoutes } from './two-step-routes';
export { ConfirmPage, DeleteWaiting } from './views';
export { notify } from './notes';

export const identityEmailHandlers = { ...accountHandlers, ...passwordEmailHandlers, ...passkeyEmailHandlers, ...lockEmailHandlers, ...banEmailHandlers, ...emailChangeHandlers, ...twoStepEmailHandlers };
