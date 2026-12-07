import { VOCABULARY_WORDS_COLLECTION } from '@/shared/constants/firestore';
import type { GeneratedFormIdentificationExercise } from '@/src/types/exercises';
import type { FormParadigm } from '@/src/types/exercises/paradigm';
import type { FormIdentificationStep } from '@/src/types/exercises/schemas/form-identification';

const tableTypes = {
  'verb-conjugation': 'conjugation',
  'noun-declension': 'declension',
  'adjective-declension': 'adjective-declension',
  'pronoun-personal': 'pronoun-declension',
  'pronoun-gendered': 'pronoun-adjective-declension',
} as const;
type Example = [
  string,
  FormParadigm,
  string,
  string,
  Record<string, unknown>,
  Partial<Record<FormIdentificationStep, string>>,
];

export const examples: Example[] = [
  [
    'finite',
    'verb-conjugation',
    'amat',
    'indicative.active.present.singular.third',
    { conjugation: '1' },
    {
      mood: 'indicative',
      tense: 'present',
      voice: 'active',
      person: 'third',
      number: 'singular',
      verb_form: 'finite',
      conjugation: '1',
    },
  ],
  [
    'infinitive',
    'verb-conjugation',
    'amārī',
    'nonFinite.infinitive.present.passive',
    {},
    { verb_form: 'infinitive', voice: 'passive', tense: 'present' },
  ],
  [
    'participle',
    'verb-conjugation',
    'amātae',
    'nonFinite.participle.perfect.passive.genitive.feminine.singular',
    {},
    {
      verb_form: 'participle',
      case: 'genitive',
      number: 'singular',
      gender: 'feminine',
      tense: 'perfect',
      voice: 'passive',
    },
  ],
  ['gerund', 'verb-conjugation', 'amandī', 'gerund.genitive', {}, { case: 'genitive', verb_form: 'gerund' }],
  ['supine', 'verb-conjugation', 'amātum', 'supine.accusative', {}, { case: 'accusative', verb_form: 'supine' }],
  [
    'noun',
    'noun-declension',
    'rosā',
    'ablative.singular',
    { declension: '1', gender: 'feminine' },
    { number: 'singular', case: 'ablative', gender: 'feminine', declension: '1' },
  ],
  [
    'adjective',
    'adjective-declension',
    'meliōrēs',
    'comparative.accusative.masculine.plural',
    { declension: '1-2' },
    { degree: 'comparative', case: 'accusative', gender: 'masculine', number: 'plural' },
  ],
  [
    'personal pronoun',
    'pronoun-personal',
    'mihi',
    'dative.singular',
    { pronoun_type: 'personal', person: '1st' },
    { person: '1st', case: 'dative', number: 'singular', pronoun_type: 'personal' },
  ],
  [
    'gendered pronoun',
    'pronoun-gendered',
    'eārum',
    'genitive.feminine.plural',
    { pronoun_type: 'personal', person: '3rd' },
    { pronoun_type: 'personal', gender: 'feminine', case: 'genitive', number: 'plural' },
  ],
];

export const formats = ['single-field', 'step-by-step', 'require-all'] as const;
export function morphologyFixture(example: Example, mode: (typeof formats)[number]) {
  const [name, paradigm, spelling, path, metadata, expected] = example;
  const id = 'qa-' + name.replaceAll(' ', '-');
  const steps = Object.keys(expected) as FormIdentificationStep[];
  const table = path.split('.').reduceRight<unknown>((cell, field) => ({ [field]: cell }), [spelling]);
  const tableField =
    paradigm === 'verb-conjugation'
      ? 'conjugation_table'
      : paradigm === 'adjective-declension'
        ? 'degrees_table'
        : 'declension_table';
  const word = {
    id,
    data: {
      part_of_speech: paradigm.split('-')[0],
      word: spelling,
      sort_key: id,
      random_index: 0.5,
      ...metadata,
      [tableField]: table,
    },
  };
  const exercise: GeneratedFormIdentificationExercise = {
    type: 'generated-form-identification',
    id,
    title: name,
    instructions: '',
    feedbackConfig: { escalationLevels: [] },
    data: {
      mode: mode === 'single-field' ? mode : 'step-by-step',
      requireAllPrimaryAnswers: mode === 'require-all',
      generatorConfig: { collection: VOCABULARY_WORDS_COLLECTION, wordSource: 'filters', count: 1 },
      paradigmConfigs: {
        [paradigm]: {
          enabled: true,
          steps,
          filters: { search: id },
          formSelection: {
            tableType: tableTypes[paradigm],
            selectedCellPaths: [path],
          },
        },
      },
    },
  };
  return { word, exercise, expected, steps, spelling };
}
