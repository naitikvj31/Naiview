/** Public interface of the notices module: advance notice of changes to the terms, the privacy notice and the subprocessors. */
export { checkPolicy, checkSubprocessor, dayLabel, earliestDay, NOTICE, noticeWhat, type PolicyForm, type SubprocessorForm } from './domain';
export { noticeRoutes } from './routes';
export { announce, approveNotice, type DeskNotice, followerCount, noticeHandlers, noticeList, noticesWaiting, sendNotices, sweepNotices, upcomingChanges, withdrawNotice } from './service';
export { ComingChanges } from './views';
