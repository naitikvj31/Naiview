/** Public interface of the community module: questions and answers on product pages. */
export { communityRoutes } from './routes';
export { answeredQuestions, anyAnswered, liveQuestionCount } from './repo';
export {
  communityHandlers, eraseCommunityAuthor, keepPost, type PostCase, postCase, postReportsExport, postsExport, removePost, reportedCount, type ReportedLine, reportedPosts,
} from './service';
export { isPostId, NO_REMOVE, postRef, QA, REMOVE_REASONS, REPORT_REASONS, type RemoveForm } from './domain';
export type { PostKind } from './tables';
