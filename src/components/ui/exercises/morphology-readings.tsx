import { requiredReadings, type Reading } from '@/src/lib/morphology/answer-key';
import { entryExamples } from '@/src/lib/morphology/entry-eligibility';
import { formatSingleFieldReadings } from '@/src/lib/morphology/readings';
import { evaluateReadings } from '@/src/lib/morphology/scoring';
import type { ResolvedFormIdentificationItem } from '@/src/lib/morphology/items';
import type { FormIdentificationStep } from '@/src/types/exercises/schemas/form-identification';

/** Teacher preview and revealed practice corrections only. Live tests do not have a key. */
export function MorphologyReadings({
  item,
  steps,
  answer,
}: {
  item: ResolvedFormIdentificationItem;
  steps: FormIdentificationStep[];
  answer?: string;
}) {
  const slots = requiredReadings(item);
  const example = item.entryPartOfSpeech ? entryExamples(item.entryPartOfSpeech, steps, 'step' in item) : undefined;
  const display = (path: Reading) => example?.(path) ?? formatSingleFieldReadings(steps, [path]);
  const result = answer !== undefined && !('step' in item) ? evaluateReadings(answer, item) : null;
  const optional = item.optionalFormPaths.filter((_, index) => !result || result.optional.has(index));
  const anyReading = 'acceptedAnswers' in item;
  const label = (index: number) => {
    if (result) return result.matched.has(index) ? 'Matched:' : 'Still needed:';
    if (anyReading && slots.length > 1) return `Option ${index + 1}:`;
    return slots.length === 1 ? 'Answer:' : `Reading ${index + 1}:`;
  };
  return (
    <div className="space-y-1 text-sm">
      {slots.map((readings, index) => (
        <div key={index}>
          <strong>{label(index)}</strong> {readings.map(display).join(' or ')}
        </div>
      ))}
      {result && result.matched.size === slots.length && result.score.earnedUnits < result.score.availableUnits && (
        <p>All required readings matched, but extra incorrect entries lowered your score.</p>
      )}
      {optional.length > 0 && (
        <div>
          <strong>{anyReading ? 'Also accepted:' : 'Valid but not required:'}</strong>{' '}
          {optional.map(display).join('; ')}
          {!anyReading && (
            <p className="text-xs">
              {example && !('step' in item)
                ? 'These readings don’t replace required entries or count as extra guesses.'
                : 'These readings don’t replace required answers.'}
            </p>
          )}
        </div>
      )}
    </div>
  );
}
