import type {
  MultiAnswerFormIdentificationItem,
  SingleFieldFormIdentificationItem,
} from '@/src/types/exercises/schemas/form-identification';
import { requiredReadings } from './answer-key';
import { compactReadingSteps } from './readings';
import { entryExamples } from './entry-eligibility';

export function reviewAnswerDisplay(item: MultiAnswerFormIdentificationItem | SingleFieldFormIdentificationItem) {
  const example =
    'entryPartOfSpeech' in item && item.entryPartOfSpeech ? entryExamples(item.entryPartOfSpeech, item.steps) : null;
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
  if (example && readings.length > 1) return `${readings.length} readings required: ${display}`;
  return 'step' in item ? `${item.steps.join(', ')}: ${display}` : display;
}
