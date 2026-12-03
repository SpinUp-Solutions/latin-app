export const APP_API_TAG_TYPES = [
  // Compatibility tags used by the existing lesson endpoints.
  'Lesson',
  'LessonList',
  'StudentLesson',
  'Recovery',
  'PracticeCategory',
  'PracticeCategoryAssignments',
  // Shared learning-unit and assessment tags used by the refactor.
  'LearningUnit',
  'LearningPath',
  'StudentLearningPath',
  'TestVersion',
  'MockTest',
  'TestAttempt',
  'AttemptSummary',
  // Student feedback.
  'FeedbackList',
  'FeedbackDetail',
  'FeedbackCount',
  // Vocabulary words, pools, and requests to add or update words.
  'Word',
  'WordList',
  'WordCounts',
  'PoolContent',
  'Pool',
  'PoolList',
  'PoolUsage',
  'AvailableWords',
  'VocabularyWordRequest',
  'VocabularyWordRequestList',
  'VocabularyWordUpdateRequest',
  'VocabularyWordUpdateRequestList',
  'VocabularyWordUpdateNotes',
  'VocabularyAIGuidance',
  'AIConnections',
] as const;

/** Exact-headword preflights (not paginated word lists). */
export const WORD_HEADWORDS_TAG = { type: 'WordList' as const, id: 'HEADWORDS' };

export const PRACTICE_CATEGORY_ASSIGNMENTS_TAG = {
  type: 'PracticeCategoryAssignments' as const,
  id: 'ALL',
};

/** Invalidates every per-user dashboard projection after curriculum mutations. */
export const STUDENT_DASHBOARD_TAG = {
  type: 'StudentLearningPath' as const,
};

/** Student pool playback. Editing or deleting a word changes what every loaded pool shows. */
export const STUDENT_POOLS_TAG = { type: 'Pool' as const, id: 'STUDENT_LIST' };

/** TestVersion tag id covering every version listed on one test's detail page. */
export const testVersionsForTestTag = (testId: string) => `FOR_TEST:${testId}`;

export const getAttemptSummaryTagId = (uid: string, origin: TestAttemptOrigin) =>
  `${origin.kind}:${origin.kind === 'normal-test' ? origin.testId : origin.mockTestId}:${uid}`;
import type { TestAttemptOrigin } from '@/src/types/test';
