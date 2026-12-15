import type { GeneratedFormIdentificationExercise } from '@/src/types/exercises';

export function morphologyResponseFormat(
  data: Pick<GeneratedFormIdentificationExercise['data'], 'mode' | 'requireAllPrimaryAnswers'>
) {
  if (data.mode === 'single-field') return 'single-field';
  return data.requireAllPrimaryAnswers ? 'all-readings' : 'one-reading';
}

export type MorphologyResponseFormat = ReturnType<typeof morphologyResponseFormat>;

export const REQUIRE_ALL_SCORING_NOTE =
  'Missing answers lose their share of credit. Extra answers score zero for that step.';

/** Preserve clear positions. Only a filled dropdown counts toward the step limit. */
export function splitStepAnswer(value: string) {
  return value.split(';').map(entry => entry.trim());
}

/** Only use the count after submission. Keep gaps visible in both the review and the PDF. */
export function submittedStepAnswer(value: string, expectedCount: number) {
  if (!value.trim()) return value;
  const entries = splitStepAnswer(value);
  const count = entries.filter(Boolean).length;
  const display = entries.map(entry => entry || '—').join('; ');
  if (count > expectedCount) return `${display} (too many answers, ${expectedCount} required)`;
  if (count < expectedCount) return `${display} (${count} of ${expectedCount} answers)`;
  return display;
}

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
