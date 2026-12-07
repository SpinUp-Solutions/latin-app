import { DomainError } from '@/src/lib/domain-error';

export type TestServiceErrorCode =
  | 'TEST_NOT_FOUND'
  | 'STALE_TEST_DATA'
  | 'TEST_ALREADY_EXISTS'
  | 'TEST_VERSION_ALREADY_EXISTS'
  | 'TEST_VERSION_TOO_LARGE'
  | 'TEST_VERSION_NOT_FOUND'
  | 'TEST_VERSION_NOT_IN_TEST'
  | 'STALE_TEST_VERSION_DATA'
  | 'TEST_NOT_AVAILABLE'
  | 'MOCK_TEST_NOT_FOUND'
  | 'MOCK_TEST_NOT_AVAILABLE'
  | 'TEST_CONFIGURATION_ERROR'
  | 'ATTEMPT_SECTION_REQUIRED'
  | 'ATTEMPT_SECTION_LOCKED'
  | 'ATTEMPT_REVISION_CONFLICT'
  | 'ATTEMPT_INCOMPLETE_ACK_REQUIRED'
  | 'ATTEMPT_NOT_FOUND'
  | 'ATTEMPT_NOT_IN_PROGRESS'
  | 'ATTEMPT_ANSWER_INVALID'
  | 'ATTEMPT_TRANSLATION_ALREADY_GRADED'
  | 'ATTEMPT_TRANSLATION_GRADING_IN_PROGRESS'
  | 'ATTEMPT_TRANSLATION_GRADING_RATE_LIMITED'
  | 'ATTEMPT_GRADING_UNAVAILABLE'
  | 'ATTEMPT_TOO_LARGE'
  | 'STALE_TEST_ATTEMPT_DATA'
  | 'MOCK_TEST_ALREADY_EXISTS'
  | 'VERSION_ALREADY_ASSIGNED'
  | 'PLACED_TEST_REQUIRES_ROTATION_VERSION'
  | 'MOCK_TEST_INVALID_OPERATION';

export class TestServiceError extends DomainError {
  constructor(
    public readonly code: TestServiceErrorCode,
    message: string,
    public readonly status: 400 | 404 | 409 | 422 | 429 | 503
  ) {
    super(message);
    this.name = 'TestServiceError';
  }
}

export class GeneratedVocabularySourceError extends DomainError {
  readonly code: string;
  readonly status: number;

  constructor(message: string, status = 400, code = 'GENERATED_SOURCE_INVALID') {
    super(message);
    this.name = 'GeneratedVocabularySourceError';
    this.code = code;
    this.status = status;
  }
}
