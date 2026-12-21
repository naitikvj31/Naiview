/** Staff module: NaiView team accounts, passkeys and desk sessions. Imports nothing from other modules. */
export { accessGate, requireStaff, staffRoutes } from './routes';
export { inviteMember, sweepStaff } from './service';
export { ROLES, type StaffRole } from './domain';
