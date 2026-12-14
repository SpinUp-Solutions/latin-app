import { Card, CardContent } from '@/src/components/ui/card';
import type { ResolvedGeneratedItem, ResolvedFormIdentificationItem } from '@/src/lib/tests/generated-exercises';
import { MorphologyReadings } from '@/src/components/ui/exercises/morphology-readings';
import { formatLabel } from '@/src/utils/label-formatter';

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
    const anyReading = 'acceptedAnswers' in first;
    return (
      <Card key={first.wordId}>
        <CardContent className="p-3 space-y-1">
          <div className="font-medium">
            {first.hasSelectedForm ? first.selected_form : first.dictionary_entry || first.selected_form}
          </div>
          {first.hasSelectedForm && first.selected_form !== first.root_word && (
            <div className="text-xs text-gray-500">Root: {first.dictionary_entry || first.root_word}</div>
          )}
          <div className="text-sm">{steps.map(formatLabel).join(' · ')}</div>
          {first.entryPartOfSpeech && (
            <p className="text-xs text-gray-500">
              {anyReading
                ? 'Students follow the same reading at every step.'
                : 'step' in first
                  ? 'Students keep each reading in the same position at every step.'
                  : 'Students choose one entry per required reading, in any order.'}
            </p>
          )}
          <MorphologyReadings item={first} steps={steps} />
          {'step' in first && !first.entryPartOfSpeech && (
            <details className="text-sm">
              <summary>{anyReading ? 'Accepted spellings by step' : 'Example answers by step'}</summary>
              <p>
                {anyReading
                  ? 'Enter one spelling per step and follow the same reading.'
                  : 'Enter each reading in the same position at every step. Separate answers with semicolons.'}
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
