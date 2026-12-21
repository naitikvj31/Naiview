/** Public interface of the identity module. Other modules import only from here. */
export { identityRoutes, requireViewer, takeFlash, withViewer } from './routes';
export { emailStopPath, identityEmailHandlers, recipientOf, sweepIdentity } from './service';
