import type { FormParadigm } from '@/src/types/exercises/paradigm';
import type { FormIdentificationStep } from '@/src/types/exercises/schemas/form-identification';
import type { TableType } from '@/src/utils/schema-helpers';
import type { GeneratorFilters } from '@/src/types/exercises/base';
import type { PartOfSpeech } from '@/shared/types/vocabulary/schemas/enums';

type ParadigmDefinition = {
  label: string;
  pos: PartOfSpeech;
  tableType: TableType;
  defaultSteps: readonly FormIdentificationStep[];
  availableSteps: readonly FormIdentificationStep[];
  filters: readonly (keyof Omit<GeneratorFilters, 'partOfSpeech'>)[];
};

const noun = ['declension', 'case', 'number', 'gender'] as const;
const adjective = ['declension', 'degree', 'gender', 'number', 'case'] as const;
const personal = ['pronoun_type', 'person', 'case', 'number'] as const;
const gendered = ['pronoun_type', 'gender', 'case', 'number'] as const;

export const PARADIGMS: Readonly<Record<FormParadigm, ParadigmDefinition>> = {
  'verb-conjugation': {
    label: 'Verb Conjugation',
    pos: 'verb',
    tableType: 'conjugation',
    defaultSteps: ['conjugation', 'tense', 'voice', 'mood', 'person', 'number'],
    availableSteps: ['conjugation', 'verb_form', 'tense', 'voice', 'mood', 'person', 'number', 'case', 'gender'],
    filters: ['verbConjugation', 'isDeponent', 'search'],
  },
  'noun-declension': {
    label: 'Noun Declension',
    pos: 'noun',
    tableType: 'declension',
    defaultSteps: noun,
    availableSteps: noun,
    filters: ['nounDeclension', 'search'],
  },
  'adjective-declension': {
    label: 'Adjective Declension',
    pos: 'adjective',
    tableType: 'adjective-declension',
    defaultSteps: adjective,
    availableSteps: adjective,
    filters: ['adjectiveDeclension', 'search'],
  },
  'pronoun-personal': {
    label: 'Personal Pronouns (1st/2nd)',
    pos: 'pronoun',
    tableType: 'pronoun-declension',
    defaultSteps: personal,
    availableSteps: personal,
    filters: ['search'],
  },
  'pronoun-gendered': {
    label: 'Gendered Pronouns (3rd/Other)',
    pos: 'pronoun',
    tableType: 'pronoun-adjective-declension',
    defaultSteps: gendered,
    availableSteps: gendered,
    filters: ['pronounType', 'search'],
  },
};
