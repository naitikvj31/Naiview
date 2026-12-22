/** Public interface of the identity module. Other modules import only from here. */
export { parseCode } from './domain';
export { identityRoutes, requireViewer, takeFlash, withViewer } from './routes';
export {
  accountExport, accountFacts, clearDeletion, confirmationView, deletionsDue, emailStopPath, eraseAccount, identityEmailHandlers, markDeletion, markReminded,
  pendingDeletion, recipientOf, remindersDue, resendConfirmation, startConfirmation, sweepIdentity, useConfirmation,
} from './service';
export { ConfirmPage, DeleteWaiting } from './views';
