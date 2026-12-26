/** Public interface of the support module. Other modules import only from here. */
import type { Deps } from '../../platform/deps';
import { accessHandlers, sweepAccess } from './access';
import { caseHandlers, sweepCases } from './service';

export { supportRoutes } from './routes';
export { accessForCase, askAccess, openAccess } from './access';
export {
  addNote, type After, assignCase, type CaseLine, casesForExport, casesHeldBy, deskCase, deskCounts, deskFile, deskList, type DeskCase, type DeskLine, type DeskShow, DESK_SHOWS, deskStats, escalate,
  forgetRequester, moveCases, openCase, revealContact, staffReply,
} from './service';
export { Body } from './views';
export { ACCESS_AREA_LABEL, ACCESS_AREAS, type AccessArea, AFTER, asksForSecret, checkText, SAVED, statusLabel, SUPPORT, TEAMS, TEAM_LABEL, TOPIC_LABEL, URGENT_LABEL } from './domain';

export const supportHandlers = { ...caseHandlers, ...accessHandlers };

export async function sweepSupport(deps: Deps) {
  return { ...(await sweepCases(deps)), ...(await sweepAccess(deps)) };
}
