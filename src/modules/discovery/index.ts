/** Public interface of the discovery module: buyer pages, ranking and crawler files. */
export { discoveryRoutes } from './routes';
export { needCounts, places, refreshListingStats, statsFor, toRanked } from './service';
export { COMPARE_MAX, enoughAnswers, NEEDS, type NeedAnswers, promiseState, rankByNeeds } from './domain';
export { priceFrom, PromiseChip } from './views';
export { buildTrustMap, closeMapQuestion, checkFix, MAP, mapQuestionCounts, mapQuestionList, type MapQuestionView, questionNumber, sweepTrustMaps } from './trust-map';
export { seoConsole, type SeoConsole, type SeoIssue } from './crawl';
export { robotsTxt } from './seo';
export { approveDraft, buildDraft, type DeskSeason, deskSeason, holdProduct, removeWin } from './awards';
export { AWARD_KINDS, AWARDS, type AwardKind, lastCountedDay, type Line } from './awards-domain';
export { whyItWon } from './awards-views';
