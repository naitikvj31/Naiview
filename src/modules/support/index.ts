/** Public interface of the support module. Other modules import only from here. */
export { supportRoutes } from './routes';
export {
  addNote, type After, type CaseLine, casesForExport, deskCase, deskCounts, deskList, type DeskCase, type DeskShow, DESK_SHOWS, deskStats, escalate, forgetRequester,
  revealContact, staffReply, supportHandlers, sweepSupport,
} from './service';
export { Body } from './views';
export { AFTER, asksForSecret, checkText, SAVED, statusLabel, SUPPORT, TEAMS, TEAM_LABEL, TOPIC_LABEL, URGENT_LABEL } from './domain';
