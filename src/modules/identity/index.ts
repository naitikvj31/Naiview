/** Public interface of the identity module. Other modules import only from here. */
export { identityRoutes, requireViewer, takeFlash, withViewer } from './routes';
export { accountFacts, emailStopPath, identityEmailHandlers, recipientOf, sweepIdentity } from './service';
