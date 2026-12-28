/** Public interface of the news module: the monthly newsletter (M01) and the transparency report (M03). */
export { checkIssue, closedPeriods, type IssueForm, issueMonths, issueWhat, monthLabel, NEWS, periodById, reportPath, TRANSPARENCY_PATH } from './domain';
export { newsRoutes } from './routes';
export {
  approveIssue, countPeriod, type DeskIssue, forgetNewsReader, issueList, issuesWaiting, newsExport, newsHandlers, newsletterPreview, publishedReports, reportPreview, sendNews, startReport, sweepNews, withdrawIssue, writeIssue,
} from './service';
