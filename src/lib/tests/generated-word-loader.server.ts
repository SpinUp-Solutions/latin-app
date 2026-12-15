import type { Firestore } from 'firebase-admin/firestore';
import { VOCABULARY_WORDS_COLLECTION } from '@/shared/constants/firestore';
import { PARADIGMS } from '@/src/config/paradigmDefinitions';
import type { GeneratorFilters } from '@/src/types/exercises/base';
import type { FormParadigm, ParadigmConfigs } from '@/src/types/exercises/paradigm';
import { deriveTableTypeFromPOS } from '@/src/utils/generated/tableType';
import { getAppliedUniqueWordCount } from '@/src/utils/exercises/generatorConfigDefaults';
import {
  effectiveParadigmConfigs,
  buildLegacyPosConfigs,
  normalizeCollection,
} from '@/src/utils/exercises/legacyExerciseCompat';
import { GeneratedVocabularySourceError } from './errors';
import type { GeneratedExercise, GeneratedWordLoader } from './generated-exercises';
import {
  collectGeneratedExerciseWords,
  type CollectGeneratedExerciseWordsResult,
  type WordQuerySpec,
} from './generated-word-composition.server';

function requireGeneratedVocabularyCollection(collection?: string): string {
  if (!collection || collection === VOCABULARY_WORDS_COLLECTION) return VOCABULARY_WORDS_COLLECTION;
  if (/^vocabulary_words_v\d+$/.test(collection)) return VOCABULARY_WORDS_COLLECTION;
  throw new GeneratedVocabularySourceError('Generated exercises must use the configured vocabulary collection');
}

const getQuerySpecs = (exercise: GeneratedExercise, paradigmConfigs: ParadigmConfigs): WordQuerySpec[] => {
  if (exercise.type === 'generated-translation') {
    const config = exercise.data.generatorConfig;
    const posConfigs = Object.keys(exercise.data.posConfigs || {}).length
      ? exercise.data.posConfigs
      : buildLegacyPosConfigs(config as Parameters<typeof buildLegacyPosConfigs>[0]);
    return Object.entries(posConfigs)
      .filter(([, value]) => value?.enabled)
      .map(([partOfSpeech, value]) => ({
        id: partOfSpeech,
        partOfSpeech,
        filters: value!.filters,
        formSelection: value!.formSelection,
        tableType: deriveTableTypeFromPOS(partOfSpeech, value!.filters.pronounType, value!.filters.pronounPerson),
      }));
  }

  return Object.entries(paradigmConfigs)
    .filter(
      (entry): entry is [FormParadigm, NonNullable<(typeof entry)[1]>] =>
        entry[1]?.enabled === true && Object.hasOwn(PARADIGMS, entry[0])
    )
    .map(([paradigm, value]) => {
      const filters: Omit<GeneratorFilters, 'partOfSpeech'> = { ...value.filters };
      if (paradigm === 'pronoun-personal') {
        filters.pronounType = 'personal';
        filters.pronounPerson = '1st,2nd';
      } else if (paradigm === 'pronoun-gendered' && filters.pronounType === 'personal') {
        filters.pronounPerson = '3rd';
      }
      return {
        id: paradigm,
        paradigm,
        partOfSpeech: PARADIGMS[paradigm].pos,
        filters,
        formSelection: value.formSelection,
        tableType: PARADIGMS[paradigm].tableType,
        steps: value.steps,
      };
    });
};

export async function collectWordsForGeneratedExerciseRequest(
  db: Firestore,
  exercise: GeneratedExercise,
  options?: { rng?: () => number }
): Promise<CollectGeneratedExerciseWordsResult> {
  const config = exercise.data.generatorConfig;
  const collection = requireGeneratedVocabularyCollection(
    normalizeCollection(config.collection || VOCABULARY_WORDS_COLLECTION)
  );
  if (config.wordSource === 'pool' && !config.poolId) {
    throw new GeneratedVocabularySourceError(
      'Pool-backed generated exercises require a vocabulary pool',
      400,
      'POOL_ID_REQUIRED'
    );
  }
  const poolId = config.wordSource === 'pool' ? config.poolId : null;
  const paradigmConfigs =
    exercise.type === 'generated-form-identification'
      ? effectiveParadigmConfigs(exercise.data.paradigmConfigs, config)
      : {};
  return collectGeneratedExerciseWords({
    db,
    collection,
    specs: getQuerySpecs(exercise, paradigmConfigs),
    count: config.count || 'all',
    exercise,
    poolId,
    uniqueWordCount: exercise.type === 'generated-form-identification' ? getAppliedUniqueWordCount(config) : null,
    rng: options?.rng,
    paradigmConfigs,
  });
}

export function createFirestoreGeneratedWordLoader(
  db: Firestore,
  options?: { rng?: () => number }
): GeneratedWordLoader {
  return async exercise => {
    const result = await collectWordsForGeneratedExerciseRequest(db, exercise, options);
    return result.words;
  };
}
