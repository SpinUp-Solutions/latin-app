import type { ExerciseWordResponse } from '@/src/types/api/exercise-word-responses';
import type { GeneratedFormIdentificationExercise } from '@/src/types/exercises';
import { hasSelectedForm, getExerciseDisplayForm } from '@/src/utils/exercises/formSelection';
import type {
  FormIdentificationItem,
  MultiAnswerFormIdentificationItem,
  SingleFieldFormIdentificationItem,
} from '@/src/types/exercises/schemas/form-identification';
import { dropdownPartOfSpeech } from '@/src/lib/morphology/entry-eligibility';
import { prepareMorphologyAnswerKey } from '@/src/lib/morphology/prepare';
import { freezeReadings, type MorphologyAnswerKey } from '@/src/lib/morphology/answer-key';
import { morphologyResponseFormat } from '@/src/lib/morphology/response-format';
import { effectiveParadigmConfigs } from '@/src/utils/exercises/legacyExerciseCompat';
import { deriveParadigm } from '@/src/utils/paradigm';
import {
  extractStepValuesFromPaths,
  filterPathsByPreviousAnswers,
  formatPrimaryAnswersDisplay,
  getAcceptedAnswersForMultipleValues,
  formatSingleFieldReadings,
  getHintForStep,
} from '@/src/lib/morphology/readings';

export type ResolvedFormIdentificationItem =
  | FormIdentificationItem
  | MultiAnswerFormIdentificationItem
  | SingleFieldFormIdentificationItem;

/** The production collector has already checked the word against this exercise. */
export type LoadedExerciseWord = ExerciseWordResponse & { morphologyKey?: MorphologyAnswerKey };

export function createGeneratedFormIdentificationItems(
  exercise: GeneratedFormIdentificationExercise,
  words: LoadedExerciseWord[]
): ResolvedFormIdentificationItem[] {
  const format = morphologyResponseFormat(exercise.data);
  const configs = effectiveParadigmConfigs(exercise.data.paradigmConfigs, exercise.data.generatorConfig);
  return makeWordIdsUnique(words).flatMap<ResolvedFormIdentificationItem>(word => {
    if (!getExerciseDisplayForm(word).trim()) return [];
    // Raw word loaders (including older fixtures) do not supply a prepared key.
    let key = word.morphologyKey;
    if (!key) {
      const paradigm = deriveParadigm(
        word.part_of_speech,
        word.part_of_speech === 'pronoun' ? word.pronoun_type : undefined,
        word.part_of_speech === 'pronoun' ? word.person : undefined
      );
      if (!paradigm) return [];
      key = prepareMorphologyAnswerKey(word, configs[paradigm]?.steps ?? []) ?? undefined;
    }
    if (!key) return [];
    const { steps } = key;
    const readings = freezeReadings(key);
    const base = {
      wordId: word.id,
      word: word.root_word,
      root_word: word.root_word,
      dictionary_entry: word.dictionary_entry ?? null,
      selected_form: word.selected_form,
      hasSelectedForm: hasSelectedForm(word),
      entryPartOfSpeech: dropdownPartOfSpeech(word.part_of_speech, key, format),
      ...readings,
    };
    switch (format) {
      case 'single-field':
        return [
          {
            ...base,
            id: word.id,
            steps,
            correctAnswerDisplay: formatSingleFieldReadings(steps, readings.primaryFormPaths),
            hint: word.definitions?.join('; '),
          },
        ];
      case 'all-readings':
        return steps.map((step, stepIndex) => ({
          ...base,
          id: `${word.id}-${step}`,
          step,
          steps,
          stepIndex,
          totalSteps: steps.length,
          expectedAnswerCount: readings.primaryFormPaths.length,
          correctAnswerDisplay: readings.primaryFormPaths.map(path => path[step]).join(';'),
          hint: word.definitions?.join('; '),
        }));
      case 'one-reading': {
        const accepted = [...key.optional, ...key.required.flatMap(slot => slot.alternatives)];
        return steps.map(step => ({
          ...base,
          id: `${word.id}-${step}`,
          step,
          ...stepAnswers(readings.primaryFormPaths, accepted, step),
          hint: getHintForStep(word, step),
        }));
      }
    }
  });
}

/** A step's answers, taken from the form paths still consistent with the word's earlier answers. */
function stepAnswers(
  primary: FormIdentificationItem['primaryFormPaths'],
  optional: FormIdentificationItem['optionalFormPaths'],
  step: FormIdentificationItem['step']
) {
  return {
    correctAnswer: formatPrimaryAnswersDisplay(primary, step) || formatPrimaryAnswersDisplay(optional, step),
    acceptedAnswers: getAcceptedAnswersForMultipleValues(step, [
      ...extractStepValuesFromPaths(primary, step),
      ...extractStepValuesFromPaths(optional, step),
    ]),
  };
}

/**
 * Narrows a step to the forms consistent with the word's earlier correct answers: once "rosae" is
 * answered as genitive, only "singular" is accepted for its number. Practice and grading share it.
 */
export function narrowFormIdentificationItem(
  item: FormIdentificationItem,
  previousAnswers: Record<string, string>
): FormIdentificationItem {
  if (Object.keys(previousAnswers).length === 0) return item;
  const primaryFormPaths = filterPathsByPreviousAnswers(item.primaryFormPaths, previousAnswers);
  const optionalFormPaths = filterPathsByPreviousAnswers(
    [...item.optionalFormPaths, ...Object.values(item.readingAlternatives ?? {}).flat()],
    previousAnswers
  );
  const answers = stepAnswers(primaryFormPaths, optionalFormPaths, item.step);
  // A step no remaining path answers keeps the answer it was built with.
  return answers.acceptedAnswers.length ? { ...item, primaryFormPaths, optionalFormPaths, ...answers } : item;
}

function makeWordIdsUnique(words: LoadedExerciseWord[]): LoadedExerciseWord[] {
  const usedIds = new Set<string>();
  // Resume each base ID's suffix search where its previous repeat stopped.
  const nextOccurrence = new Map<string, number>();

  return words.map(word => {
    const baseId = word.id;
    let uniqueId = baseId;
    let occurrence = nextOccurrence.get(baseId) ?? 2;
    while (usedIds.has(uniqueId)) {
      uniqueId = `${baseId}::${occurrence}`;
      occurrence += 1;
    }
    nextOccurrence.set(baseId, occurrence);
    usedIds.add(uniqueId);
    return uniqueId === baseId ? word : { ...word, id: uniqueId };
  });
}

export const isSingleFieldItem = (item: ResolvedFormIdentificationItem): item is SingleFieldFormIdentificationItem =>
  'steps' in item && !('step' in item) && 'correctAnswerDisplay' in item;

export const isMultiAnswerItem = (item: ResolvedFormIdentificationItem): item is MultiAnswerFormIdentificationItem =>
  'stepIndex' in item && 'expectedAnswerCount' in item;

export const isStepItem = (item: ResolvedFormIdentificationItem): item is FormIdentificationItem =>
  'step' in item && 'acceptedAnswers' in item;
