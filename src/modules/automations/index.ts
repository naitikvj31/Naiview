/** Public interface of the automations module. Other modules import only from here. */
export { automationRoutes } from './routes';
export { AUTO } from './domain';
export { runAutomations } from './runs';
export { automationHandlers, automationsExport, forgetFromAutomations, sweepAutomations } from './service';
