import type { GeneratedFormIdentificationExercise } from '@/src/types/exercises';

export function morphologyResponseFormat(
  data: Pick<GeneratedFormIdentificationExercise['data'], 'mode' | 'requireAllPrimaryAnswers'>
) {
  if (data.mode === 'single-field') return 'single-field';
  return data.requireAllPrimaryAnswers ? 'all-readings' : 'one-reading';
}
