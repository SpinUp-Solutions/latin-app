import type { GeneratedFormIdentificationExercise } from '@/src/types/exercises';

export function morphologyResponseFormat(
  data: Pick<GeneratedFormIdentificationExercise['data'], 'mode' | 'requireAllPrimaryAnswers'>
) {
  if (data.mode === 'single-field') return 'single-field';
  return data.requireAllPrimaryAnswers ? 'all-readings' : 'one-reading';
}

export type MorphologyResponseFormat = ReturnType<typeof morphologyResponseFormat>;

/** Legacy prompts use the same instructions regardless of the word's answer key. */
export function typedAnswerHint(format: MorphologyResponseFormat): string | null {
  switch (format) {
    case 'single-field':
      return 'Separate fields with commas, multiple answers with semicolons.';
    case 'all-readings':
      return 'Separate answers with semicolons in the same order across steps.';
    case 'one-reading':
      return null;
  }
}
