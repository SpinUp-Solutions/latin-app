import { FINITE_MOODS, VERB_FORM_KINDS } from './verb-forms';
import { invariantFields } from './invariant';
import { splitStepAnswer, type MorphologyResponseFormat } from './response-format';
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
import {
  EntryPartOfSpeechSchema,
  FormIdentificationStepSchema,
  type FormIdentificationStep as Step,
} from '@/src/types/exercises/schemas/form-identification';

export type EntryPartOfSpeech = (typeof EntryPartOfSpeechSchema.options)[number];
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
  '1-2': 'First & second',
  '3io': 'Third (-io)',
  'm/f': 'Common (m/f)',
  'indeclinable declension': 'Indeclinable (specify form)',
};

export const optionValue = (option: string) => (option === 'masculine-feminine' ? 'm/f' : option.replaceAll('_', ' '));
export const optionLabel = (value: string) => labels[value] ?? value.charAt(0).toUpperCase() + value.slice(1);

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
    const value = optionValue(option);
    return { value, label: optionLabel(value) };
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
export function serializeEntries(
  entries: MorphologyEntry[],
  steps: readonly Step[],
  pos: EntryPartOfSpeech,
  format: MorphologyResponseFormat = 'single-field'
) {
  const rows = entries.map(entry => steps.map(step => entryValue(entry, step, pos)));
  // Require All is positional: clearing the first value must not move the second to a different reading.
  const guesses =
    format === 'all-readings'
      ? rows.slice(0, rows.findLastIndex(row => row.some(Boolean)) + 1)
      : rows.filter(row => row.some(Boolean));
  return guesses.map(row => row.join(', ')).join('; ');
}

/** Only open dropdowns if they can represent the entire saved response without changing it. */
export function restoreEntries(
  answer: string,
  steps: readonly Step[],
  pos: EntryPartOfSpeech,
  format: MorphologyResponseFormat = 'single-field'
): MorphologyEntry[] | null {
  if (!answer.trim()) return [{ values: {} }];
  if (format === 'one-reading' && answer.includes(';')) return null;
  const invariantSteps = steps.filter(step => invariantFields(pos).includes(step));
  const entries = answer
    .split(';')
    .filter(part => format === 'all-readings' || part.trim())
    .map(part => {
      const cells = part.split(',').map(cell => cell.trim());
      const row = Object.fromEntries(steps.map((step, index) => [step, cells[index] ?? '']));
      const invariantStep =
        invariantSteps.length && invariantSteps.every(step => row[step] === 'indeclinable')
          ? invariantSteps[0]
          : undefined;
      // Auto-filled cells should clear if the student changes their decision after resuming.
      if (invariantStep) for (const step of invariantSteps) if (step !== invariantStep) delete row[step];
      return { values: row, invariantStep };
    });
  if (serializeEntries(entries, steps, pos, format) !== answer) return null;
  for (const step of steps) {
    const choices = new Set(entryOptions(step, pos, steps).map(option => option.value));
    for (const entry of entries) {
      const value = entryValue(entry, step, pos);
      // Selecting indeclinable in the editor would lock every other requested linked field.
      if (value === 'indeclinable' && invariantSteps.includes(step) && !entry.invariantStep) return null;
      if (value && !choices.has(value)) return null;
    }
  }
  return entries;
}

export interface EntryDraft {
  format: MorphologyResponseFormat;
  steps: Step[];
  partOfSpeech: EntryPartOfSpeech;
  entries: MorphologyEntry[];
}

export interface MorphologyDraft {
  answer: string;
  field?: EntryDraft;
}

const entryStepsSchema = FormIdentificationStepSchema.array().min(1);

export interface StepContext {
  previous: { step: string; values: string[] }[];
  linkedRows: number;
}

/** A row belongs to the same reading across all steps for this word. Review
 * can revisit earlier steps, so later saved answers also reserve positions.
 * Only the student's own entries determine how many rows to show. */
export function stepContext(
  items: { id?: string; wordId?: string; step?: string }[],
  index: number,
  answers: Record<string, string>
): StepContext {
  const { wordId, step } = items[index];
  const context: StepContext = { previous: [], linkedRows: 0 };
  if (!wordId || !step) return context;

  let first = index;
  while (first > 0 && items[first - 1].wordId === wordId) first--;
  for (let i = first; i < items.length && items[i].wordId === wordId; i++) {
    const item = items[i];
    if (i === index || !item.id || !item.step || !answers[item.id]) continue;
    const values = splitStepAnswer(answers[item.id]);
    context.linkedRows = Math.max(context.linkedRows, values.length);
    if (i < index) context.previous.push({ step: item.step, values });
  }
  return context;
}

/** Pad only for display. A blank row contributes no guess until the student fills it. */
export function visibleEntries(field: EntryDraft, linkedRows: number): MorphologyEntry[] {
  const { entries, format } = field;
  if (format !== 'all-readings' || entries.length >= linkedRows) return entries;
  return Array.from({ length: linkedRows }, (_, i) => entries[i] ?? { values: {} });
}

/** Decide once, on open. Editing a legacy text response must never switch controls mid-keystroke. */
export function openMorphologyAnswer(
  prompt: { entryPartOfSpeech?: unknown; steps?: unknown; step?: unknown },
  answer: string,
  format: MorphologyResponseFormat
): MorphologyDraft {
  const pos = EntryPartOfSpeechSchema.safeParse(prompt.entryPartOfSpeech);
  const steps = entryStepsSchema.safeParse(format === 'single-field' ? prompt.steps : [prompt.step]);
  if (!pos.success || !steps.success) return { answer };
  const entries = restoreEntries(answer, steps.data, pos.data, format);
  if (!entries) return { answer };
  return { answer, field: { format, entries, steps: steps.data, partOfSpeech: pos.data } };
}

/** This is a completeness check, not a second grader. It only uses what the student can see. */
export function entryProgress({ entries, steps, partOfSpeech, format }: EntryDraft) {
  const filled = new Set<string>();
  let partial = false;
  let duplicate = false;
  for (const entry of entries) {
    const row = steps.map(step => entryValue(entry, step, partOfSpeech));
    if (!row.some(Boolean)) continue;
    if (!row.every(Boolean)) {
      partial = true;
      continue;
    }
    const key = row.join(',');
    if (format === 'single-field' && filled.has(key)) duplicate = true;
    filled.add(key);
  }
  return { hasAnswer: filled.size > 0 || partial, partial, duplicate };
}
