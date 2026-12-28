/** Desk module: what NaiView's team does on the staff site. The rules live in the modules it uses. */
import { deskHandlers as appealMail } from './appeal-mail';
import { legalMailHandlers } from './legal-mail';

export { deskRoutes } from './routes';
export const deskHandlers = { ...appealMail, ...legalMailHandlers };
