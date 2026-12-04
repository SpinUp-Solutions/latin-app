import { appApi, withSubscriptionDefaults } from './appApi';
import { WORD_HEADWORDS_TAG } from './tags';
import type {
  RootWordCandidate,
  VocabularyWordRequest,
  VocabularyWordRequestPage,
  VocabularyWordRequestStatus,
} from '@/shared/types/vocabulary/requests';
import type { CostBreakdown, AIAutocompleteResponse } from '@/shared/openai/types';
import type { VocabularyWord } from '@/shared/types/vocabulary/schemas';

interface ApiResponse<T> {
  success: boolean;
  data: T;
}

export const vocabularyWordRequestsApi = appApi.injectEndpoints({
  endpoints: builder => ({
    /** Each page is cached on its own; the request mutations refresh every loaded page. */
    getVocabularyWordRequests: builder.query<
      VocabularyWordRequestPage,
      { status?: VocabularyWordRequestStatus; page?: number }
    >({
      query: ({ status = 'pending', page = 0 } = {}) => `/admin/vocabulary-word-requests?status=${status}&page=${page}`,
      transformResponse: (response: ApiResponse<VocabularyWordRequestPage>) => response.data,
      providesTags: result =>
        result
          ? [
              ...result.requests.map(({ id }) => ({ type: 'VocabularyWordRequest' as const, id })),
              { type: 'VocabularyWordRequestList', id: 'LIST' },
            ]
          : [{ type: 'VocabularyWordRequestList', id: 'LIST' }],
    }),

    createVocabularyWordRequest: builder.mutation<
      VocabularyWordRequest,
      {
        sourceText: string;
        selectedCandidate: RootWordCandidate;
        candidates: RootWordCandidate[];
        autocompleteData: AIAutocompleteResponse['data'];
        aiMeta?: {
          model?: string;
          cost?: CostBreakdown;
          fieldStatus?: Record<string, 'filled' | 'missing'>;
        };
      }
    >({
      query: body => ({
        url: '/admin/vocabulary-word-requests',
        method: 'POST',
        body,
      }),
      transformResponse: (response: ApiResponse<{ request: VocabularyWordRequest }>) => response.data.request,
      invalidatesTags: [{ type: 'VocabularyWordRequestList', id: 'LIST' }],
    }),

    updateVocabularyWordRequest: builder.mutation<VocabularyWordRequest, { id: string; draftWord: VocabularyWord }>({
      query: ({ id, draftWord }) => ({
        url: `/admin/vocabulary-word-requests/${id}`,
        method: 'PATCH',
        body: { draftWord },
      }),
      transformResponse: (response: ApiResponse<{ request: VocabularyWordRequest }>) => response.data.request,
      // A refused save must leave the local draft open, even if another admin just approved it.
      invalidatesTags: (result, _error, { id }) =>
        result
          ? [
              { type: 'VocabularyWordRequest', id },
              { type: 'VocabularyWordRequestList', id: 'LIST' },
            ]
          : [],
    }),

    approveVocabularyWordRequest: builder.mutation<
      { request: VocabularyWordRequest; wordId: string },
      { id: string; confirmedHeadword?: string }
    >({
      query: ({ id, confirmedHeadword }) => ({
        url: `/admin/vocabulary-word-requests/${id}/approve`,
        method: 'POST',
        body: { confirmedHeadword },
      }),
      transformResponse: (response: ApiResponse<{ request: VocabularyWordRequest; wordId: string }>) => response.data,
      invalidatesTags: (result, _error, { id }) =>
        result
          ? [
              { type: 'VocabularyWordRequest', id },
              { type: 'VocabularyWordRequestList', id: 'LIST' },
              { type: 'WordCounts', id: 'COUNTS' },
              WORD_HEADWORDS_TAG,
            ]
          : [],
    }),

    dismissVocabularyWordRequest: builder.mutation<VocabularyWordRequest, { id: string; reason?: string }>({
      query: ({ id, reason }) => ({
        url: `/admin/vocabulary-word-requests/${id}/dismiss`,
        method: 'POST',
        body: { reason },
      }),
      transformResponse: (response: ApiResponse<{ request: VocabularyWordRequest }>) => response.data.request,
      invalidatesTags: (result, error, { id }) => [
        { type: 'VocabularyWordRequest', id },
        { type: 'VocabularyWordRequestList', id: 'LIST' },
      ],
    }),
  }),
});

/** The review page edits a request in place, so the list is refreshed by its own mutations only. */
export const useGetVocabularyWordRequestsQuery = withSubscriptionDefaults(
  vocabularyWordRequestsApi.useGetVocabularyWordRequestsQuery,
  { refetchOnFocus: false, refetchOnReconnect: false, refetchOnMountOrArgChange: false }
);

export const {
  useCreateVocabularyWordRequestMutation,
  useUpdateVocabularyWordRequestMutation,
  useApproveVocabularyWordRequestMutation,
  useDismissVocabularyWordRequestMutation,
} = vocabularyWordRequestsApi;
