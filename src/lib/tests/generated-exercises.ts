import {
  createGeneratedFormIdentificationItems,
  type ResolvedFormIdentificationItem,
} from '@/src/lib/morphology/items';
export {
  createGeneratedFormIdentificationItems,
  narrowFormIdentificationItem,
  type ResolvedFormIdentificationItem,
} from '@/src/lib/morphology/items';
import type { ExerciseWordResponse } from '@/src/types/api/exercise-word-responses';
import type { GeneratedFormIdentificationExercise, GeneratedTranslationExercise } from '@/src/types/exercises';
import type { GeneratedExercisePreviewRequest } from './generated-preview-schema';
import { hasSelectedForm, getExerciseDisplayForm } from '@/src/utils/exercises/formSelection';
import {
  splitTranslationAnswers,
  type GeneratedTranslationItem,
} from '@/src/utils/exercises/generatedTranslationExercise';
export type GeneratedExercise = GeneratedTranslationExercise | GeneratedFormIdentificationExercise;
export type ResolvedGeneratedItem = GeneratedTranslationItem | ResolvedFormIdentificationItem;

export type GeneratedWordLoader = (exercise: GeneratedExercise) => Promise<ExerciseWordResponse[]>;
export type GeneratedItemLoader = (exercise: GeneratedExercise) => Promise<ResolvedGeneratedItem[]>;

/** The word request a generated exercise sends, for lesson playback and authoring previews alike. */
export function generatedExerciseWordsRequest(exercise: GeneratedExercise): GeneratedExercisePreviewRequest {
  return exercise.type === 'generated-translation'
    ? {
        type: exercise.type,
        translationDirection: exercise.translationDirection || 'latin-to-english',
        data: exercise.data,
      }
    : { type: exercise.type, data: exercise.data };
}

export function isUsableGeneratedTranslationWord(
  exercise: GeneratedTranslationExercise,
  word: ExerciseWordResponse
): boolean {
  const translations = splitTranslationAnswers(word.translation);
  if (translations.length === 0) return false;
  if (exercise.translationDirection === 'english-to-latin') {
    return Boolean(word.root_word);
  }
  return getExerciseDisplayForm(word).trim().length > 0;
}

export function createGeneratedTranslationItems(
  exercise: GeneratedTranslationExercise,
  words: ExerciseWordResponse[]
): GeneratedTranslationItem[] {
  const direction = exercise.translationDirection || 'latin-to-english';

  return words.flatMap<GeneratedTranslationItem>(word => {
    if (!isUsableGeneratedTranslationWord(exercise, word)) return [];
    const translations = splitTranslationAnswers(word.translation);
    const hint = word.definitions?.length ? word.definitions.join(', ') : undefined;

    if (direction === 'english-to-latin') {
      return [
        {
          text: translations.join(', '),
          acceptedAnswers: [hasSelectedForm(word) ? word.selected_form : word.dictionary_entry || word.selected_form],
          hint,
          stripInfinitive: false,
          stripMacrons: true,
        },
      ];
    }

    return [{ text: getExerciseDisplayForm(word), acceptedAnswers: translations, hint, stripInfinitive: true }];
  });
}

/** The one words→items step every mode shares: lesson playback, admin previews and frozen test delivery. */
export function createGeneratedExerciseItems(
  exercise: GeneratedExercise,
  words: ExerciseWordResponse[]
): ResolvedGeneratedItem[] {
  return exercise.type === 'generated-translation'
    ? createGeneratedTranslationItems(exercise, words)
    : createGeneratedFormIdentificationItems(exercise, words);
}

export async function resolveGeneratedExerciseItems(exercise: GeneratedExercise, loadWords: GeneratedWordLoader) {
  return createGeneratedExerciseItems(exercise, await loadWords(exercise));
}

export const isGeneratedExercise = (item: { type: string }): item is GeneratedExercise =>
  item.type === 'generated-translation' || item.type === 'generated-form-identification';

/** Resolves every generated exercise concurrently, keyed by exercise ID in authored order. */
export async function resolveGeneratedExercises(exercises: GeneratedExercise[], loadItems: GeneratedItemLoader) {
  const entries = await Promise.all(
    exercises.map(async exercise => {
      const items = await loadItems(exercise);
      if (items.length === 0) throw new Error(`Generated exercise ${exercise.id} did not resolve any items`);
      return [exercise.id, { items }] as const;
    })
  );
  return Object.fromEntries(entries);
}
