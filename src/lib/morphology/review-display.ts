import type {
  FormIdentificationItem,
  MultiAnswerFormIdentificationItem,
  SingleFieldFormIdentificationItem,
} from '@/src/types/exercises/schemas/form-identification';
import { requiredReadings, type Reading } from './answer-key';
import { getAcceptedAnswersForStep } from './answer-spellings';
import { compactReadingSteps } from './readings';
import { entryExamples } from './entry-eligibility';
import { validatePartialMultiAnswerPaths } from './require-all';

/** In practice, show the current field only, in the order established by earlier steps. */
export function stepCorrection(item: MultiAnswerFormIdentificationItem, previous: string[][]) {
  if (!item.entryPartOfSpeech) return item.correctAnswerDisplay;
  const example = entryExamples(item.entryPartOfSpeech, [item.step], true);
  const readings = previous.length
    ? validatePartialMultiAnswerPaths(
        previous,
        item.steps.slice(0, item.stepIndex),
        item.primaryFormPaths,
        item.readingAlternatives
      ).orderedReadings
    : item.primaryFormPaths;
  return readings.map(example).join('; ');
}

/** Show a single dropdown label when every spelling refers to Indeclinable.
 * Keep earlier attempts' concrete alternatives when their frozen key allows them. */
export function reviewStepKey(
  item: FormIdentificationItem,
  key: Pick<FormIdentificationItem, 'correctAnswer' | 'acceptedAnswers'> = item
) {
  if (item.entryPartOfSpeech && key.correctAnswer === 'indeclinable') {
    const aliases = getAcceptedAnswersForStep(item.step, 'indeclinable');
    if (key.acceptedAnswers.every(value => aliases.includes(value))) {
      return { correctAnswer: 'Indeclinable', acceptedAnswers: ['Indeclinable'] };
    }
  }
  return key;
}

export function reviewAnswerDisplay(
  item: MultiAnswerFormIdentificationItem | SingleFieldFormIdentificationItem,
  orderedReadings?: Reading[]
) {
  const stepByStep = 'step' in item;
  const steps = stepByStep && !item.readingAlternatives ? [item.step] : item.steps;
  const example = item.entryPartOfSpeech ? entryExamples(item.entryPartOfSpeech, steps, stepByStep) : null;
  if (!example && !item.readingAlternatives) return item.correctAnswerDisplay;
  // Show the same case/number pairs used for scoring, in the student's order.
  // Legacy items with several alternatives still show every accepted option.
  const slots =
    stepByStep && orderedReadings && !item.readingAlternatives
      ? orderedReadings.map(path => [path])
      : requiredReadings(item);
  const readings = slots.map(slot => {
    const options = slot.map(
      path =>
        example?.(path) ??
        compactReadingSteps(item.steps, path)
          .map(step => path[step])
          .join(', ')
    );
    return [...new Set(options)].join(' or ');
  });
  const display = readings.join('; ');
  return stepByStep && item.readingAlternatives ? `${item.steps.join(', ')}: ${display}` : display;
}
