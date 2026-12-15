import {
  buildIndeclinableAdjectiveDegreesTable,
  buildIndeclinableNounTable,
} from '@/src/utils/vocabulary/indeclinableTablePresets';
import { examples, formats, morphologyFixture } from './helpers/morphologyExamples';
import { collectWordsForGeneratedExerciseRequest } from '@/src/lib/tests/generated-word-loader.server';
import { gradeGeneratedFormIdentification, scoreGeneratedFormIdentificationItems } from '@/src/lib/tests/grading';
import { sanitizeTestDeliveryState } from '@/src/lib/tests/delivery';
import { createFakeGeneratedWordDb } from './helpers/fakeGeneratedWordFirestore';

jest.mock('firebase-admin/firestore', () => ({ FieldPath: { documentId: () => '__name__' } }));

describe.each(examples)('%s', (...example) => {
  it.each(formats)('resolves, delivers and grades %s', async mode => {
    const { word, exercise, steps, spelling, expected } = morphologyFixture(example, mode);
    const db = createFakeGeneratedWordDb({ words: [word] });
    const generated = await collectWordsForGeneratedExerciseRequest(db as never, exercise);
    const items = generated.items.filter(item => 'wordId' in item);
    expect(items.map(item => item.id)).toEqual(
      mode === 'single-field' ? [word.id] : steps.map(step => word.id + '-' + step)
    );
    const delivery = sanitizeTestDeliveryState({
      versionId: 'v1',
      pages: [],
      resolvedExercises: { exercise: { items } },
    });
    for (const prompt of delivery.resolvedExercises.exercise.items) {
      expect(prompt).toMatchObject({ selected_form: spelling, entryPartOfSpeech: word.data.part_of_speech });
      for (const field of [
        'expectedAnswerCount',
        'primaryFormPaths',
        'optionalFormPaths',
        'acceptedAnswers',
        'readingAlternatives',
        'correctAnswerDisplay',
      ]) {
        expect(prompt).not.toHaveProperty(field);
      }
    }
    const answers = Object.fromEntries(
      items.map(item => [item.id, 'step' in item ? expected[item.step]! : Object.values(expected).join(',')])
    );
    const score = scoreGeneratedFormIdentificationItems(exercise, answers, items);
    expect(score.reduce((sum, [, part]) => sum + part.earnedUnits, 0)).toBeCloseTo(1);
    expect(scoreGeneratedFormIdentificationItems(exercise, {}, items).every(([, part]) => part.earnedUnits === 0)).toBe(
      true
    );
  });
});

// Check every case/number pair against a hand-written key independent of the generated readings.
// The teacher selected genitive singular and nominative plural. The other two cells are optional.
async function rosae(mode: (typeof formats)[number]) {
  const { word, exercise } = morphologyFixture(
    examples.find(([name]) => name === 'noun')!,
    mode
  );
  const config = exercise.data.paradigmConfigs['noun-declension']!;
  config.steps = ['case', 'number'];
  config.formSelection!.selectedCellPaths = ['genitive.singular', 'nominative.plural'];
  const declension_table = {
    genitive: { singular: ['rosae'] },
    dative: { singular: ['rosae'] },
    nominative: { plural: ['rosae'] },
    vocative: { plural: ['rosae'] },
  };
  const db = createFakeGeneratedWordDb({
    words: [{ id: word.id, data: { ...word.data, word: 'rosa', declension_table } }],
  });
  const generated = await collectWordsForGeneratedExerciseRequest(db as never, exercise);
  const items = generated.items.filter(item => 'wordId' in item);
  return { word, exercise, items };
}

it.each(formats)('grades ambiguous rosae in %s, including wrong combinations', async mode => {
  const { word, exercise, items } = await rosae(mode);
  const cases = ['nominative', 'genitive', 'dative', 'accusative', 'ablative', 'vocative', 'locative'];
  const guesses = cases.flatMap(c => ['singular', 'plural'].map(n => [c, n]));
  const grade = (rows: string[][], expected: number) => {
    const answers =
      mode === 'single-field'
        ? { [word.id]: rows.map(row => row.join(', ')).join('; ') }
        : {
            [word.id + '-case']: rows.map(row => row[0]).join('; '),
            [word.id + '-number']: rows.map(row => row[1]).join('; '),
          };
    const result = gradeGeneratedFormIdentification(exercise, { type: exercise.type, answers }, items, 4);
    expect({ answers, points: result.awardedPoints }).toEqual({ answers, points: expected });
  };
  const genitive = ([c, n]: string[]) => Number(c === 'genitive') + Number(n === 'singular');
  const nominative = ([c, n]: string[]) => Number(c === 'nominative') + Number(n === 'plural');
  for (const first of guesses) {
    if (mode === 'step-by-step') {
      const [c, n] = first;
      // Only a correct case narrows the next step. Otherwise either number is possible.
      if (c === 'genitive' || c === 'dative') grade([first], n === 'singular' ? 4 : 2);
      else if (c === 'nominative' || c === 'vocative') grade([first], n === 'plural' ? 4 : 2);
      else grade([first], 2);
      continue;
    }
    grade([first], Math.max(genitive(first), nominative(first)));
    for (const second of guesses) {
      // Repeating a whole entry counts once in All fields together. Require All keeps the two positions.
      if (mode === 'single-field' && first === second)
        grade([first, second], Math.max(genitive(first), nominative(first)));
      else grade([first, second], Math.max(genitive(first) + nominative(second), nominative(first) + genitive(second)));
    }
  }
});

it('scores every three-position combination of missing, repeated, crossed and extra answers in Require All', async () => {
  const { exercise, items } = await rosae('require-all');
  const triples = (choices: string[]) => choices.flatMap(a => choices.flatMap(b => choices.map(c => [a, b, c])));
  const cases = triples(['', 'genitive', 'nominative', 'dative', 'ablative', 'indeclinable']);
  const numbers = triples(['', 'singular', 'plural', 'indeclinable']);
  // Independent oracle: try the six ways the two readings can occupy three positions.
  // Three filled answers cancel that step only. Ties favor the earlier step (case).
  for (const c of cases) {
    for (const n of numbers) {
      let bestCase = 0;
      let bestTotal = 0;
      for (const [gen, nom] of [
        [0, 1],
        [1, 0],
        [0, 2],
        [2, 0],
        [1, 2],
        [2, 1],
      ]) {
        const casePoints = c.every(Boolean) ? 0 : Number(c[gen] === 'genitive') + Number(c[nom] === 'nominative');
        const numberPoints = n.every(Boolean) ? 0 : Number(n[gen] === 'singular') + Number(n[nom] === 'plural');
        const total = casePoints + numberPoints;
        if (total > bestTotal || (total === bestTotal && casePoints > bestCase)) {
          bestTotal = total;
          bestCase = casePoints;
        }
      }
      const answers = { [items[0].id]: c.join('; '), [items[1].id]: n.join('; ') };
      const marks = scoreGeneratedFormIdentificationItems(exercise, answers, items).map(
        ([, score]) => score.earnedUnits * 4
      );
      expect({ answers, marks }).toEqual({ answers, marks: [bestCase, bestTotal - bestCase] });
    }
  }
});

describe.each(['noun', 'adjective'] as const)('invariant %s', part => {
  it.each(formats)('only accepts Indeclinable across selected and unselected cells in %s', async mode => {
    const { word, exercise } = morphologyFixture(
      examples.find(([name]) => name === part)!,
      mode
    );
    const noun = part === 'noun';
    const spelling = noun ? 'fās' : 'frūgī';
    const config = exercise.data.paradigmConfigs[noun ? 'noun-declension' : 'adjective-declension']!;
    config.steps = noun ? ['case', 'number'] : ['case', 'number', 'gender'];
    config.formSelection!.selectedCellPaths = noun
      ? ['nominative.singular', 'accusative.singular']
      : ['positive.nominative.masculine.singular', 'positive.accusative.feminine.plural'];
    const table = noun
      ? { declension_table: buildIndeclinableNounTable([spelling], 'all') }
      : { degrees_table: buildIndeclinableAdjectiveDegreesTable(null, [spelling], 'all') };
    const db = createFakeGeneratedWordDb({
      words: [{ id: word.id, data: { ...word.data, word: spelling, declension: 'indeclinable', ...table } }],
    });
    const generated = await collectWordsForGeneratedExerciseRequest(db as never, exercise);
    const items = generated.items.filter(item => 'wordId' in item);
    expect(items).toHaveLength(mode === 'single-field' ? 1 : config.steps.length);
    const grade = (parts: string[]) => {
      const answers = Object.fromEntries(
        items.map((item, index) => [item.id, mode === 'single-field' ? parts.join(', ') : parts[index]])
      );
      return gradeGeneratedFormIdentification(exercise, { type: exercise.type, answers }, items, 1).awardedPoints;
    };
    expect(grade(config.steps.map(() => 'indeclinable'))).toBe(1);
    for (const c of ['nominative', 'genitive', 'dative', 'accusative', 'ablative', 'vocative', 'locative']) {
      for (const n of ['singular', 'plural']) {
        if (noun) expect(grade([c, n])).toBe(0);
        else for (const gender of ['masculine', 'feminine', 'neuter', 'm/f']) expect(grade([c, n, gender])).toBe(0);
      }
    }
  });
});
