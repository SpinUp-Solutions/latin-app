import { FINITE_MOODS, VERB_FORM_KINDS } from './verb-forms';
import { invariantFields } from './invariant';
import {
  AdjectiveDeclensionSchema,
  CaseSchema,
  DegreeSchema,
  GenderSchema,
  IndicativeTenseSchema,
  NounDeclensionSchema,
  NumberSchema,
  PronounTypeSchema,
  PersonSchema,
  VerbConjugationSchema,
  VoiceSchema,
} from '@/shared/types/vocabulary/schemas/enums';
import type {
  FormIdentificationStep as Step,
  SingleFieldFormIdentificationItem,
} from '@/src/types/exercises/schemas/form-identification';

export type EntryPartOfSpeech = NonNullable<SingleFieldFormIdentificationItem['entryPartOfSpeech']>;
export interface MorphologyEntry {
  values: Partial<Record<Step, string>>;
  invariantStep?: Step;
}

const values: Record<Exclude<Step, 'declension'>, readonly string[]> = {
  case: CaseSchema.options,
  gender: GenderSchema.options,
  number: NumberSchema.options,
  degree: DegreeSchema.options,
  conjugation: VerbConjugationSchema.options,
  voice: VoiceSchema.options,
  tense: IndicativeTenseSchema.options,
  person: PersonSchema.options,
  mood: [...FINITE_MOODS],
  verb_form: VERB_FORM_KINDS,
  pronoun_type: PronounTypeSchema.options,
};

const labels: Record<string, string> = {
  '1': 'First',
  '2': 'Second',
  '3': 'Third',
  '4': 'Fourth',
  '5': 'Fifth',
  '3-istem': 'Third (i-stem)',
  '1-2': 'First and second',
  '3io': 'Third (-io)',
  'm/f': 'Common (masculine/feminine)',
  'indeclinable declension': 'Indeclinable declension (specify form)',
};

/** Choices depend on the prompt, never on a correct reading or a previous correct answer. */
export function entryOptions(step: Step, pos: EntryPartOfSpeech, steps: readonly Step[]) {
  const options =
    step === 'declension'
      ? [...(pos === 'adjective' ? AdjectiveDeclensionSchema.options : NounDeclensionSchema.options)]
      : [...values[step]];
  if (invariantFields(pos).includes(step) && !options.includes('indeclinable')) options.push('indeclinable');
  // Lexical declension also applies to declined forms of an indeclinable word (e.g. nihilī).
  if (step === 'declension' && steps.some(field => field !== step && invariantFields(pos).includes(field))) {
    options.push('indeclinable declension');
  }
  return options.map(option => {
    const value = option === 'masculine-feminine' ? 'm/f' : option.replaceAll('_', ' ');
    return { value, label: labels[value] ?? value[0].toUpperCase() + value.slice(1) };
  });
}

export function changeEntry(
  entry: MorphologyEntry,
  step: Step,
  value: string,
  pos: EntryPartOfSpeech
): MorphologyEntry {
  return {
    values: { ...entry.values, [step]: value },
    invariantStep:
      value === 'indeclinable' && invariantFields(pos).includes(step)
        ? step
        : step === entry.invariantStep
          ? undefined
          : entry.invariantStep,
  };
}

export function isEntryFieldLocked(entry: MorphologyEntry, step: Step, pos: EntryPartOfSpeech) {
  return entry.invariantStep !== undefined && entry.invariantStep !== step && invariantFields(pos).includes(step);
}

export function entryValue(entry: MorphologyEntry, step: Step, pos: EntryPartOfSpeech) {
  return isEntryFieldLocked(entry, step, pos) ? 'indeclinable' : (entry.values[step] ?? '');
}

/** Freeze the student's selections in the same field order and answer contract as existing attempts. */
export function serializeEntries(entries: MorphologyEntry[], steps: readonly Step[], pos: EntryPartOfSpeech) {
  return entries
    .map(entry => steps.map(step => entryValue(entry, step, pos)))
    .filter(row => row.some(Boolean))
    .map(row => row.join(', '))
    .join('; ');
}

export function restoreEntries(answer: string, steps: readonly Step[], pos: EntryPartOfSpeech): MorphologyEntry[] {
  const entries = answer
    .split(';')
    .filter(part => part.trim())
    .map(part => {
      const cells = part.split(',').map(cell => cell.trim());
      const row = Object.fromEntries(steps.map((step, index) => [step, cells[index] ?? '']));
      const invariantSteps = steps.filter(step => invariantFields(pos).includes(step));
      const invariantStep =
        invariantSteps.length && invariantSteps.every(step => row[step] === 'indeclinable')
          ? invariantSteps[0]
          : undefined;
      // Auto-filled cells should clear if the student changes their decision after resuming.
      if (invariantStep) for (const step of invariantSteps) if (step !== invariantStep) delete row[step];
      return { values: row, invariantStep };
    });
  return entries.length ? entries : [{ values: {} }];
}

/** Mixed-version clients can save arbitrary text on a new prompt. Never discard such a response on resume. */
export function canRestoreEntries(answer: string, steps: readonly Step[], pos: EntryPartOfSpeech): boolean {
  if (!answer.trim()) return true;
  const entries = restoreEntries(answer, steps, pos);
  if (serializeEntries(entries, steps, pos) !== answer) return false;
  return steps.every(step => {
    const choices = new Set(entryOptions(step, pos, steps).map(option => option.value));
    return entries.every(entry => {
      const value = entryValue(entry, step, pos);
      // Selecting indeclinable in the editor would lock every other requested linked field.
      if (value === 'indeclinable' && invariantFields(pos).includes(step) && !entry.invariantStep) return false;
      return !value || choices.has(value);
    });
  });
}
