import type { GeneratedFormIdentificationExercise } from '@/src/types/exercises';

export function morphologyResponseFormat(
  data: Pick<GeneratedFormIdentificationExercise['data'], 'mode' | 'requireAllPrimaryAnswers'>
) {
  if (data.mode === 'single-field') return 'single-field';
  return data.requireAllPrimaryAnswers ? 'all-readings' : 'one-reading';
}

export type MorphologyResponseFormat = ReturnType<typeof morphologyResponseFormat>;

/** Legacy prompts use the same instructions regardless of the word's answer key. */
export function typedAnswerHint(format: MorphologyResponseFormat) {
  switch (format) {
    case 'single-field':
      return 'Separate fields with commas and readings with semicolons.';
    case 'all-readings':
      return 'Separate readings with semicolons. Keep the same order at every step, repeating values when needed.';
    case 'one-reading':
      return 'Follow the same reading throughout this word.';
  }
}
