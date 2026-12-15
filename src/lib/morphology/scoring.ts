import type { GeneratedFormIdentificationExercise } from '@/src/types/exercises';
import {
  isSingleFieldItem,
  isMultiAnswerItem,
  isStepItem,
  narrowFormIdentificationItem,
  type ResolvedFormIdentificationItem,
} from './items';
import { morphologyResponseFormat } from './response-format';
import { requiredReadings, type Reading } from './answer-key';
import { bestPairing } from './pairing';
import { evaluateRequireAll } from './require-all';
import { normalizeAnswer } from '@/src/utils/exercises/helpers';
import {
  FormIdentificationItemSchema,
  type FormIdentificationItem,
  SingleFieldFormIdentificationItemSchema,
  type SingleFieldFormIdentificationItem,
  type MultiAnswerFormIdentificationItem,
  type FormIdentificationStep,
} from '@/src/types/exercises/schemas/form-identification';
import { compactReadingSteps } from '@/src/lib/morphology/readings';
import { getAcceptedAnswersForStep } from '@/src/lib/morphology/answer-spellings';

export { validateMultiAnswerStep, validatePartialMultiAnswerPaths } from './require-all';

/** Step fractions for callers that do not need the matched order for review. */
export function scoreMultiAnswerSteps(items: MultiAnswerFormIdentificationItem[], answers: Record<string, string>) {
  return evaluateRequireAll(items, answers).fractions;
}

export const validateGeneratedFormIdentificationExercise = (
  userAnswer: string,
  currentItem: FormIdentificationItem
) => {
  const validatedItem = FormIdentificationItemSchema.parse(currentItem);
  const input = normalizeAnswer(userAnswer);
  return { isCorrect: input !== '' && validatedItem.acceptedAnswers.map(normalizeAnswer).includes(input) };
};

export const validateSingleFieldFormIdentificationExercise = (
  userAnswer: string,
  currentItem: SingleFieldFormIdentificationItem
) => {
  const score = scoreSingleFieldFormIdentificationAnswer(userAnswer, currentItem);
  return { isCorrect: score.availableUnits > 0 && score.earnedUnits === score.availableUnits };
};

export interface SingleFieldPartialCredit {
  earnedUnits: number;
  availableUnits: number;
}

/** Each displayed field has equal weight. In the expanded spelling, all repetitions
 * of the invariant field must match to earn that field's credit. */
function prepareSingleFieldReading(
  steps: FormIdentificationStep[],
  path: SingleFieldFormIdentificationItem['primaryFormPaths'][number]
) {
  const values = steps.map(step =>
    path[step] ? getAcceptedAnswersForStep(step, path[step]).map(normalizeAnswer) : []
  );
  const fields = compactReadingSteps(steps, path).map(step =>
    path[step] === 'indeclinable'
      ? steps.flatMap((other, index) => (path[other] === 'indeclinable' ? [index] : []))
      : [steps.indexOf(step)]
  );

  const compactIndex = steps.map((_, index) => fields.findIndex(indices => indices.includes(index)));
  function match(parts: string[]) {
    const expanded = parts.length > fields.length;
    const submitted = expanded ? parts : compactIndex.map(index => parts[index]);
    const matches = values.map((aliases, index) => aliases.includes(submitted[index]));
    const earnedFields = fields.filter(indices => indices.every(index => matches[index])).length;
    const score = parts.length > steps.length ? 0 : (earnedFields * steps.length) / fields.length;
    return { submitted, matches, score };
  }
  return match;
}

/**
 * Each submitted answer is paired with a different expected answer and earns an equal share for every displayed
 * part that matches it, whatever its other parts say; the pairing with the highest total is used.
 * A missing or extra answer reduces the fraction earned without changing the item's weight.
 */
export const scoreSingleFieldFormIdentificationAnswer = (
  userAnswer: string,
  currentItem: SingleFieldFormIdentificationItem
): SingleFieldPartialCredit => evaluateReadings(userAnswer, currentItem).score;

/** Keep practice corrections and grading on the same accepted readings and spelling rules. */
export function evaluateReadings(userAnswer: string, currentItem: SingleFieldFormIdentificationItem) {
  const validatedItem = SingleFieldFormIdentificationItemSchema.parse(currentItem);
  const expectedPaths = validatedItem.primaryFormPaths;
  const steps = validatedItem.steps;
  const availableUnits = expectedPaths.length * steps.length;
  const matched = new Set<number>();
  const optional = new Set<number>();
  const score = { earnedUnits: 0, availableUnits };
  if (availableUnits === 0) return { score, matched, optional };

  const acceptedPaths = requiredReadings(validatedItem).map(slot =>
    slot.map(reading => prepareSingleFieldReading(steps, reading))
  );
  const unaskedPaths = validatedItem.optionalFormPaths.map(path => prepareSingleFieldReading(steps, path));

  const userPaths = new Map<string, number[]>();
  let guessCount = 0;
  for (const segment of userAnswer.split(';')) {
    // A trailing comma is harmless; internal empty parts still retain their positions.
    const userPath = segment
      .trim()
      .replace(/(?:,\s*)+$/u, '')
      .split(',')
      .map(normalizeAnswer);
    // A stray semicolon is not a guess.
    if (!userPath.some(Boolean)) continue;
    // Answers matching the same expected values are one answer, so repeating an answer in other
    // words, or naming both genders of a common-gender noun, neither earns nor costs credit.
    const groups = acceptedPaths.map(slot => slot.map(match => match(userPath)));
    const scores = groups.map(group => Math.max(...group.map(reading => reading.score)));
    const fullSlots = scores.flatMap((score, index) => (score === steps.length ? [index] : []));
    const readings = groups.flatMap((group, slot) =>
      group.map(reading => (reading.score === scores[slot] ? reading : null))
    );
    const key =
      validatedItem.readingAlternatives && fullSlots.length
        ? JSON.stringify({ fullSlots })
        : JSON.stringify([
            ...steps.map((_, index) => {
              const matched = readings.flatMap((reading, path) => (reading?.matches[index] ? [path] : []));
              return matched.length ? matched : readings.map(reading => reading?.submitted[index]);
            }),
            ...userPath.slice(steps.length),
          ]);
    if (userPaths.has(key)) continue;
    userPaths.set(key, scores);
    // Two partial matches can tie an exact one for points. Don't tell a student to repeat
    // a reading they supplied. For ambiguous guesses, defer to the one-to-one pairing below.
    if (fullSlots.length === 1) matched.add(fullSlots[0]);
    // A correct reading the exercise did not ask for is not a wrong guess.
    const unaskedIndex = fullSlots.length
      ? -1
      : unaskedPaths.findIndex(match => match(userPath).score === steps.length);
    if (unaskedIndex >= 0) optional.add(unaskedIndex);
    else guessCount += 1;
  }

  const scores = [...userPaths.values()];
  let matchedParts = 0;
  for (const [row, column] of bestPairing(scores)) {
    matchedParts += scores[row][column];
    if (scores[row][column] === steps.length) matched.add(column);
  }
  score.earnedUnits = (matchedParts * expectedPaths.length) / Math.max(expectedPaths.length, guessCount);
  return { score, matched, optional };
}

type FormItemUnits = [
  itemId: string,
  units: {
    earnedUnits: number;
    availableUnits: number;
    stepKey?: Pick<FormIdentificationItem, 'correctAnswer' | 'acceptedAnswers'>;
    orderedReadings?: Reading[];
  },
];

/** A word carries one unit, however many answers it expects, split evenly across its questions. */
const shareOfWord = (earnedFraction: number, questionCount: number) => ({
  earnedUnits: earnedFraction / questionCount,
  availableUnits: 1 / questionCount,
});

/** Per-item scoring units, shared by grading and the submitted review so they cannot disagree. */
export function scoreGeneratedFormIdentificationItems(
  exercise: GeneratedFormIdentificationExercise,
  answers: Record<string, string>,
  resolvedItems: ResolvedFormIdentificationItem[]
): FormItemUnits[] {
  const scores: FormItemUnits[] = [];

  const format = morphologyResponseFormat(exercise.data);
  if (format === 'single-field') {
    for (const item of resolvedItems) {
      if (!isSingleFieldItem(item)) continue;
      const score = scoreSingleFieldFormIdentificationAnswer(answers[item.id] ?? '', item);
      scores.push([
        item.id,
        score.availableUnits > 0 ? shareOfWord(score.earnedUnits / score.availableUnits, 1) : score,
      ]);
    }
    return scores;
  }

  if (format === 'all-readings') {
    const groups = new Map<string, MultiAnswerFormIdentificationItem[]>();
    for (const item of resolvedItems) {
      if (!isMultiAnswerItem(item)) continue;
      groups.set(item.wordId, [...(groups.get(item.wordId) ?? []), item]);
    }

    for (const items of groups.values()) {
      const ordered = [...items].sort((a, b) => a.stepIndex - b.stepIndex);
      const { fractions, orderedReadings } = evaluateRequireAll(ordered, answers);
      ordered.forEach((item, index) =>
        scores.push([item.id, { ...shareOfWord(fractions[index], ordered.length), orderedReadings }])
      );
    }
    return scores;
  }

  const groups = new Map<string, FormIdentificationItem[]>();
  for (const item of resolvedItems) {
    if (!isStepItem(item)) continue;
    groups.set(item.wordId, [...(groups.get(item.wordId) ?? []), item]);
  }

  for (const items of groups.values()) {
    const previousAnswers: Record<string, string> = {};
    for (const item of items) {
      const answer = answers[item.id] ?? '';
      const step = narrowFormIdentificationItem(item, previousAnswers);
      const { isCorrect } = validateGeneratedFormIdentificationExercise(answer, step);
      if (isCorrect) previousAnswers[item.step] = answer;
      // The submitted review must explain the mark using the same narrowed readings.
      scores.push([
        item.id,
        {
          ...shareOfWord(isCorrect ? 1 : 0, items.length),
          stepKey: { correctAnswer: step.correctAnswer, acceptedAnswers: step.acceptedAnswers },
        },
      ]);
    }
  }
  return scores;
}
