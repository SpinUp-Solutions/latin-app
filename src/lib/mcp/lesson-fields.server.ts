import { z } from 'zod';
import { VOCABULARY_WORDS_COLLECTION } from '@/shared/constants/firestore';
import { docId } from '@/src/lib/mcp/tool.server';

// These are the authored fields consumed by the lesson renderers. Storage
// references, upload metadata and per-student state have no representation.
const text = z.string();
const flag = z.boolean();
const number = z.number();
const strings = z.array(text);
const dictionaryKey = text.refine(key => !['__proto__', 'prototype', 'constructor'].includes(key));
const column = z.object({ id: text, header: text, className: text.optional() });
const cell = z.object({ content: text, isBlank: flag, answer: text.optional() });
const tableFields = {
  title: text,
  caption: text,
  columns: z.array(column),
  footnotes: strings,
};
const tableData = z
  .object({
    ...tableFields,
    rows: z.array(z.object({ id: text, rowHeader: text.optional(), cells: z.record(dictionaryKey, text) })),
  })
  .partial();
const tokens = z.array(z.object({ id: text, text, index: number }));
const annotations = z.array(
  z.object({
    id: text,
    kind: text,
    span: z.object({
      startTokenIndex: number,
      endTokenIndex: number,
      startCharOffset: number,
      endCharOffset: number,
    }),
  })
);
const hint = z.union([text, z.object({ text, tokens, annotations })]);
const filters = z
  .object({
    partOfSpeech: text,
    verbConjugation: text,
    isDeponent: text,
    nounDeclension: text,
    adjectiveDeclension: text,
    pronounType: text,
    pronounPerson: text,
    search: text,
  })
  .partial();
const formSelection = z.object({ tableType: text, selectedCellPaths: strings });
const generatorConfig = z
  .object({
    collection: z.literal(VOCABULARY_WORDS_COLLECTION),
    wordSource: z.enum(['filters', 'pool']),
    poolId: docId.nullable(),
    count: z.union([number, z.literal('all')]),
    uniqueWordCount: number.nullable(),
    coreType: text.nullable(),
    filters,
    formSelection,
  })
  .partial();
const paradigm = z.object({ enabled: flag, steps: strings, filters, formSelection }).partial();
const data = z
  .object({
    ...tableFields,
    rows: z.array(z.object({ id: text, cells: z.record(dictionaryKey, cell) })),
    question: text,
    passage: text,
    instructions: text,
    latin: text,
    translation: text,
    latinText: text,
    items: z.array(
      z
        .object({
          id: text,
          text,
          answer: text,
          hint: text,
          explanation: text,
          isOddOneOut: flag,
          latinText: text,
          instructions: text,
        })
        .partial()
    ),
    options: z.array(z.object({ id: text, text, isCorrect: flag })),
    allowMultipleSelections: flag,
    leftColumn: z.array(z.object({ id: text, value: text })),
    rightColumn: z.array(z.object({ id: text, value: text })),
    answers: z.record(dictionaryKey, text),
    requiredRepetitions: number,
    requireExplanation: flag,
    questions: z.array(
      z.object({ id: text, text, correctWordIndex: number, hint: text.optional(), explanation: text.optional() })
    ),
    words: z.array(
      z.object({
        wordIndex: number,
        correctAnswer: text,
        question: text.optional(),
        hint: text.optional(),
        explanation: text.optional(),
      })
    ),
    correctWordIndices: z.array(number),
    allowOverSelection: flag,
    minimumCorrect: number,
    hint,
    explanation: hint,
    tokens,
    solutionAnnotations: annotations,
    availableStudentTools: strings,
    difficulty: text,
    generatorConfig,
    posConfigs: z.record(dictionaryKey, paradigm),
    paradigmConfigs: z.record(dictionaryKey, paradigm),
    mode: text,
    retryIncorrectAnswers: flag,
    requireAllPrimaryAnswers: flag,
    showDictionaryEntry: flag,
  })
  .partial();

const feedback = z
  .object({
    escalationLevels: z.array(z.object({ message: text, showAnswer: flag, showHint: flag }).partial()),
    successMessage: z.object({ default: text, completion: text, advance: text, showExplanation: flag }).partial(),
    progressionRules: z.object({ autoAdvanceOnCorrect: flag, pauseForExplanation: flag, showProgress: flag }).partial(),
    maxLevelFailures: number,
  })
  .partial();
export const lessonItemFields = z
  .object({
    title: text,
    content: text,
    instructions: text,
    data,
    tableData,
    feedbackConfig: feedback,
    vocabularyItems: z.array(
      z.object({
        id: text,
        latin: text,
        english: text,
        pronunciation: text.optional(),
        example: text.optional(),
        partOfSpeech: text.optional(),
        notes: text.optional(),
      })
    ),
    itemProgressionDelay: number.nonnegative(),
    incorrectItemProgressionDelay: number.nonnegative(),
    translationDirection: z.enum(['latin-to-english', 'english-to-latin']),
  })
  .partial();
