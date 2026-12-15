import { useMemo } from 'react';
import { skipToken } from '@reduxjs/toolkit/query';
import { useGetPoolParadigmSummaryQuery } from '@/src/store/api/vocabularyPoolApi';
import type { FormParadigm } from '@/src/types/exercises/paradigm';
import type { GeneratorFilters } from '@/src/types/exercises/base';
import { getParadigmsFromFilters } from '@/src/utils/paradigm';

export interface UseAvailableParadigmsReturn {
  isLoading: boolean;
  error?: unknown;
  retry?: () => void;
  availableParadigms: FormParadigm[];
  paradigmWordCounts: Partial<Record<FormParadigm, number>>;
  hasMultipleParadigms: boolean;
  uniqueParadigm: FormParadigm | undefined;
}

export function useAvailableParadigms(
  wordSource: 'filters' | 'pool',
  poolId: string | null,
  filters: GeneratorFilters
): UseAvailableParadigmsReturn {
  const poolSummary = useGetPoolParadigmSummaryQuery(wordSource === 'pool' && poolId ? poolId : skipToken);

  const filtersParadigms = useMemo(() => {
    if (wordSource !== 'filters') return null;
    if (!filters.partOfSpeech || filters.partOfSpeech === 'all') return [];
    return getParadigmsFromFilters(filters);
  }, [wordSource, filters]);

  return useMemo(() => {
    if (wordSource === 'pool') {
      // `data` can belong to the previous pool. Never auto-enable its paradigms on a new selection.
      const current = poolId && !poolSummary.isError ? poolSummary.currentData : undefined;
      const paradigms = Object.keys(current?.paradigmSummary ?? {}) as FormParadigm[];
      return {
        isLoading: !!poolId && !current && poolSummary.isFetching,
        error: poolId && poolSummary.isError ? poolSummary.error : undefined,
        retry: poolSummary.refetch,
        availableParadigms: paradigms,
        paradigmWordCounts: current?.paradigmSummary ?? {},
        hasMultipleParadigms: paradigms.length > 1,
        uniqueParadigm: paradigms.length === 1 ? paradigms[0] : undefined,
      };
    }

    return {
      isLoading: false,
      availableParadigms: filtersParadigms ?? [],
      paradigmWordCounts: {},
      hasMultipleParadigms: (filtersParadigms?.length ?? 0) > 1,
      uniqueParadigm: filtersParadigms?.length === 1 ? filtersParadigms[0] : undefined,
    };
  }, [wordSource, poolId, poolSummary, filtersParadigms]);
}
