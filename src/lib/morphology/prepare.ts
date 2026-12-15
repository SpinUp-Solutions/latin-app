import type { ExerciseWordResponse } from '@/src/types/api/exercise-word-responses';
import {
  deduplicatePathsBySteps,
  enrichPathsWithSteps,
  getAnswerableStepsForWord,
  getFallbackAnswerableStepsForWord,
} from '@/src/lib/morphology/readings';
import { readingForForm } from './invariant';
import type { FormIdentificationStep } from '@/src/types/exercises/schemas/form-identification';
import type { MorphologyAnswerKey, Reading } from './answer-key';

const getPaths = (word: ExerciseWordResponse) => ({
  primary: word.primary_form_paths || (word.form_path ? [word.form_path] : []),
  optional: word.optional_form_paths || [],
});

/**
 * Resolves the answerable steps and syncretic paths for a generated morphology
 * word. Returns null when the word cannot produce any identification item.
 */
export function prepareMorphologyAnswerKey(
  word: ExerciseWordResponse,
  configuredSteps: FormIdentificationStep[]
): MorphologyAnswerKey | null {
  const paths = getPaths(word);
  let candidateSteps = getAnswerableStepsForWord(word, configuredSteps, paths.primary);
  const preferredPath = word.form_path ?? paths.primary[0];

  // A selected path can be answerable even when a syncretic alternative in
  // `primary_form_paths` cannot answer any of the same questions (for example
  // a finite form and a gerund with the same spelling). Fall back to the
  // selected interpretation and discard incompatible alternatives below.
  if (candidateSteps.length === 0) {
    candidateSteps = getFallbackAnswerableStepsForWord(word, configuredSteps, preferredPath);
  }

  const enriched = enrichPathsWithSteps(paths.primary, word, candidateSteps);
  const steps = candidateSteps.filter(step => enriched.some(path => Boolean(path[step])));
  if (!steps.length) return null;
  const complete = (path: Reading) => steps.every(step => Boolean(path[step]));
  let enrichedPrimary = enriched.filter(complete);
  if (!enrichedPrimary.length && preferredPath) {
    enrichedPrimary = enrichPathsWithSteps([preferredPath], word, steps).filter(complete);
  }
  if (!enrichedPrimary.length) return null;
  const enrichedOptional = enrichPathsWithSteps(paths.optional, word, steps).filter(complete);

  // Normalize both sets before deduplication. Repeated table cells for an
  // invariant form cannot supply extra required or optional readings.
  const normalize = readingForForm(word);
  const seen = new Set<string>();
  return {
    steps,
    primaryFormPaths: deduplicatePathsBySteps(enrichedPrimary.map(normalize), steps, seen),
    optionalFormPaths: deduplicatePathsBySteps(enrichedOptional.map(normalize), steps, seen),
  };
}
