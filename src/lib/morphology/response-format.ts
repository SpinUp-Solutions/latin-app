import type { GeneratedFormIdentificationExercise } from '@/src/types/exercises';

export function morphologyResponseFormat(
  data: Pick<GeneratedFormIdentificationExercise['data'], 'mode' | 'requireAllPrimaryAnswers'>
) {
  if (data.mode === 'single-field') return 'single-field';
  return data.requireAllPrimaryAnswers ? 'all-readings' : 'one-reading';
}

/** Practice has the key; test and review only have the projected count. */
export function readingCount(item: { primaryFormPaths?: unknown[]; expectedAnswerCount?: number }) {
  return item.expectedAnswerCount ?? item.primaryFormPaths?.length ?? 1;
}

export function typedAnswerHint(singleField: boolean, count: number) {
  if (singleField) {
    return count > 1
      ? `Enter ${count} readings. Separate fields with commas and readings with semicolons.`
      : 'Separate fields with commas.';
  }
  return count > 1
    ? `Enter ${count} answers separated by semicolons. Keep the same order at every step.`
    : 'Give one answer per step. Follow the same reading throughout this word.';
}
