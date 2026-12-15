import { z } from 'zod';

export const FormIdentificationStepSchema = z.enum([
  'conjugation',
  'declension',
  'tense',
  'voice',
  'verb_form',
  'mood',
  'person',
  'number',
  'case',
  'gender',
  'degree',
  'pronoun_type',
]);

export type FormIdentificationStep = z.infer<typeof FormIdentificationStepSchema>;

export const EntryPartOfSpeechSchema = z.enum(['noun', 'adjective', 'verb', 'pronoun']);

const FormPathSchema = z.record(z.string(), z.string().optional());
// Additional full readings for the same required slot, keyed by primaryFormPaths index.
const ReadingAlternativesSchema = z.record(z.string(), z.array(FormPathSchema)).optional();

const FormIdentificationBaseSchema = z.object({
  id: z.string(),
  wordId: z.string(),
  word: z.string(),
  root_word: z.string(),
  dictionary_entry: z.string().nullable(),
  selected_form: z.string(),
  hasSelectedForm: z.boolean(),
  // Absent on older frozen attempts and forms that need free text.
  entryPartOfSpeech: EntryPartOfSpeechSchema.optional(),
  hint: z.string().optional(),
  primaryFormPaths: z.array(FormPathSchema),
  readingAlternatives: ReadingAlternativesSchema,
  optionalFormPaths: z.array(FormPathSchema),
});

export const FormIdentificationItemSchema = FormIdentificationBaseSchema.extend({
  step: FormIdentificationStepSchema,
  correctAnswer: z.string(),
  acceptedAnswers: z.array(z.string()),
});

export type FormIdentificationItem = z.infer<typeof FormIdentificationItemSchema>;

export const SingleFieldFormIdentificationItemSchema = FormIdentificationBaseSchema.extend({
  steps: z.array(FormIdentificationStepSchema),
  correctAnswerDisplay: z.string(),
});

export type SingleFieldFormIdentificationItem = z.infer<typeof SingleFieldFormIdentificationItemSchema>;

export const MultiAnswerFormIdentificationItemSchema = SingleFieldFormIdentificationItemSchema.extend({
  step: FormIdentificationStepSchema,
  stepIndex: z.number(),
  totalSteps: z.number(),
  expectedAnswerCount: z.number(),
});

export type MultiAnswerFormIdentificationItem = z.infer<typeof MultiAnswerFormIdentificationItemSchema>;
