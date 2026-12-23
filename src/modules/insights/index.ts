/** Public interface of the insights module. Other modules import only from here. */
export { insightsRoutes } from './routes';
export { type ReviewSources, reviewSources, SOURCE_NAME, SOURCES, type Source, WATCH, wholeShares } from './sources';
export { INCENTIVE } from './domain';
