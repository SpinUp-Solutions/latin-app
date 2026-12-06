import type { ExerciseWordResponse } from '@/src/types/api/exercise-word-responses';
import {
  deduplicatePathsBySteps,
  enrichPathsWithSteps,
  formPathKey,
  getAnswerableStepsForWord,
  getFallbackAnswerableStepsForWord,
} from '@/src/lib/morphology/readings';
import { stripMacrons } from '@/src/utils/exercises/helpers';
import { parseIndeclinableSurfaceForms } from '@/src/utils/vocabulary/indeclinableTablePresets';

import type { FormIdentificationStep } from '@/src/types/exercises/schemas/form-identification';
import type { MorphologyAnswerKey, Reading, ReadingSlot } from './answer-key';

const getPaths = (word: ExerciseWordResponse) => ({
  primary: word.primary_form_paths || (word.form_path ? [word.form_path] : []),
  optional: word.optional_form_paths || [],
});

/**
 * True when an indeclinable noun/adjective's selected form is its invariant headword/alternate form
 * (e.g. fās, frūgī, quattuor, positive nēquam, nīl, pote), and false for declined forms stored in
 * the same table (e.g. comparative/superlative nēquior/nēquissimus, oblique nihilī/nihilō, plural mīlia).
 */
function isInvariantIndeclinableForm(word: ExerciseWordResponse): boolean {
  if ((word.part_of_speech !== 'noun' && word.part_of_speech !== 'adjective') || word.declension !== 'indeclinable') {
    return false;
  }
  const selectedKey = stripMacrons(word.selected_form || '')
    .toLowerCase()
    .trim();
  if (!selectedKey) return false;

  const headwordForms = parseIndeclinableSurfaceForms(word.root_word || '', word.alternate_form).map(form =>
    stripMacrons(form).toLowerCase().trim()
  );
  return headwordForms.includes(selectedKey);
}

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
  const preferredPath = (word.form_path || paths.primary[0]) as Reading | undefined;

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
  const invariant = isInvariantIndeclinableForm(word);
  const answerPath = (path: Reading): Reading => {
    if (!invariant || (path.degree && path.degree !== 'positive')) return path;
    return {
      ...path,
      declension: 'indeclinable',
      case: 'indeclinable',
      number: 'indeclinable',
      ...(word.part_of_speech === 'adjective' ? { gender: 'indeclinable' } : {}),
    };
  };

  const seen = new Set<string>();
  const slots = new Map<string, ReadingSlot>();
  for (const preferred of deduplicatePathsBySteps(enrichedPrimary.map(answerPath), steps, seen)) {
    slots.set(formPathKey(preferred, steps), { preferred, alternatives: [] });
  }
  for (const reading of deduplicatePathsBySteps(enrichedPrimary, steps, seen)) {
    slots.get(formPathKey(answerPath(reading), steps))!.alternatives.push(reading);
  }
  return {
    steps,
    required: [...slots.values()],
    optional: deduplicatePathsBySteps(enrichedOptional, steps, seen),
  };
}
