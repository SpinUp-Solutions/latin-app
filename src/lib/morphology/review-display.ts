import type {
  MultiAnswerFormIdentificationItem,
  SingleFieldFormIdentificationItem,
} from '@/src/types/exercises/schemas/form-identification';
import { requiredReadings } from './answer-key';
import { compactReadingSteps } from './readings';
import { entryExamples } from './entry-eligibility';
import { validatePartialMultiAnswerPaths } from './scoring';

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

export function reviewAnswerDisplay(item: MultiAnswerFormIdentificationItem | SingleFieldFormIdentificationItem) {
  const stepByStep = 'step' in item;
  const steps = stepByStep && !item.readingAlternatives ? [item.step] : item.steps;
  const example = item.entryPartOfSpeech ? entryExamples(item.entryPartOfSpeech, steps, stepByStep) : null;
  if (!example && !item.readingAlternatives) return item.correctAnswerDisplay;
  const readings = requiredReadings(item).map(slot => {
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
