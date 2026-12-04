import type { CostBreakdown } from '../../openai/types';
import type { VocabularyWord } from './schemas';
import type { PartOfSpeech } from './schemas/enums';

export const VOCABULARY_WORD_REQUEST_STATUSES = ['pending', 'approved', 'dismissed'] as const;

export type VocabularyWordRequestStatus = (typeof VOCABULARY_WORD_REQUEST_STATUSES)[number];

export type RootWordCandidate = {
  word: string;
  part_of_speech: PartOfSpeech;
  dictionary_entry?: string | null;
  translation_hint?: string | null;
  confidence: 'high' | 'medium' | 'low';
  reason?: string | null;
};

export type VocabularyWordRequest = {
  id: string;
  status: VocabularyWordRequestStatus;
  sourceText: string;
  selectedCandidate: RootWordCandidate;
  candidates: RootWordCandidate[];
  draftWord: VocabularyWord;
  aiMeta?: {
    model?: string;
    cost?: CostBreakdown;
    fieldStatus?: Record<string, 'filled' | 'missing'>;
  };
  createdBy: string;
  createdAt: string;
  updatedAt: string;
  approvedWordId?: string | null;
  dismissedReason?: string | null;
};

/** The review list shows this many requests of one status per page. */
export const VOCABULARY_WORD_REQUEST_PAGE_SIZE = 50;

/** One page of the requests with a status, newest first, and how many there are in all. */
export type VocabularyWordRequestPage = {
  requests: VocabularyWordRequest[];
  total: number;
  /** The zero-based page served: the last page when the one asked for is past the end. */
  page: number;
  pageSize: number;
};
