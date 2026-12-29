/** Staff module: NaiView team accounts, passkeys and desk sessions. Imports nothing from other modules. */
export { accessGate, requireStaff, staffRoutes } from './routes';
export { askAccessReview, staffHandlers } from './mail';
export { activeStaffCount } from './repo';
export { activeStaffByEmail, activeWith, ALREADY_STAFF, changeRoles, confirmAccess, contactOf, freshLink, inviteMember, lookAtWork, namesOf, onShift, removeAccess, staffZone, sweepStaff, type TeamLine, teamOf } from './service';
export { checkInvite, type InviteErrors, type InviteForm, quarterDue, quarterOf, ROLE_NAME, ROLES, SALES_ROLES, STAFF, type StaffRole } from './domain';
