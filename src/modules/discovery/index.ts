/** Public interface of the discovery module: buyer pages, ranking and crawler files. */
export { discoveryRoutes } from './routes';
export { needCounts, places, refreshListingStats, statsFor } from './service';
export { enoughAnswers, NEEDS, type NeedAnswers, promiseState, rankByNeeds } from './domain';
export { PromiseChip } from './views';
