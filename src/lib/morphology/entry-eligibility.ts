import type { MorphologyAnswerKey, Reading } from './answer-key';
import { getAcceptedAnswersForStep } from './answer-spellings';
import { entryOptions, optionValue, type EntryPartOfSpeech } from './entries';
import { invariantFields } from './invariant';
import type { MorphologyResponseFormat } from './response-format';

/** Use the same choices to check playability and to show examples in preview and practice. */
export function entryExamples(pos: EntryPartOfSpeech, steps: MorphologyAnswerKey['steps'], stepByStep = false) {
  // Only simultaneous fields can lock each other or share a single Indeclinable choice.
  const linked = stepByStep ? [] : steps.filter(step => invariantFields(pos).includes(step));
  const fields = steps.map(step => ({ step, choices: entryOptions(step, pos, stepByStep ? [step] : steps) }));
  return (reading: Reading): string | undefined => {
    const canLink = linked.every(step => reading[step] === 'indeclinable');
    const labels: string[] = [];
    for (const { step, choices } of fields) {
      const expected = reading[step];
      if (!expected) return undefined;
      const aliases = getAcceptedAnswersForStep(step, expected).map(alias => alias.toLowerCase().trim());
      const matches = choices.filter(({ value }) => (value !== 'indeclinable' || canLink) && aliases.includes(value));
      const choice = matches.find(({ value }) => value === optionValue(expected)) ?? matches[0];
      if (!choice) return undefined;
      // One selection fills the remaining linked fields.
      if (stepByStep || choice.value !== 'indeclinable' || step === linked[0]) labels.push(choice.label);
    }
    return labels.join(', ');
  };
}

/** Older tables can contain readings outside today's dropdown vocabulary. Keep those prompts playable. */
export function dropdownPartOfSpeech(
  pos: string,
  key: MorphologyAnswerKey,
  format: MorphologyResponseFormat = 'single-field'
): EntryPartOfSpeech | undefined {
  if (pos !== 'noun' && pos !== 'adjective' && pos !== 'verb' && pos !== 'pronoun') return undefined;
  if (new Set(key.steps).size !== key.steps.length) return undefined;
  const readings = [...key.required.flatMap(slot => [slot.preferred, ...slot.alternatives]), ...key.optional];
  return readings.every(entryExamples(pos, key.steps, format !== 'single-field')) ? pos : undefined;
}
