import type { VocabularyWordWithId } from '@/shared/types/vocabulary/schemas';
import { BaseWordFormSchema, BaseWordFormValues } from './base';
import { NounFormSchema, NounFormValues } from './noun';
import { PronounFormSchema, PronounFormValues } from './pronoun';
import { AdjectiveFormSchema } from './adjective';
import { VerbFormSchema, VerbFormValues } from './verb';
import { PrepositionFormSchema, PrepositionFormValues } from './preposition';
import { VerbConjugationSchema } from '@/shared/types/vocabulary/schemas/enums';
import { z } from 'zod';
import { AdjectiveSchema } from '@/shared/types/vocabulary/schemas/adjective';

const nounBranchSchema = BaseWordFormSchema.extend({ part_of_speech: z.literal('noun') }).merge(NounFormSchema);
const pronounBranchSchema = BaseWordFormSchema.extend({ part_of_speech: z.literal('pronoun') }).merge(
  PronounFormSchema
);
const adjectiveBranchSchema = BaseWordFormSchema.extend({ part_of_speech: z.literal('adjective') })
  .merge(AdjectiveFormSchema)
  .extend({ dictionary_forms: AdjectiveSchema.shape.dictionary_forms });
const verbBranchSchema = BaseWordFormSchema.extend({ part_of_speech: z.literal('verb') }).merge(VerbFormSchema);
const adverbBranchSchema = BaseWordFormSchema.extend({ part_of_speech: z.literal('adverb') });
const prepositionBranchSchema = BaseWordFormSchema.extend({ part_of_speech: z.literal('preposition') }).merge(
  PrepositionFormSchema
);
const conjunctionBranchSchema = BaseWordFormSchema.extend({ part_of_speech: z.literal('conjunction') });
const interjectionBranchSchema = BaseWordFormSchema.extend({ part_of_speech: z.literal('interjection') });

export const VocabularyFormSchema = z.discriminatedUnion('part_of_speech', [
  nounBranchSchema,
  pronounBranchSchema,
  adjectiveBranchSchema,
  verbBranchSchema,
  adverbBranchSchema,
  prepositionBranchSchema,
  conjunctionBranchSchema,
  interjectionBranchSchema,
]);

const emptyWordForm = { full_form: '', shortened_form: '' } as const;

type VerbConjugationValue = z.infer<typeof VerbConjugationSchema>;

const verbConjugationValues = VerbConjugationSchema.options as readonly VerbConjugationValue[];

const normalizeConjugation = (value: unknown): VerbConjugationValue | null => {
  if (value === undefined || value === null) return null;
  const candidate = String(value)
    .toLowerCase()
    .replace(/[^0-9a-z]/g, '');
  const match = verbConjugationValues.find(option => option.toLowerCase() === candidate);
  return match ?? null;
};

export type VocabularyFormValues = z.infer<typeof VocabularyFormSchema>;

export const toFormDefaultValues = (word: VocabularyWordWithId): VocabularyFormValues => {
  const base: BaseWordFormValues = {
    ...(word.ai_review
      ? {
          ai_review: {
            uncertainties: word.ai_review.uncertainties.map(item => ({ ...item })),
            guidance: word.ai_review.guidance.map(item => ({ ...item })),
          },
        }
      : {}),
    word: word.word,
    translation: word.translation,
    // Older and minimal documents can lack definitions; the editor starts them with none rather than crashing.
    definitions: Array.isArray(word.definitions) ? [...word.definitions] : [],
    etymology: word.etymology ?? '',
    pronunciation: word.pronunciation ?? '',
    type: word.type,
    alternate_form: word.alternate_form ?? '',
    dictionary_entry: word.dictionary_entry,
    sort_key: word.sort_key,
    random_index: word.random_index,
  };

  if (word.part_of_speech === 'noun') {
    return {
      ...base,
      part_of_speech: 'noun',
      gender: word.gender ?? null,
      declension: word.declension ?? null,
      nominative_singular: word.nominative_singular ?? { ...emptyWordForm },
      genitive_singular: word.genitive_singular ?? { ...emptyWordForm },
    };
  }

  if (word.part_of_speech === 'pronoun') {
    return {
      ...base,
      part_of_speech: 'pronoun',
      pronoun_type: word.pronoun_type ?? null,
      person: word.person ?? null,
    };
  }

  if (word.part_of_speech === 'adjective') {
    return {
      ...base,
      part_of_speech: 'adjective',
      dictionary_forms: word.dictionary_forms,
      declension: word.declension ?? null,
    };
  }

  if (word.part_of_speech === 'verb') {
    const conjugationValue = normalizeConjugation(word.conjugation);
    return {
      ...base,
      part_of_speech: 'verb',
      conjugation: conjugationValue,
      is_deponent: word.is_deponent ?? null,
      principal_parts: word.principal_parts ?? [],
    };
  }

  if (word.part_of_speech === 'preposition') {
    return {
      ...base,
      part_of_speech: 'preposition',
      case: word.case,
    };
  }

  return { ...base, part_of_speech: word.part_of_speech };
};

const toNullableString = (value: string | null | undefined) => {
  if (value === undefined || value === null) return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
};

const toNullableWordForm = (value: { full_form: string; shortened_form: string } | null | undefined) => {
  if (!value) return null;
  const fullForm = value.full_form.trim();
  const shortenedForm = value.shortened_form.trim();
  if (!fullForm && !shortenedForm) return null;
  return { full_form: fullForm, shortened_form: shortenedForm };
};

export const applyFormValuesToWord = (
  word: VocabularyWordWithId,
  values: VocabularyFormValues
): VocabularyWordWithId => {
  const baseApplied = {
    ...word,
    ...(values.ai_review
      ? {
          ai_review: {
            uncertainties: values.ai_review.uncertainties.map(item => ({ ...item })),
            guidance: values.ai_review.guidance.map(item => ({ ...item })),
          },
        }
      : {}),
    word: values.word,
    translation: values.translation,
    definitions: values.definitions,
    etymology: toNullableString(values.etymology),
    pronunciation: toNullableString(values.pronunciation),
    type: values.type,
    alternate_form: toNullableString(values.alternate_form),
    dictionary_entry: toNullableString(values.dictionary_entry),
  } as VocabularyWordWithId;

  if (word.part_of_speech === 'noun') {
    const nounValues = values as BaseWordFormValues & NounFormValues;
    return {
      ...baseApplied,
      gender: nounValues.gender ?? null,
      declension: nounValues.declension,
      declension_table: word.declension_table,
      nominative_singular: toNullableWordForm(nounValues.nominative_singular),
      genitive_singular: toNullableWordForm(nounValues.genitive_singular),
    } as VocabularyWordWithId;
  }

  if (word.part_of_speech === 'pronoun') {
    const pronounValues = values as BaseWordFormValues & PronounFormValues;
    return {
      ...baseApplied,
      pronoun_type: pronounValues.pronoun_type,
      person: pronounValues.person,
      declension_table: word.declension_table,
    } as VocabularyWordWithId;
  }

  if (word.part_of_speech === 'adjective') {
    const adjectiveValues = values as Extract<VocabularyFormValues, { part_of_speech: 'adjective' }>;
    return {
      ...baseApplied,
      declension: adjectiveValues.declension,
      dictionary_forms: adjectiveValues.dictionary_forms,
      degrees_table: word.degrees_table,
    } as VocabularyWordWithId;
  }

  if (word.part_of_speech === 'verb') {
    const verbValues = values as BaseWordFormValues & VerbFormValues;
    return {
      ...baseApplied,
      conjugation: verbValues.conjugation,
      is_deponent: verbValues.is_deponent,
      principal_parts: verbValues.principal_parts,
      conjugation_table: word.conjugation_table,
    } as VocabularyWordWithId;
  }

  if (word.part_of_speech === 'preposition') {
    const prepositionValues = values as BaseWordFormValues & PrepositionFormValues;
    return {
      ...baseApplied,
      case: prepositionValues.case,
    } as VocabularyWordWithId;
  }

  return baseApplied;
};
