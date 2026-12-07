import { examples, formats, morphologyFixture } from './helpers/morphologyExamples';
import { collectWordsForGeneratedExerciseRequest } from '@/src/lib/tests/generated-word-loader.server';
import { scoreGeneratedFormIdentificationItems } from '@/src/lib/tests/grading';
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
      expect(prompt).toMatchObject({ selected_form: spelling, expectedAnswerCount: 1 });
      if (mode === 'single-field') expect(prompt).toHaveProperty('entryPartOfSpeech', word.data.part_of_speech);
      else expect(prompt).not.toHaveProperty('entryPartOfSpeech');
      for (const field of [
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
