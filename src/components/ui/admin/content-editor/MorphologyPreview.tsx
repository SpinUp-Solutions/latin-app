import { Card, CardContent } from '@/src/components/ui/card';
import type { ResolvedGeneratedItem, ResolvedFormIdentificationItem } from '@/src/lib/tests/generated-exercises';
import { requiredReadings } from '@/src/lib/morphology/answer-key';
import { formatSingleFieldReadings } from '@/src/lib/morphology/readings';

/** Show one card per occurrence, even when two occurrences come from the same vocabulary document. */
export function MorphologyPreview({ items }: { items: ResolvedGeneratedItem[] }) {
  const words = new Map<string, ResolvedFormIdentificationItem[]>();
  for (const item of items) {
    if (!('wordId' in item)) continue;
    const steps = words.get(item.wordId);
    if (steps) steps.push(item);
    else words.set(item.wordId, [item]);
  }

  return [...words.values()].map(group => {
    const first = group[0];
    const steps = 'steps' in first ? first.steps : group.flatMap(item => ('step' in item ? [item.step] : []));
    const slots = requiredReadings(first);
    const anyReading = 'acceptedAnswers' in first;
    const requiredCount = anyReading ? 1 : slots.length;
    return (
      <Card key={first.wordId}>
        <CardContent className="p-3 space-y-1">
          <div className="font-medium">
            {first.hasSelectedForm ? first.selected_form : first.dictionary_entry || first.selected_form}
          </div>
          {first.hasSelectedForm && first.selected_form !== first.root_word && (
            <div className="text-xs text-gray-500">Root: {first.dictionary_entry || first.root_word}</div>
          )}
          <div className="text-sm">
            {requiredCount} {requiredCount === 1 ? 'reading' : 'readings'} required ·{' '}
            {steps.map(step => step.replace(/_/g, ' ')).join(', ')}
          </div>
          {'entryPartOfSpeech' in first && first.entryPartOfSpeech && (
            <p className="text-xs text-gray-500">
              Students start with Entry 1 and use Add entry for each further reading.
            </p>
          )}
          <ol className="text-sm">
            {slots.map((readings, index) => (
              <li key={index}>
                <strong>{slots.length === 1 ? 'Answer:' : `Reading ${index + 1}:`}</strong>{' '}
                {readings.map(path => formatSingleFieldReadings(steps, [path])).join(' or ')}
              </li>
            ))}
          </ol>
          {first.optionalFormPaths.length > 0 && (
            <div className="text-sm">
              <strong>Optional:</strong> {formatSingleFieldReadings(steps, first.optionalFormPaths)}
              <span className="block text-xs">
                {anyReading ? 'These readings are also accepted.' : 'These readings are outside the required answers.'}
              </span>
            </div>
          )}
          {'step' in first && (
            <details className="text-sm">
              <summary>{anyReading ? 'Accepted spellings by step' : 'Example entries by step'}</summary>
              <p>
                {anyReading
                  ? 'Enter one spelling per step and follow the same reading.'
                  : slots.length === 1
                    ? 'Follow any one of the readings shown above. One possible sequence is shown below.'
                    : 'Enter each reading in the same position at every step. Separate entries with semicolons.'}
              </p>
              {group.map(
                item =>
                  'step' in item && (
                    <div key={item.id}>
                      <strong>{item.step.replace(/_/g, ' ')}:</strong>{' '}
                      {'acceptedAnswers' in item ? item.acceptedAnswers.join(' or ') : item.correctAnswerDisplay}
                    </div>
                  )
              )}
            </details>
          )}
        </CardContent>
      </Card>
    );
  });
}
