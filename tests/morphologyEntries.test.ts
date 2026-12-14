import { createGeneratedFormIdentificationItems } from '@/src/lib/morphology/items';
import { sanitizeTestDeliveryState } from '@/src/lib/tests/delivery';
import { examples, morphologyFixture } from './helpers/morphologyExamples';
import {
  changeEntry,
  entryOptions,
  entryValue,
  isEntryFieldLocked,
  restoreEntries,
  serializeEntries,
  type MorphologyEntry,
} from '@/src/lib/morphology/entries';
import { dropdownPartOfSpeech } from '@/src/lib/morphology/entry-eligibility';
import { scoreSingleFieldFormIdentificationAnswer } from '@/src/lib/morphology/scoring';
import { reviewAnswerDisplay } from '@/src/lib/morphology/review-display';
import { getAcceptedAnswersForStep } from '@/src/lib/morphology/answer-spellings';
import type {
  FormIdentificationStep,
  SingleFieldFormIdentificationItem,
} from '@/src/types/exercises/schemas/form-identification';
import type { MorphologyAnswerKey } from '@/src/lib/morphology/answer-key';

const item: SingleFieldFormIdentificationItem = {
  id: 'rosa',
  wordId: 'rosa',
  word: 'rosa',
  root_word: 'rosa',
  selected_form: 'rosae',
  dictionary_entry: null,
  hasSelectedForm: true,
  steps: ['case', 'number'],
  correctAnswerDisplay: 'nom,pl;gen,sg',
  primaryFormPaths: [
    { case: 'nominative', number: 'plural' },
    { case: 'genitive', number: 'singular' },
  ],
  optionalFormPaths: [{ case: 'dative', number: 'singular' }],
  entryPartOfSpeech: 'noun',
};
const required = [
  { values: { case: 'genitive', number: 'singular' } },
  { values: { case: 'nominative', number: 'plural' } },
];
const grade = (text: string, prompt = item) => scoreSingleFieldFormIdentificationAnswer(text, prompt).earnedUnits;

it('uses the dropdown labels for newly submitted review and PDF keys without rewriting legacy displays', () => {
  expect(reviewAnswerDisplay(item)).toBe('2 readings required: Nominative, Plural; Genitive, Singular');
  expect(reviewAnswerDisplay({ ...item, entryPartOfSpeech: undefined })).toBe(item.correctAnswerDisplay);
});

it.each([
  [required, 4],
  [required.slice(0, 1), 2],
  [[...required, required[0]], 4],
  [[...required, { values: { case: 'dative', number: 'singular' } }], 4],
  [[...required, { values: { case: 'ablative', number: 'plural' } }], 8 / 3],
  [[{ values: { case: 'genitive', number: 'plural' } }, { values: { case: 'nominative', number: 'singular' } }], 2],
  [[{ values: { number: 'plural' } }, { values: {} }], 1],
] as [MorphologyEntry[], number][])('grades dropdown entries like the frozen reading key: %j', (entries, earned) => {
  const serialized = serializeEntries(entries, item.steps, 'noun');
  expect(grade(serialized)).toBeCloseTo(earned);
  expect(serializeEntries(restoreEntries(serialized, item.steps, 'noun')!, item.steps, 'noun')).toEqual(serialized);
});

it('lets students choose indeclinable for an ordinary noun without awarding its case or number', () => {
  const wrong = changeEntry({ values: {} }, 'number', 'indeclinable', 'noun');
  expect(isEntryFieldLocked(wrong, 'case', 'noun')).toBe(true);
  expect(grade(serializeEntries([wrong], item.steps, 'noun'))).toBe(0);
});

it('keeps noun gender and adjective degree independent of the indeclinable decision', () => {
  const previous = { values: { case: 'nominative', number: 'plural', gender: 'neuter', degree: 'positive' } };
  const noun = changeEntry(previous, 'case', 'indeclinable', 'noun');
  const adj = changeEntry(previous, 'number', 'indeclinable', 'adjective');
  expect(isEntryFieldLocked(noun, 'case', 'noun')).toBe(false);
  expect(isEntryFieldLocked(noun, 'number', 'noun')).toBe(true);
  expect(entryValue(noun, 'gender', 'noun')).toBe('neuter');
  expect(entryValue(adj, 'gender', 'adjective')).toBe('indeclinable');
  expect(entryValue(adj, 'degree', 'adjective')).toBe('positive');
  expect(entryValue(changeEntry(noun, 'case', 'accusative', 'noun'), 'number', 'noun')).toBe('plural');
});

it('keeps concrete case and number choices available for a declined form of an indeclinable noun', () => {
  const steps: FormIdentificationStep[] = ['declension', 'case', 'number', 'gender'];
  const prompt = {
    ...item,
    steps,
    primaryFormPaths: [{ declension: 'indeclinable', case: 'genitive', number: 'singular', gender: 'neuter' }],
    optionalFormPaths: [],
  };
  const lexical = changeEntry(
    { values: { case: 'genitive', number: 'singular', gender: 'neuter' } },
    'declension',
    'indeclinable declension',
    'noun'
  );
  expect(isEntryFieldLocked(lexical, 'case', 'noun')).toBe(false);
  expect(grade(serializeEntries([lexical], steps, 'noun'), prompt)).toBe(4);
  const invariant = changeEntry(lexical, 'declension', 'indeclinable', 'noun');
  const invariantKey = {
    ...prompt,
    primaryFormPaths: [{ declension: 'indeclinable', case: 'indeclinable', number: 'indeclinable', gender: 'neuter' }],
  };
  const restored = restoreEntries(serializeEntries([invariant], steps, 'noun'), steps, 'noun')![0];
  expect(isEntryFieldLocked(restored, 'case', 'noun')).toBe(true);
  expect(grade(serializeEntries([restored], steps, 'noun'), invariantKey)).toBe(4);
});

it('grades an expanded dropdown entry and an older compact response identically', () => {
  const steps: FormIdentificationStep[] = ['declension', 'case', 'number'];
  const prompt = {
    ...item,
    steps,
    primaryFormPaths: [{ declension: 'indeclinable', case: 'indeclinable', number: 'indeclinable' }],
    optionalFormPaths: [],
  };
  const invariant = changeEntry({ values: {} }, 'case', 'indeclinable', 'noun');
  const encoded = serializeEntries([invariant], steps, 'noun');
  expect(encoded).toBe('indeclinable, indeclinable, indeclinable');
  expect(grade(encoded, prompt)).toBe(3);
  expect(grade('indeclinable, , ', { ...prompt, entryPartOfSpeech: undefined })).toBe(3);
  expect(grade('indecl.', { ...prompt, entryPartOfSpeech: undefined })).toBe(3);
});

it('offers accepted spelling values for domain keys whose wire spellings differ', () => {
  for (const [step, value, selection] of [
    ['gender', 'masculine-feminine', 'm/f'],
    ['tense', 'future_perfect', 'future perfect'],
    ['declension', '3-istem', '3-istem'],
    ['conjugation', '3io', '3io'],
  ] as const) {
    const pos = step === 'declension' || step === 'gender' ? 'noun' : 'verb';
    expect(entryOptions(step, pos, [step]).some(o => o.value === selection)).toBe(true);
    expect(getAcceptedAnswersForStep(step, value)).toContain(selection);
  }
  expect(entryOptions('gender', 'noun', ['case', 'gender']).some(o => o.value === 'indeclinable')).toBe(false);
});

it('keeps a playable text input when even an optional saved reading has an uncatalogued value', () => {
  const key: MorphologyAnswerKey = {
    steps: ['case'],
    required: [{ preferred: { case: 'nominative' }, alternatives: [] }],
    optional: [{ case: 'legacy-value' }],
  };
  expect(dropdownPartOfSpeech('noun', key)).toBeUndefined();
  expect(dropdownPartOfSpeech('noun', { ...key, optional: [] })).toBe('noun');
});

it('keeps old free text editable without truncating, replacing or silently normalizing the student’s guesses', () => {
  for (const saved of ['nom,sg', 'nominative, singular, extra', 'typo, plural', 'nominative, plural; ;']) {
    expect(restoreEntries(saved, item.steps, 'noun')).toBeNull();
  }
  for (const saved of ['', 'nominative, plural', ', singular', 'genitive, ; , plural']) {
    expect(restoreEntries(saved, item.steps, 'noun')).not.toBeNull();
  }
});

it('restores indeclinable entries only when the linked fields can be selected together', () => {
  const steps = ['case', 'number', 'gender'] as const;
  const declensionSteps = ['declension', 'case', 'number'] as const;
  expect(restoreEntries('indeclinable, plural, feminine', steps, 'noun')).toBeNull();
  expect(restoreEntries('indeclinable, indeclinable, neuter', steps, 'noun')).not.toBeNull();
  expect(restoreEntries('indeclinable declension, nominative, singular', declensionSteps, 'noun')).not.toBeNull();
});

it('does not couple gender and number on a participle or a gendered pronoun', () => {
  for (const pos of ['verb', 'pronoun'] as const) {
    for (const step of ['case', 'number', 'gender'] as const) {
      expect(entryOptions(step, pos, ['case', 'number', 'gender']).map(option => option.value)).not.toContain(
        'indeclinable'
      );
    }
  }
});

it('delivers an out-of-catalogue saved noun value as a playable legacy text prompt', () => {
  const { exercise } = morphologyFixture(examples.find(example => example[0] === 'noun')!, 'single-field');
  const [resolved] = createGeneratedFormIdentificationItems(exercise, [
    {
      id: 'legacy',
      root_word: 'rosa',
      dictionary_entry: null,
      selected_form: 'rosā',
      part_of_speech: 'noun',
      declension: 'old classification',
      gender: 'feminine',
      form_path: { case: 'ablative', number: 'singular' },
    },
  ]);
  if (!('steps' in resolved) || 'step' in resolved) throw new Error('Expected a single-field item');
  const publicState = sanitizeTestDeliveryState({
    versionId: 'v1',
    pages: [],
    resolvedExercises: { exercise: { items: [resolved] } },
  });
  expect(publicState.resolvedExercises.exercise.items[0]).not.toHaveProperty('entryPartOfSpeech');
  expect(JSON.stringify(publicState)).not.toContain('old classification');
  expect(grade('sg, abl, f, old classification', resolved)).toBe(4);
});

it('retains the text editor for a legacy mixed reading the dropdowns cannot express together', () => {
  const key: MorphologyAnswerKey = {
    steps: ['case', 'number'],
    required: [
      {
        preferred: { case: 'indeclinable', number: 'plural' },
        alternatives: [],
      },
    ],
    optional: [],
  };
  expect(dropdownPartOfSpeech('adjective', key)).toBeUndefined();
});
