/** Public interface of the community module: questions and answers on product pages and in the community. */
import { followHandlers } from './follow';
import { communityHandlers as postHandlers } from './service';

export { communityRoutes } from './routes';
export { followsExport, forgetFollower, sendFollowed, sweepFollows } from './follow';
export { answeredQuestions, anyAnswered, holdPostsOf, liveQuestionCount } from './repo';
export {
  eraseCommunityAuthor, keepPost, pollVotesExport, type NewPost, newPosts, type PostCase, postCase, postReportsExport, postsExport, removePost, reportedCount, type ReportedLine, reportedPosts,
} from './service';
export { COMMUNITY_PATH, communityPath, INDEX, isPostId, NO_REMOVE, postRef, QA, REMOVE_REASONS, REPORT_REASONS, type RemoveForm, topicPath } from './domain';
export type { PostKind } from './tables';

export const communityHandlers = { ...postHandlers, ...followHandlers };
