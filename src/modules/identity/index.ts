/** Public interface of the identity module. Other modules import only from here. */
export { parseCode } from './domain';
export { identityRoutes, requireViewer, signInWithCode, takeFlash, withViewer } from './routes';
export {
  accountExport, accountFacts, clearDeletion, confirmationView, deletionsDue, emailKey, emailKeyOf, emailStopPath, eraseAccount, findPeople, identityEmailHandlers, lockAccount,
  markDeletion, markReminded, pendingDeletion, type PersonLine, type PersonView, personFor, profileByHandle, profilesOf, recipientOf, remindersDue, resendConfirmation, signOutEverywhere, startConfirmation,
  sweepIdentity, teammates, unlockAccount, useConfirmation,
} from './service';
export { ConfirmPage, DeleteWaiting } from './views';
