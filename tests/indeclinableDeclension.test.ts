jest.mock('next/server', () => jest.requireActual('./helpers/routeMocks'));
jest.mock('firebase-admin/firestore', () => ({ FieldPath: { documentId: () => '__name__' } }));

let mockAdminDb: unknown = null;
const mockVerifyAdminAccess = jest.fn(async (..._args: unknown[]) => ({ uid: 'admin-1' }));

jest.mock('@/src/services/firebase-admin', () => ({
  get adminDb() {
    return mockAdminDb;
  },
}));

jest.mock('@/src/lib/verifyAdminAccess', () => ({
  AdminAccessError: jest.requireActual('@/src/lib/admin-access-error').AdminAccessError,
  verifyAdminAccess: (...args: unknown[]) => mockVerifyAdminAccess(...args),
}));

import { GET as getAdminWords, POST as createAdminWord } from '@/src/app/api/admin/words/route';
import { AdminAccessError } from '@/src/lib/admin-access-error';
import { NounSchema, AdjectiveSchema, VocabularyWordSchema } from '@/shared/types/vocabulary/schemas';
import { GeneratedExercisePreviewRequestSchema } from '@/src/lib/tests/generated-preview-schema';
import { collectGeneratedExerciseWords } from '@/src/lib/tests/generated-word-composition.server';
import {
  createGeneratedExerciseItems,
  createGeneratedFormIdentificationItems,
  narrowFormIdentificationItem,
} from '@/src/lib/tests/generated-exercises';
import { sanitizeTestDeliveryState } from '@/src/lib/tests/delivery';
import { scoreGeneratedFormIdentificationItems } from '@/src/lib/tests/grading';
import { getAcceptedAnswersForStep, getDisplayForm } from '@/src/lib/morphology/answer-spellings';
import {
  scoreSingleFieldFormIdentificationAnswer,
  validateGeneratedFormIdentificationExercise,
  validateMultiAnswerStep,
  validatePartialMultiAnswerPaths,
} from '@/src/lib/morphology/scoring';
import {
  buildIndeclinableAdjectiveDegreesTable,
  buildIndeclinableAdjectivePositiveTable,
  buildIndeclinableNounTable,
} from '@/src/utils/vocabulary/indeclinableTablePresets';
import { WordLookupService } from '@/src/services/wordLookupService';
import type { ExerciseWordResponse } from '@/src/types/api/exercise-word-responses';
import type { GeneratedFormIdentificationExercise } from '@/src/types/exercises';
import type {
  FormIdentificationItem,
  FormIdentificationStep,
  MultiAnswerFormIdentificationItem,
  SingleFieldFormIdentificationItem,
} from '@/src/types/exercises/schemas/form-identification';

type DocData = Record<string, unknown>;

function makeNounDoc(
  word: string,
  overrides: Partial<{
    translation: string;
    gender: 'neuter' | 'masculine' | 'feminine' | 'masculine-feminine' | null;
    alternate_form: string | null;
    declension: '1' | '2' | '3' | '3-istem' | '4' | '5' | 'indeclinable';
    declension_table: ReturnType<typeof buildIndeclinableNounTable>;
    _deletionPending: boolean;
  }> = {}
) {
  const declension = overrides.declension ?? 'indeclinable';
  return {
    word,
    part_of_speech: 'noun' as const,
    translation: overrides.translation ?? 'divine law',
    definitions: [overrides.translation ?? 'divine law'],
    etymology: null,
    pronunciation: null,
    type: 'core' as const,
    alternate_form: overrides.alternate_form ?? null,
    dictionary_entry: `${word} (indecl.)`,
    sort_key: word.toLowerCase(),
    random_index: 0.4,
    gender: overrides.gender === undefined ? 'neuter' : overrides.gender,
    declension,
    nominative_singular: { full_form: word, shortened_form: word },
    genitive_singular: null,
    declension_table: overrides.declension_table ?? buildIndeclinableNounTable([word], 'nom-acc-sg'),
    createdAt: '2026-10-01T00:00:00.000Z',
    updatedAt: '2026-10-01T00:00:00.000Z',
    ...(overrides._deletionPending ? { _deletionPending: true } : {}),
  };
}

function makeAdjectiveDoc(
  word: string,
  overrides: Partial<{
    translation: string;
    alternate_form: string | null;
    declension: '1-2' | '3' | 'indeclinable';
    degrees_table: ReturnType<typeof buildIndeclinableAdjectiveDegreesTable>;
    _deletionPending: boolean;
  }> = {}
) {
  const declension = overrides.declension ?? 'indeclinable';
  return {
    word,
    part_of_speech: 'adjective' as const,
    translation: overrides.translation ?? 'worthy, thrifty',
    definitions: [overrides.translation ?? 'worthy, thrifty'],
    etymology: null,
    pronunciation: null,
    type: 'core' as const,
    alternate_form: overrides.alternate_form ?? null,
    dictionary_entry: `${word} (indecl.)`,
    sort_key: word.toLowerCase(),
    random_index: 0.5,
    declension,
    dictionary_forms: [{ full_form: word, shortened_form: word }],
    degrees_table: overrides.degrees_table ?? buildIndeclinableAdjectiveDegreesTable(null, [word], 'all'),
    createdAt: '2026-10-01T00:00:00.000Z',
    updatedAt: '2026-10-01T00:00:00.000Z',
    ...(overrides._deletionPending ? { _deletionPending: true } : {}),
  };
}

function makeFormIdExercise({
  paradigm,
  steps,
  selectedCellPaths,
  mode = 'step-by-step',
  requireAllPrimaryAnswers = false,
  filters = {},
}: {
  paradigm: 'noun-declension' | 'adjective-declension';
  steps: FormIdentificationStep[];
  selectedCellPaths: string[];
  mode?: 'step-by-step' | 'single-field';
  requireAllPrimaryAnswers?: boolean;
  filters?: Record<string, string>;
}): GeneratedFormIdentificationExercise {
  return {
    id: 'ex-indecl',
    type: 'generated-form-identification',
    title: 'Indeclinables',
    instructions: '',
    feedbackConfig: { escalationLevels: [] },
    data: {
      mode,
      requireAllPrimaryAnswers,
      generatorConfig: {
        collection: 'vocabulary_words_v5',
        wordSource: 'filters',
        count: 5,
      },
      paradigmConfigs: {
        [paradigm]: {
          enabled: true,
          filters,
          formSelection: {
            tableType: paradigm === 'noun-declension' ? 'declension' : 'adjective-declension',
            selectedCellPaths,
          },
          steps,
        },
      },
    },
  };
}

function createFakeQueryDb(collections: Record<string, Array<{ id: string; data: DocData }>>) {
  const buildQuery = (
    collectionName: string,
    filters: Array<{ field: string; op: string; value: unknown }> = [],
    limitCount?: number
  ) => {
    const query = {
      select: () => query,
      orderBy: () => query,
      where: (field: string, op: string, value: unknown) =>
        buildQuery(collectionName, [...filters, { field, op, value }], limitCount),
      limit: (count: number) => buildQuery(collectionName, filters, count),
      startAfter: () => query,
      get: async () => {
        const docs = (collections[collectionName] ?? [])
          .filter(entry =>
            filters.every(filter => {
              const actual = filter.field === '__name__' ? entry.id : entry.data[filter.field];
              if (filter.op === '==') return actual === filter.value;
              if (filter.op === 'in' && Array.isArray(filter.value)) return filter.value.includes(actual);
              if (filter.op === '>=') return (actual as number | string) >= (filter.value as number | string);
              if (filter.op === '<') return (actual as number | string) < (filter.value as number | string);
              if (filter.op === '<=') return (actual as number | string) <= (filter.value as number | string);
              return true;
            })
          )
          .slice(0, limitCount ?? Number.POSITIVE_INFINITY)
          .map(entry => ({
            id: entry.id,
            exists: true,
            data: () => entry.data,
          }));
        return { docs, size: docs.length, empty: docs.length === 0 };
      },
    };
    return query;
  };

  return {
    collection: (name: string) => ({
      ...buildQuery(name),
      doc: (id?: string) => ({
        id: id ?? 'created-id',
        get: async () => {
          const found = (collections[name] ?? []).find(entry => entry.id === id);
          return { id: id ?? 'created-id', exists: Boolean(found), data: () => found?.data };
        },
      }),
    }),
  };
}

describe('indeclinable noun and adjective schemas and metadata', () => {
  it('validates indeclinable nouns and adjectives in Zod schemas', () => {
    const fas = makeNounDoc('fās');
    const frugi = makeAdjectiveDoc('frūgī');

    expect(NounSchema.parse(fas).declension).toBe('indeclinable');
    expect(AdjectiveSchema.parse(frugi).declension).toBe('indeclinable');
    expect(VocabularyWordSchema.parse(fas).part_of_speech).toBe('noun');
    expect(VocabularyWordSchema.parse(frugi).part_of_speech).toBe('adjective');
  });

  it('formats tooltip lookup data cleanly without "indeclinable declension"', () => {
    const tooltip = WordLookupService.convertToTooltipData({
      id: 'fas-1',
      word: 'fās',
      translation: 'divine law',
      part_of_speech: 'noun',
      type: 'core',
      gender: 'neuter',
      declension: 'indeclinable',
      dictionary_entry: 'fās (indecl., n.)',
    });

    expect(tooltip.declensionClass).toBe('indeclinable');
    expect(tooltip.wordType).toContain('indeclinable');
    expect(tooltip.wordType).not.toContain('indeclinable declension');
  });

  it('accepts indeclinable in generated exercise preview filter schemas', () => {
    const nounPreview = GeneratedExercisePreviewRequestSchema.safeParse({
      type: 'generated-translation',
      data: {
        generatorConfig: {
          wordSource: 'filters',
          count: 5,
          filters: { partOfSpeech: 'noun', nounDeclension: '1,indeclinable' },
        },
        posConfigs: {},
      },
    });
    const adjPreview = GeneratedExercisePreviewRequestSchema.safeParse({
      type: 'generated-form-identification',
      data: {
        generatorConfig: {
          wordSource: 'filters',
          count: 5,
          filters: { partOfSpeech: 'adjective', adjectiveDeclension: 'indeclinable' },
        },
        paradigmConfigs: {
          'adjective-declension': {
            enabled: true,
            steps: ['declension', 'case'],
            filters: { adjectiveDeclension: '3,indeclinable' },
            formSelection: { tableType: 'adjective-declension', selectedCellPaths: ['positive.nominative.masculine.singular'] },
          },
        },
      },
    });

    expect(nounPreview.success).toBe(true);
    expect(adjPreview.success).toBe(true);
  });
});

describe('form identification grading for indeclinable nouns and adjectives', () => {
  const acceptedSpellings = ['indeclinable', 'indecl.', 'indecl', 'indec.', 'indec', 'ind.', 'ind'];

  it.each(['declension', 'case', 'number', 'gender'] as const)(
    'displays "indeclinable" and accepts all abbreviations for %s',
    step => {
      expect(getDisplayForm(step, 'indeclinable')).toBe('indeclinable');
      const accepted = getAcceptedAnswersForStep(step, 'indeclinable');
      expect(accepted).toEqual(expect.arrayContaining(acceptedSpellings));
    }
  );

  it('accepts "indeclinable declension" for declension but not for regular declensions', () => {
    expect(getAcceptedAnswersForStep('declension', 'indeclinable')).toContain('indeclinable declension');
    expect(getAcceptedAnswersForStep('declension', '1')).not.toContain('indecl');
    expect(getAcceptedAnswersForStep('case', 'nominative')).not.toContain('indecl');
  });

  it('collapses defective indeclinable noun fās to 1 path across step-by-step, multi-answer, and single-field modes', () => {
    const fasWord: ExerciseWordResponse = {
      id: 'fas',
      root_word: 'fās',
      dictionary_entry: 'fās (indecl., n.)',
      selected_form: 'fās',
      part_of_speech: 'noun',
      declension: 'indeclinable',
      gender: 'neuter',
      form_path: { case: 'nominative', number: 'singular' },
      primary_form_paths: [
        { case: 'nominative', number: 'singular' },
        { case: 'accusative', number: 'singular' },
      ],
      optional_form_paths: [],
    };
    const steps: FormIdentificationStep[] = ['declension', 'case', 'number', 'gender'];

    // Step-by-step
    const stepItems = createGeneratedFormIdentificationItems(
      makeFormIdExercise({
        paradigm: 'noun-declension',
        steps,
        selectedCellPaths: ['nominative.singular', 'accusative.singular'],
      }),
      [fasWord]
    ) as FormIdentificationItem[];
    expect(stepItems.map(item => [item.step, item.correctAnswer])).toEqual([
      ['declension', 'indeclinable'],
      ['case', 'indeclinable'],
      ['number', 'indeclinable'],
      ['gender', 'neuter'],
    ]);
    expect(validateGeneratedFormIdentificationExercise('indecl.', stepItems[0]).isCorrect).toBe(true);
    expect(validateGeneratedFormIdentificationExercise('indec', stepItems[1]).isCorrect).toBe(true);
    expect(validateGeneratedFormIdentificationExercise('ind', stepItems[2]).isCorrect).toBe(true);
    expect(validateGeneratedFormIdentificationExercise('n', stepItems[3]).isCorrect).toBe(true);
    const narrowedGender = narrowFormIdentificationItem(stepItems[3], {
      declension: 'indecl',
      case: 'indeclinable',
      number: 'ind',
    });
    expect(validateGeneratedFormIdentificationExercise('neuter', narrowedGender).isCorrect).toBe(true);

    // Multi-answer mode does not demand 2 answers for nom+acc
    const multiItems = createGeneratedFormIdentificationItems(
      makeFormIdExercise({
        paradigm: 'noun-declension',
        steps,
        selectedCellPaths: ['nominative.singular', 'accusative.singular'],
        requireAllPrimaryAnswers: true,
      }),
      [fasWord]
    ) as MultiAnswerFormIdentificationItem[];
    expect(multiItems.every(item => item.expectedAnswerCount === 1)).toBe(true);
    expect(validateMultiAnswerStep('indecl', multiItems[1]).isCorrect).toBe(true);
    expect(
      validatePartialMultiAnswerPaths([['indecl'], ['indeclinable'], ['ind'], ['n']], steps, multiItems[0].primaryFormPaths)
        .isCorrect
    ).toBe(true);

    // Single-field mode has 1 expected path
    const [singleItem] = createGeneratedFormIdentificationItems(
      makeFormIdExercise({
        paradigm: 'noun-declension',
        steps,
        selectedCellPaths: ['nominative.singular', 'accusative.singular'],
        mode: 'single-field',
      }),
      [fasWord]
    ) as SingleFieldFormIdentificationItem[];
    expect(singleItem.primaryFormPaths).toHaveLength(1);
    expect(singleItem.correctAnswerDisplay).toBe('indeclinable,n');
    expect(scoreSingleFieldFormIdentificationAnswer('indecl., n', singleItem).earnedUnits).toBe(4);
    for (const answer of ['indecl.', 'indecl., m', '1, n', 'indecl., m; ind, ind, ind, m']) {
      expect(scoreSingleFieldFormIdentificationAnswer(answer, singleItem)).toEqual({ earnedUnits: 2, availableUnits: 4 });
    }
    // Three fields match the full nominative singular reading.
    expect(scoreSingleFieldFormIdentificationAnswer('indecl., nom, ind, n', singleItem).earnedUnits).toBe(3);
    expect(scoreSingleFieldFormIdentificationAnswer('indecl., n; ind, ind, ind, neut', singleItem).earnedUnits).toBe(4);
    expect(scoreSingleFieldFormIdentificationAnswer('indecl, indecl., ind, neut', singleItem)).toEqual({
      earnedUnits: 4,
      availableUnits: 4,
    });
  });

  it.each(['step-by-step', 'multi-answer', 'single-field'] as const)(
    'accepts one invariant or selected reading of fās in %s mode',
    mode => {
      const exercise = makeFormIdExercise({
        paradigm: 'noun-declension',
        steps: ['case', 'number'],
        selectedCellPaths: ['nominative.singular', 'accusative.singular'],
        mode: mode === 'single-field' ? mode : 'step-by-step',
        requireAllPrimaryAnswers: mode === 'multi-answer',
      });
      const word: ExerciseWordResponse = {
        id: 'fas',
        root_word: 'fās',
        dictionary_entry: null,
        form_path: { case: 'accusative', number: 'singular' },
        selected_form: 'fās',
        part_of_speech: 'noun',
        declension: 'indeclinable',
        primary_form_paths: [
          { case: 'nominative', number: 'singular' },
          { case: 'accusative', number: 'singular' },
        ],
      };
      function grade(parts: string[], entry = word) {
        const items = createGeneratedExerciseItems(exercise, [entry]).filter(item => 'wordId' in item);
        expect(items).toHaveLength(mode === 'single-field' ? 1 : 2);
        for (const item of items) {
          expect(item.primaryFormPaths).toHaveLength(1);
          if ('expectedAnswerCount' in item) expect(item.expectedAnswerCount).toBe(1);
          expect(item.optionalFormPaths.map(({ case: c, number }) => ({ case: c, number }))).toEqual(entry.optional_form_paths ?? []);
          expect(item.hint ?? '').not.toContain('indecl.');
        }
        const delivery = sanitizeTestDeliveryState({
          versionId: 'v1', pages: [], resolvedExercises: { [exercise.id]: { items } },
        });
        for (const prompt of delivery.resolvedExercises[exercise.id].items) {
          expect(prompt).toMatchObject({ entryPartOfSpeech: 'noun' });
          expect(prompt).not.toHaveProperty('expectedAnswerCount');
        }
        const answers = Object.fromEntries(
          items.map((item, index) => [item.id, mode === 'single-field' ? parts.join(', ') : parts[index]])
        );
        return scoreGeneratedFormIdentificationItems(exercise, answers, items).reduce(
          (sum, [, score]) => sum + score.earnedUnits,
          0
        );
      }
      expect(grade(['acc', 'sg'])).toBe(1);
      expect(grade(['nominative', 'singular'])).toBe(1);
      expect(grade(['indecl.', 'indecl'])).toBe(1);
      if (mode === 'single-field') expect(grade(['indecl.'])).toBe(1);
      expect(grade(['acc', 'pl'])).toBe(0.5);
      expect(grade(['dative', 'sg'])).toBe(0.5);
      expect(grade(['dative', 'pl'])).toBe(0);
      const withOptionalPlural = { ...word, optional_form_paths: [{ case: 'nominative', number: 'plural' }] };
      expect(grade(['nom', 'pl'], withOptionalPlural)).toBe(mode === 'step-by-step' ? 1 : 0.5);
      if (mode === 'single-field') {
        expect(grade(['indecl.; nom, pl'], withOptionalPlural)).toBe(1);
        expect(grade(['indecl.; acc, sg'])).toBe(1);
        expect(grade(['acc, sg; indecl.'])).toBe(1);
      }
      expect(grade(['indeclinable', 'indeclinable'], withOptionalPlural)).toBe(1);
    }
  );

  it.each([true, false])('keeps a same-spelling comparative reading (required = %s)', required => {
    const exercise = makeFormIdExercise({
      paradigm: 'adjective-declension',
      steps: ['degree', 'case', 'number'],
      mode: 'single-field',
      selectedCellPaths: ['positive.nominative.masculine.singular'],
    });
    const positive = { degree: 'positive', case: 'nominative', number: 'singular', gender: 'masculine' };
    const comparative = { ...positive, degree: 'comparative', case: 'accusative', number: 'plural' };
    const items = createGeneratedExerciseItems(exercise, [
      {
        id: 'adj',
        root_word: 'nēquam',
        dictionary_entry: null,
        form_path: positive,
        selected_form: 'nēquam',
        part_of_speech: 'adjective',
        declension: 'indeclinable',
        primary_form_paths: required ? [positive, comparative] : [positive],
        optional_form_paths: required ? [] : [comparative],
      },
    ]).filter(item => 'wordId' in item);
    expect(items).toHaveLength(1);
    expect(items[0].primaryFormPaths).toHaveLength(required ? 2 : 1);
    expect(required ? items[0].primaryFormPaths : items[0].optionalFormPaths).toContainEqual(comparative);
    const grade = (answer: string) =>
      scoreGeneratedFormIdentificationItems(exercise, { adj: answer }, items)[0][1].earnedUnits;
    expect(grade('pos, indecl.; comp, acc, pl')).toBe(1);
    expect(grade('pos, indecl.')).toBe(required ? 0.5 : 1);
    expect(grade('pos, indecl.; comp, indecl.')).toBeLessThan(1);
  });

  it('collapses 36-cell frūgī and 18-cell quattuor to 1 path instead of 36 or 18 answers', () => {
    const cases = ['nominative', 'genitive', 'dative', 'accusative', 'ablative', 'vocative'];
    const genders = ['masculine', 'feminine', 'neuter'];
    const all36Paths = cases.flatMap(c =>
      genders.flatMap(g =>
        ['singular', 'plural'].map(n => ({ degree: 'positive', case: c, gender: g, number: n }))
      )
    );
    const frugiWord: ExerciseWordResponse = {
      id: 'frugi',
      root_word: 'frūgī',
      dictionary_entry: 'frūgī (indecl.)',
      selected_form: 'frūgī',
      part_of_speech: 'adjective',
      declension: 'indeclinable',
      form_path: all36Paths[0],
      primary_form_paths: all36Paths,
      optional_form_paths: [],
    };
    const steps: FormIdentificationStep[] = ['declension', 'degree', 'gender', 'number', 'case'];

    const [singleItem] = createGeneratedFormIdentificationItems(
      makeFormIdExercise({
        paradigm: 'adjective-declension',
        steps,
        selectedCellPaths: ['positive.nominative.masculine.singular'],
        mode: 'single-field',
      }),
      [frugiWord]
    ) as SingleFieldFormIdentificationItem[];

    expect(singleItem.primaryFormPaths).toHaveLength(1);
    expect(singleItem.optionalFormPaths).toEqual([]);
    expect(singleItem.correctAnswerDisplay).toBe('indeclinable,pos');
    for (const answer of ['indecl.', 'indecl., comp', '1, pos']) {
      expect(scoreSingleFieldFormIdentificationAnswer(answer, singleItem)).toEqual({
        earnedUnits: 2.5,
        availableUnits: 5,
      });
    }
    expect(scoreSingleFieldFormIdentificationAnswer('indecl, pos, indecl, indecl, indecl', singleItem)).toEqual({
      earnedUnits: 5,
      availableUnits: 5,
    });
  });

  it('handles nihil / nīl as invariant while grading declined nihilī normally', () => {
    const steps: FormIdentificationStep[] = ['declension', 'case', 'number', 'gender'];
    const exercise = makeFormIdExercise({
      paradigm: 'noun-declension',
      steps,
      selectedCellPaths: ['nominative.singular', 'genitive.singular', 'accusative.singular'],
      mode: 'single-field',
    });

    const nilWord: ExerciseWordResponse = {
      id: 'nihil',
      root_word: 'nihil',
      alternate_form: 'nīl',
      dictionary_entry: 'nihil / nīl (indecl., n.)',
      selected_form: 'nīl',
      part_of_speech: 'noun',
      declension: 'indeclinable',
      gender: 'neuter',
      form_path: { case: 'nominative', number: 'singular' },
      primary_form_paths: [
        { case: 'nominative', number: 'singular' },
        { case: 'accusative', number: 'singular' },
      ],
    };
    const nihiliWord: ExerciseWordResponse = {
      ...nilWord,
      id: 'nihil-gen',
      selected_form: 'nihilī',
      form_path: { case: 'genitive', number: 'singular' },
      primary_form_paths: [{ case: 'genitive', number: 'singular' }],
    };

    const [nilItem, nihiliItem] = createGeneratedFormIdentificationItems(exercise, [
      nilWord,
      nihiliWord,
    ]) as SingleFieldFormIdentificationItem[];

    expect(nilItem.correctAnswerDisplay).toBe('indeclinable,n');
    expect(nihiliItem.correctAnswerDisplay).toBe('indeclinable,gen,s,n');
    expect(scoreSingleFieldFormIdentificationAnswer('indecl, gen, sg, n', nihiliItem)).toEqual({
      earnedUnits: 4,
      availableUnits: 4,
    });
  });

  it('keeps declined comparative nēquior and plural mīlia normal while collapsing positive nēquam and singular mīlle', () => {
    const steps: FormIdentificationStep[] = ['declension', 'degree', 'gender', 'number', 'case'];
    const exercise = makeFormIdExercise({
      paradigm: 'adjective-declension',
      steps,
      selectedCellPaths: [
        'positive.nominative.masculine.singular',
        'comparative.nominative.masculine.singular',
        'positive.nominative.neuter.plural',
      ],
      mode: 'single-field',
    });

    const nequamPos: ExerciseWordResponse = {
      id: 'nequam-pos',
      root_word: 'nēquam',
      dictionary_entry: 'nēquam (indecl.)',
      selected_form: 'nēquam',
      part_of_speech: 'adjective',
      declension: 'indeclinable',
      form_path: { degree: 'positive', gender: 'masculine', number: 'singular', case: 'nominative' },
      primary_form_paths: [
        { degree: 'positive', gender: 'masculine', number: 'singular', case: 'nominative' },
        { degree: 'positive', gender: 'feminine', number: 'plural', case: 'accusative' },
      ],
    };
    const nequiorComp: ExerciseWordResponse = {
      id: 'nequam-comp',
      root_word: 'nēquam',
      dictionary_entry: 'nēquam (indecl.)',
      selected_form: 'nēquior',
      part_of_speech: 'adjective',
      declension: 'indeclinable',
      form_path: { degree: 'comparative', gender: 'masculine', number: 'singular', case: 'nominative' },
      primary_form_paths: [{ degree: 'comparative', gender: 'masculine', number: 'singular', case: 'nominative' }],
    };
    const miliaPl: ExerciseWordResponse = {
      id: 'mille-pl',
      root_word: 'mīlle',
      dictionary_entry: 'mīlle (indecl. sg.; pl. mīlia)',
      selected_form: 'mīlia',
      part_of_speech: 'adjective',
      declension: 'indeclinable',
      form_path: { degree: 'positive', gender: 'neuter', number: 'plural', case: 'nominative' },
      primary_form_paths: [{ degree: 'positive', gender: 'neuter', number: 'plural', case: 'nominative' }],
    };

    const [posItem, compItem, miliaItem] = createGeneratedFormIdentificationItems(exercise, [
      nequamPos,
      nequiorComp,
      miliaPl,
    ]) as SingleFieldFormIdentificationItem[];

    expect(posItem.correctAnswerDisplay).toBe('indeclinable,pos');
    expect(compItem.correctAnswerDisplay).toBe('indeclinable,comp,m,s,nom');
    expect(miliaItem.correctAnswerDisplay).toBe('indeclinable,pos,n,p,nom');
  });
});

describe('generated word composition and admin API filtering for indeclinable words', () => {
  beforeEach(() => {
    mockAdminDb = null;
    mockVerifyAdminAccess.mockReset().mockResolvedValue({ uid: 'admin-1' });
  });

  it('collects indeclinable nouns and adjectives from query and pool sources while skipping _deletionPending', async () => {
    const fas = makeNounDoc('fās');
    const rosa = makeNounDoc('rosa', { declension: '1', gender: 'feminine', translation: 'rose' });
    const deletingIndecl = makeNounDoc('nefās', { _deletionPending: true });
    const quattuor = makeAdjectiveDoc('quattuor', {
      translation: 'four',
      degrees_table: {
        positive: buildIndeclinableAdjectivePositiveTable(['quattuor'], 'plural'),
        comparative: buildIndeclinableAdjectivePositiveTable([], 'clear'),
        superlative: buildIndeclinableAdjectivePositiveTable([], 'clear'),
      },
    });
    const potis = makeAdjectiveDoc('potis', { alternate_form: 'pote', translation: 'able' });

    const db = createFakeQueryDb({
      vocabulary_words_v5: [
        { id: 'fas', data: fas },
        { id: 'rosa', data: rosa },
        { id: 'nefas', data: deletingIndecl },
        { id: 'quattuor', data: quattuor },
        { id: 'potis', data: potis },
      ],
      vocabulary_pools: [
        {
          id: 'pool-1',
          data: {
            name: 'Indeclinables',
            wordDocIds: ['fas', 'rosa', 'nefas', 'quattuor', 'potis'],
          },
        },
      ],
    });

    const nounExercise = makeFormIdExercise({
      paradigm: 'noun-declension',
      steps: ['declension', 'case', 'number', 'gender'],
      selectedCellPaths: ['nominative.singular'],
      filters: { nounDeclension: 'indeclinable' },
    });

    const fromQuery = await collectGeneratedExerciseWords({
      db: db as never,
      collection: 'vocabulary_words_v5',
      specs: [
        {
          id: 'noun-declension',
          partOfSpeech: 'noun',
          filters: { nounDeclension: 'indeclinable' },
          tableType: 'declension',
          formSelection: { tableType: 'declension', selectedCellPaths: ['nominative.singular'] },
          steps: ['declension', 'case', 'number', 'gender'],
          paradigm: 'noun-declension',
        },
      ],
      count: 5,
      exercise: nounExercise,
    });

    expect(fromQuery.words.map(word => word.id)).toEqual(['fas']);
    expect(fromQuery.words[0]).toMatchObject({ declension: 'indeclinable', selected_form: 'fās' });

    const adjExercise = makeFormIdExercise({
      paradigm: 'adjective-declension',
      steps: ['declension', 'degree', 'case'],
      selectedCellPaths: ['positive.nominative.masculine.plural'],
      filters: { adjectiveDeclension: 'indeclinable' },
    });

    const fromPool = await collectGeneratedExerciseWords({
      db: db as never,
      collection: 'vocabulary_words_v5',
      poolId: 'pool-1',
      specs: [
        {
          id: 'adjective-declension',
          partOfSpeech: 'adjective',
          filters: { adjectiveDeclension: 'indeclinable' },
          tableType: 'adjective-declension',
          formSelection: {
            tableType: 'adjective-declension',
            selectedCellPaths: ['positive.nominative.masculine.plural'],
          },
          steps: ['declension', 'degree', 'case'],
          paradigm: 'adjective-declension',
        },
      ],
      count: 5,
      exercise: adjExercise,
    });

    expect(fromPool.words.map(word => word.id).sort()).toEqual(['potis', 'quattuor']);
    const mappedPotis = fromPool.words.find(word => word.id === 'potis');
    expect(mappedPotis && 'alternate_form' in mappedPotis ? mappedPotis.alternate_form : undefined).toBe('pote');
  });

  it('filters /api/admin/words GET by nounDeclension and adjectiveDeclension and rejects unauthorized callers', async () => {
    const whereCalls: unknown[][] = [];
    const query = {
      select: () => query,
      orderBy: () => query,
      where: (...args: unknown[]) => {
        whereCalls.push(args);
        return query;
      },
      limit: () => query,
      get: async () => ({
        docs: [{ id: 'fas', data: () => makeNounDoc('fās') }],
      }),
    };
    mockAdminDb = { collection: () => query };

    const nounRes = (await getAdminWords({
      url: 'http://localhost/api/admin/words?wordType=noun&nounDeclension=indeclinable',
    } as never)) as unknown as { status: number; body: { data: { words: Array<{ id: string }> } } };
    expect(nounRes.status).toBe(200);
    expect(whereCalls).toContainEqual(['part_of_speech', '==', 'noun']);
    expect(whereCalls).toContainEqual(['declension', '==', 'indeclinable']);

    whereCalls.length = 0;
    const adjRes = (await getAdminWords({
      url: 'http://localhost/api/admin/words?wordType=adjective&adjectiveDeclension=3,indeclinable',
    } as never)) as unknown as { status: number };
    expect(adjRes.status).toBe(200);
    expect(whereCalls).toContainEqual(['part_of_speech', '==', 'adjective']);
    expect(whereCalls).toContainEqual(['declension', 'in', ['3', 'indeclinable']]);

    mockVerifyAdminAccess.mockRejectedValueOnce(new AdminAccessError('Forbidden', 403));
    const denied = (await createAdminWord({
      json: async () => makeNounDoc('fās'),
    } as never)) as unknown as { status: number };
    expect(denied.status).toBe(403);
  });
});
