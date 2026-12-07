import { getAcceptedAnswersForStep, getDisplayForm } from './answer-spellings';
import type { ExerciseWordResponse } from '@/src/types/api/exercise-word-responses';
import type { FormIdentificationItem, FormIdentificationStep } from '@/src/types/exercises/schemas/form-identification';
import { normalizeAnswer } from '@/src/utils/exercises/helpers';

import { getSupportedVerbFormStepsForParsedPath, getVerbFormKindForParsedPath } from '@/src/lib/morphology/verb-forms';
import { getParsedFormPathStepSupport } from '@/src/lib/morphology/compatibility';

export const extractStepValue = (word: ExerciseWordResponse, step: FormIdentificationStep): string => {
  switch (word.part_of_speech) {
    case 'verb':
      switch (step) {
        case 'conjugation':
          return word.conjugation || '';
        case 'verb_form':
          return getVerbFormKindForParsedPath(word.form_path);
        case 'tense':
        case 'voice':
        case 'mood':
        case 'person':
        case 'number':
        case 'case':
        case 'gender':
          return word.form_path?.[step] || '';
        default:
          return '';
      }
    case 'noun':
      switch (step) {
        case 'declension':
          return word.declension || '';
        case 'gender':
          return word.gender || '';
        case 'case':
        case 'number':
          return word.form_path?.[step] || '';
        default:
          return '';
      }
    case 'adjective':
      switch (step) {
        case 'declension':
          return word.declension || '';
        case 'degree':
        case 'case':
        case 'number':
        case 'gender':
          return word.form_path?.[step] || '';
        default:
          return '';
      }
    case 'pronoun':
      switch (step) {
        case 'pronoun_type':
          return word.pronoun_type || '';
        case 'person':
          return word.person || '';
        case 'case':
        case 'number':
        case 'gender':
          return word.form_path?.[step] || '';
        default:
          return '';
      }
    case 'adverb':
      return step === 'degree' ? word.form_path?.degree || '' : '';
    default:
      return '';
  }
};

export function enrichPathsWithSteps(
  paths: Array<Record<string, string | undefined>>,
  word: ExerciseWordResponse,
  steps: FormIdentificationStep[]
): Array<Record<string, string | undefined>> {
  const isVerb = word.part_of_speech === 'verb';
  return paths.map(path => {
    const enrichedPath: Record<string, string | undefined> = { ...path };
    const verbSupport = isVerb ? getSupportedVerbFormStepsForParsedPath(path) : null;
    steps.forEach(step => {
      if (isVerb && !verbSupport?.supportedSteps.includes(step)) {
        return;
      }
      if (!enrichedPath[step]) {
        enrichedPath[step] = extractStepValue(word, step);
      }
    });
    return enrichedPath;
  });
}

export function getAnswerableStepsForWord(
  word: ExerciseWordResponse,
  steps: FormIdentificationStep[],
  formPaths: Array<Record<string, string | undefined>>
): FormIdentificationStep[] {
  if (formPaths.length === 0) return [];

  const supports = formPaths.map(path => getParsedFormPathStepSupport(word.part_of_speech, path));
  if (supports.some(support => support === null)) return [];

  return steps.filter(step => supports.every(support => support!.supportedSteps.includes(step)));
}

/**
 * Select one path's applicable questions when a word has no shared question
 * across all of its syncretic interpretations. This keeps a selected form
 * answerable while later path preparation removes incompatible alternatives.
 */
export function getFallbackAnswerableStepsForWord(
  word: ExerciseWordResponse,
  steps: FormIdentificationStep[],
  preferredPath: Record<string, string | undefined> | null | undefined
): FormIdentificationStep[] {
  if (!preferredPath) return [];
  const support = getParsedFormPathStepSupport(word.part_of_speech, preferredPath);
  return support ? support.supportedSteps.filter(step => steps.includes(step)) : [];
}

export function formPathKey(path: Record<string, string | undefined>, steps: FormIdentificationStep[]) {
  return steps.map(step => (path[step] || '').toLowerCase().trim()).join('|');
}

/**
 * Deduplicates paths based on only the values of the requested steps.
 *
 * This handles syncretism cases where the same form appears at multiple paths
 * that differ in fields NOT being asked about. For example:
 * - Path 1: { tense: "perfect", mood: "subjunctive", person: "third", number: "plural" }
 * - Path 2: { tense: "future_perfect", mood: "indicative", person: "third", number: "plural" }
 *
 * If steps = ['person', 'number'], both paths have identical values for those steps,
 * so they should be deduplicated to avoid requiring duplicate answers.
 */
export function deduplicatePathsBySteps(
  paths: Array<Record<string, string | undefined>>,
  steps: FormIdentificationStep[],
  seen = new Set<string>()
): Array<Record<string, string | undefined>> {
  return paths.filter(path => {
    const key = formPathKey(path, steps);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/** In a comma-separated reading, one indeclinable answer covers all invariant fields. */
export function compactReadingSteps(steps: FormIdentificationStep[], path: Record<string, string | undefined>) {
  const firstInvariant = steps.find(step => path[step] === 'indeclinable');
  return steps.filter(step => step === firstInvariant || path[step] !== 'indeclinable');
}

export function extractStepValuesFromPaths(
  formPaths: Array<Record<string, string | undefined>>,
  step: FormIdentificationStep
): string[] {
  return [...new Set(formPaths.map(path => path[step]).filter((value): value is string => Boolean(value)))];
}

export function filterPathsByPreviousAnswers<T extends Record<string, string | undefined>>(
  paths: T[],
  previousAnswers: Record<string, string>
): T[] {
  const previousEntries = Object.entries(previousAnswers);
  if (previousEntries.length === 0) return paths;

  return paths.filter(path =>
    previousEntries.every(([step, userAnswer]) => {
      const pathValue = path[step];
      if (!pathValue) return false;
      return getAcceptedAnswersForStep(step as FormIdentificationStep, pathValue)
        .map(normalizeAnswer)
        .includes(normalizeAnswer(userAnswer));
    })
  );
}

export function getAcceptedAnswersForMultipleValues(step: FormIdentificationStep, correctValues: string[]): string[] {
  return [...new Set(correctValues.flatMap(value => getAcceptedAnswersForStep(step, value)))];
}

export function formatPrimaryAnswersDisplay(
  primaryFormPaths: Array<Record<string, string | undefined>>,
  step: FormIdentificationStep
): string {
  return extractStepValuesFromPaths(primaryFormPaths, step).join(' OR ');
}

export function formatSingleFieldReadings(
  steps: FormIdentificationStep[],
  paths: FormIdentificationItem['primaryFormPaths']
) {
  return paths
    .map(path =>
      compactReadingSteps(steps, path)
        .map(step => getDisplayForm(step, path[step] ?? ''))
        .join(',')
    )
    .join(';');
}

export const getHintForStep = (word: ExerciseWordResponse, step: FormIdentificationStep): string | undefined => {
  if (word.definitions && word.definitions.length > 0) {
    return word.definitions.join('; ');
  }

  const stepGuideMap: Record<FormIdentificationStep, string> = {
    conjugation: 'Determine the verb conjugation',
    declension: 'Determine the declension',
    tense: 'Identify the verb tense',
    voice: 'Determine if this is active or passive',
    verb_form: 'Identify the verb form (finite, infinitive, participle, gerund, or supine)',
    mood: 'Identify the mood (indicative, subjunctive, or imperative)',
    person: 'Identify the person (1st, 2nd, or 3rd)',
    number: 'Determine if this is singular or plural',
    case: 'Identify the grammatical case',
    gender: 'Determine the gender (masculine, feminine, neuter, or masculine/feminine)',
    degree: 'Identify the degree (positive, comparative, or superlative)',
    pronoun_type: 'Identify the pronoun type (personal, demonstrative, relative, etc.)',
  };

  return stepGuideMap[step];
};
