import type { MorphologyAnswerKey } from './answer-key';
import { getAcceptedAnswersForStep } from './answer-spellings';
import { entryOptions, type EntryPartOfSpeech } from './entries';
import { invariantFields } from './invariant';

/** Older tables can contain readings outside today's dropdown vocabulary. Keep those prompts playable. */
export function dropdownPartOfSpeech(pos: string, key: MorphologyAnswerKey): EntryPartOfSpeech | undefined {
  if (pos !== 'noun' && pos !== 'adjective' && pos !== 'verb' && pos !== 'pronoun') return undefined;
  if (new Set(key.steps).size !== key.steps.length) return undefined;
  const readings = [...key.required.flatMap(slot => [slot.preferred, ...slot.alternatives]), ...key.optional];
  const linked = key.steps.filter(step => invariantFields(pos).includes(step));
  const fields = key.steps.map(step => ({ step, choices: entryOptions(step, pos, key.steps) }));

  for (const reading of readings) {
    // All automatically linked values have to match the *same* reading.
    const canLink = linked.every(step => reading[step] === 'indeclinable');
    for (const { step, choices } of fields) {
      const expected = reading[step];
      if (!expected) return undefined;
      const aliases = getAcceptedAnswersForStep(step, expected).map(alias => alias.toLowerCase().trim());
      if (!choices.some(({ value }) => (value !== 'indeclinable' || canLink) && aliases.includes(value)))
        return undefined;
    }
  }
  return pos;
}
