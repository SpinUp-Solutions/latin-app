import { VocabularyWord, VocabularyWordWithId } from '@/src/types/vocabulary/index';
import { appApi } from './appApi';
import { STUDENT_POOLS_TAG, WORD_HEADWORDS_TAG } from './tags';
import { HeadwordMatchSchema, type HeadwordMatch, VocabularyWordWithIdSchema } from '@/shared/types/vocabulary/schemas';
import type { AdjectiveDeclension, NounDeclension, WordType } from '@/shared/types/vocabulary/schemas/enums';
import { z, ZodError } from 'zod';

type ZodIssue = z.core.$ZodIssue;

const normalizeMultiFilter = (value?: readonly string[] | 'all'): string | undefined => {
  if (!value || value === 'all' || value.length === 0) return undefined;
  return [...new Set(value)].sort().join(',');
};

interface WordsResponse {
  success: boolean;
  data: {
    words: VocabularyWordWithId[];
    hasMore: boolean;
    lastWordId: string | null;
    wordTypeCounts?: Record<string, number>;
    filters: {
      wordType?: string;
      search?: string;
    };
  };
}

export interface DeleteWordResponse {
  success: boolean;
  warning?: boolean;
  confirmationToken?: string;
  referencedPools?: { id: string; name: string }[];
  referencedPoolCount?: number;
  message?: string;
  cleanedPools?: string[];
  cleanedPoolCount?: number;
}

export interface VocabularySearchResult {
  id: string;
  word: string;
  translation: string;
  part_of_speech: string;
  dictionary_entry: string | null;
}

const headwordMatches = (words: unknown[]) =>
  words.flatMap(word => {
    const parsed = HeadwordMatchSchema.safeParse(word);
    return parsed.success ? [parsed.data] : [];
  });
const ConflictSchema = z.object({
  status: z.literal(409),
  data: z.object({
    code: z.literal('WORD_ALREADY_EXISTS'),
    headword: z.string().optional(),
    existingWords: z.array(z.unknown()),
  }),
});
export function existingHeadwordConflict(error: unknown) {
  const parsed = ConflictSchema.safeParse(error);
  return parsed.success
    ? { headword: parsed.data.data.headword, words: headwordMatches(parsed.data.data.existingWords) }
    : null;
}

export const vocabularyApi = appApi.injectEndpoints({
  endpoints: builder => ({
    getWords: builder.query<
      { words: VocabularyWordWithId[]; hasMore: boolean; lastWordId: string | null },
      {
        wordType?: string;
        coreType?: WordType | null;
        nounDeclension?: NounDeclension[] | 'all';
        adjectiveDeclension?: AdjectiveDeclension[] | 'all';
        search?: string;
        limit?: number;
        lastWordId?: string | null;
      }
    >({
      query: ({ wordType, coreType, nounDeclension, adjectiveDeclension, search, limit = 20, lastWordId }) => {
        const params = new URLSearchParams({ limit: limit.toString() });

        if (wordType && wordType !== 'all') params.append('wordType', wordType);
        if (coreType) params.append('coreType', coreType);
        const nounDecl = wordType === 'noun' ? normalizeMultiFilter(nounDeclension) : undefined;
        if (nounDecl) params.append('nounDeclension', nounDecl);
        const adjectiveDecl = wordType === 'adjective' ? normalizeMultiFilter(adjectiveDeclension) : undefined;
        if (adjectiveDecl) params.append('adjectiveDeclension', adjectiveDecl);
        if (search) params.append('search', search);
        if (lastWordId) params.append('lastWordId', lastWordId);

        return `/admin/words?${params}`;
      },
      transformResponse: (response: WordsResponse) => {
        return {
          words: response.data.words,
          hasMore: response.data.hasMore,
          lastWordId: response.data.lastWordId,
        };
      },
      serializeQueryArgs: ({ queryArgs }) => {
        return {
          wordType: queryArgs.wordType,
          coreType: queryArgs.coreType,
          nounDeclension:
            queryArgs.wordType === 'noun' ? normalizeMultiFilter(queryArgs.nounDeclension) : undefined,
          adjectiveDeclension:
            queryArgs.wordType === 'adjective' ? normalizeMultiFilter(queryArgs.adjectiveDeclension) : undefined,
          search: queryArgs.search,
        };
      },
      merge: (currentCache, newData, { arg }) => {
        if (!arg.lastWordId) {
          return newData;
        }

        const existingIds = new Set(currentCache.words.map(w => w.id));
        const newWords = newData.words.filter(w => !existingIds.has(w.id));

        return {
          ...newData,
          words: [...currentCache.words, ...newWords],
          hasMore: newData.hasMore,
          lastWordId: newData.lastWordId,
        };
      },
      forceRefetch: ({ currentArg, previousArg }) => {
        if (!previousArg) return true;
        if (currentArg?.search !== previousArg.search) return true;
        if (currentArg?.wordType !== previousArg.wordType) return true;
        if (currentArg?.coreType !== previousArg.coreType) return true;
        const currNounDecl =
          currentArg?.wordType === 'noun' ? normalizeMultiFilter(currentArg.nounDeclension) : undefined;
        const prevNounDecl =
          previousArg.wordType === 'noun' ? normalizeMultiFilter(previousArg.nounDeclension) : undefined;
        if (currNounDecl !== prevNounDecl) return true;
        const currAdjDecl =
          currentArg?.wordType === 'adjective' ? normalizeMultiFilter(currentArg.adjectiveDeclension) : undefined;
        const prevAdjDecl =
          previousArg.wordType === 'adjective' ? normalizeMultiFilter(previousArg.adjectiveDeclension) : undefined;
        if (currAdjDecl !== prevAdjDecl) return true;
        return currentArg?.lastWordId !== previousArg.lastWordId;
      },
      providesTags: result =>
        result
          ? [...result.words.map(({ id }) => ({ type: 'Word' as const, id })), { type: 'WordList', id: 'LIST' }]
          : [{ type: 'WordList', id: 'LIST' }],
    }),

    getWordById: builder.query<{ word: VocabularyWordWithId }, string>({
      query: id => `/admin/words/${encodeURIComponent(id)}`,
      transformResponse: (response: { data: { word: VocabularyWordWithId } }) => response.data,
      providesTags: (_result, _error, id) => [{ type: 'Word', id }],
    }),

    getWordTypeCounts: builder.query<Record<string, number>, void>({
      query: () => '/admin/words?countsOnly=true',
      transformResponse: (response: WordsResponse) => response.data.wordTypeCounts || {},
      providesTags: [{ type: 'WordCounts', id: 'COUNTS' }],
    }),

    updateWord: builder.mutation<VocabularyWordWithId, { wordId: string; updates: Partial<VocabularyWord> }>({
      query: ({ wordId, updates }) => {
        return {
          url: '/admin/words',
          method: 'PUT',
          body: { wordId, updates },
        };
      },
      transformResponse: (response: { success: boolean; updatedData: VocabularyWordWithId }) => {
        try {
          return VocabularyWordWithIdSchema.parse(response.updatedData) as VocabularyWordWithId;
        } catch (error) {
          if (error instanceof ZodError) {
            throw new Error(
              `Invalid vocabulary data: ${error.issues.map((e: ZodIssue) => `${e.path.join('.')}: ${e.message}`).join(', ')}`
            );
          }
          throw error;
        }
      },
      async onQueryStarted({ wordId, updates }, { dispatch, queryFulfilled, getState }) {
        // Show the edit in every loaded word list at once; a failed save rolls it back.
        const patches = vocabularyApi.util.selectCachedArgsForQuery(getState(), 'getWords').map(cachedArgs =>
          dispatch(
            vocabularyApi.util.updateQueryData('getWords', cachedArgs, draft => {
              const word = draft.words.find(candidate => candidate.id === wordId);
              if (word) Object.assign(word, updates);
            })
          )
        );
        await queryFulfilled.catch(() => patches.forEach(patch => patch.undo()));
      },
      invalidatesTags: (result, error, { wordId }) => [
        { type: 'Word', id: wordId },
        { type: 'WordList', id: 'LIST' },
        ...(error ? [] : [STUDENT_POOLS_TAG]),
      ],
    }),

    createWord: builder.mutation<
      VocabularyWordWithId,
      {
        wordData: Omit<VocabularyWord, 'createdAt' | 'updatedAt'>;
        /** Create it even though the headword is already in the vocabulary (a homograph). */
        allowDuplicate?: boolean;
      }
    >({
      query: ({ wordData, allowDuplicate }) => {
        return {
          url: '/admin/words',
          method: 'POST',
          body: allowDuplicate ? { ...wordData, allowDuplicate: true } : wordData,
        };
      },
      transformResponse: (response: { success: boolean; data: { word: VocabularyWordWithId } }) => {
        try {
          return VocabularyWordWithIdSchema.parse(response.data.word) as VocabularyWordWithId;
        } catch (error) {
          if (error instanceof ZodError) {
            console.error('Vocabulary validation error:', error.issues);
            throw new Error(`Invalid vocabulary data: ${error.issues.map((e: ZodIssue) => e.message).join(', ')}`);
          }
          throw error;
        }
      },
      invalidatesTags: [
        { type: 'WordList', id: 'LIST' },
        { type: 'WordCounts', id: 'COUNTS' },
      ],
    }),

    /** Words already stored under this headword, ignoring macrons and capitals. */
    findWordsByHeadword: builder.query<{ words: HeadwordMatch[] }, string>({
      query: headword => `/admin/words?${new URLSearchParams({ headword })}`,
      transformResponse: (response: { success: boolean; data: { words: unknown[] } }) => ({
        words: headwordMatches(response.data.words),
      }),
      providesTags: [{ type: 'WordList', id: 'LIST' }, WORD_HEADWORDS_TAG],
    }),

    searchWords: builder.query<VocabularySearchResult[], { search: string; limit?: number }>({
      query: ({ search, limit = 12 }) => {
        const params = new URLSearchParams({ search, limit: limit.toString() });
        return `/words/search?${params}`;
      },
      transformResponse: (response: { success: boolean; data: { words: VocabularySearchResult[] } }) =>
        response.data.words,
    }),

    deleteWord: builder.mutation<DeleteWordResponse, { wordId: string; confirmationToken?: string }>({
      query: ({ wordId, confirmationToken }) => ({
        url: `/admin/words/${wordId}`,
        method: 'DELETE',
        ...(confirmationToken ? { body: { confirmationToken } } : {}),
      }),
      transformResponse: (response: DeleteWordResponse) => response,
      invalidatesTags: (result, _error, { wordId }) =>
        result?.success
          ? [
              { type: 'Word', id: wordId },
              { type: 'WordList', id: 'LIST' },
              { type: 'WordCounts', id: 'COUNTS' },
              STUDENT_POOLS_TAG,
            ]
          : [],
    }),
  }),
});

export const {
  useGetWordsQuery,
  useGetWordByIdQuery,
  useGetWordTypeCountsQuery,
  useUpdateWordMutation,
  useCreateWordMutation,
  useFindWordsByHeadwordQuery,
  useSearchWordsQuery,
  useLazySearchWordsQuery,
  useDeleteWordMutation,
} = vocabularyApi;
