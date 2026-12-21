/** Staff module: NaiView team accounts, passkeys and desk sessions. Imports nothing from other modules. */
export { accessGate, requireStaff, staffRoutes } from './routes';
export { inviteMember, namesOf, sweepStaff } from './service';
export { ROLE_NAME, ROLES, type StaffRole } from './domain';
