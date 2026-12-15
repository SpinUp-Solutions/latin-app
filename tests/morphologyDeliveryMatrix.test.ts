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
it.each(formats)('grades ambiguous rosae in %s, including wrong combinations', async mode => {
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
    if (mode === 'single-field') grade([first], Math.max(genitive(first), nominative(first)));
    for (const second of guesses) {
      // Repeating a whole entry counts once in All fields together. Require All keeps the two positions.
      if (mode === 'single-field' && first === second)
        grade([first, second], Math.max(genitive(first), nominative(first)));
      else grade([first, second], Math.max(genitive(first) + nominative(second), nominative(first) + genitive(second)));
    }
  }
});
