/** Public interface of the community module: questions and answers on product pages and in the community. */
export { communityRoutes } from './routes';
export { answeredQuestions, anyAnswered, holdPostsOf, liveQuestionCount } from './repo';
export {
  communityHandlers, eraseCommunityAuthor, keepPost, type NewPost, newPosts, type PostCase, postCase, postReportsExport, postsExport, removePost, reportedCount, type ReportedLine, reportedPosts,
} from './service';
export { COMMUNITY_PATH, communityPath, INDEX, isPostId, NO_REMOVE, postRef, QA, REMOVE_REASONS, REPORT_REASONS, type RemoveForm, topicPath } from './domain';
export type { PostKind } from './tables';
