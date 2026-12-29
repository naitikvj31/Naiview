/** Public interface of the discovery module: buyer pages, ranking and crawler files. */
export { discoveryRoutes } from './routes';
export { needCounts, places, refreshListingStats, rerankMoved, statsFor, toRanked } from './service';
export { COMPARE_MAX, enoughAnswers, NEEDS, type NeedAnswers, promiseState, rankByNeeds } from './domain';
export { priceFrom, PromiseChip } from './views';
export { buildTrustMap, closeMapQuestion, checkFix, MAP, mapQuestionCounts, mapQuestionList, type MapQuestionView, questionNumber, sweepTrustMaps } from './trust-map';
export { searchPagesOf, type SearchPage, type SearchPages, seoConsole, type SeoConsole, type SeoIssue } from './crawl';
export { robotsTxt } from './seo';
export { addRedirect, keptUntil, listRedirects, manualRedirects, NO_REDIRECT, type RedirectForm, removable, removeRedirect } from './redirects';
export { approveDraft,
  awardDraftWaiting, type AwardProgress, awardProgress, buildDraft, comingAwardsOf, type DeskSeason, deskSeason, holdProduct, type LiveAward, liveAwardsOf, removeWin, type SeasonWin, seasonWins } from './awards';
export { awardBadgeCode, awardBadgePath, awardPostPath, awardWording, BADGE_SHAPES, BADGE_SIZE, BADGE_STYLES, type BadgeShape, type BadgeStyle, POST_SIZE } from './awards-badge';
export { AWARD_KINDS, AWARDS, type AwardKind, lastCountedDay, lastDayBefore, type Line } from './awards-domain';
export { whyItWon } from './awards-views';
