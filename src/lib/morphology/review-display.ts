import type {
  MultiAnswerFormIdentificationItem,
  SingleFieldFormIdentificationItem,
} from '@/src/types/exercises/schemas/form-identification';
import { requiredReadings } from './answer-key';
import { compactReadingSteps } from './readings';

export function reviewAnswerDisplay(item: MultiAnswerFormIdentificationItem | SingleFieldFormIdentificationItem) {
  if (!item.readingAlternatives) return item.correctAnswerDisplay;
  const readings = requiredReadings(item).map(slot => {
    const options = slot.map(path =>
      compactReadingSteps(item.steps, path)
        .map(step => path[step])
        .join(', ')
    );
    return [...new Set(options)].join(' or ');
  });
  const display = readings.join('; ');
  return 'step' in item ? `${item.steps.join(', ')}: ${display}` : display;
}

/** The persisted submitted-review contract carries display text only. Both review renderers use its original label. */
export function showsReadingExamples(item: { correctAnswerDisplay: string }) {
  return item.correctAnswerDisplay.includes('indeclinable');
}
