import type { GeneratedFormIdentificationExercise } from '@/src/types/exercises';
import {
  isSingleFieldItem,
  isMultiAnswerItem,
  isStepItem,
  narrowFormIdentificationItem,
  type ResolvedFormIdentificationItem,
} from './items';
import { morphologyResponseFormat } from './response-format';
import { requiredReadings, type Reading } from '@/src/lib/morphology/answer-key';
import { normalizeAnswer } from '@/src/utils/exercises/helpers';
import {
  FormIdentificationItemSchema,
  type FormIdentificationItem,
  SingleFieldFormIdentificationItemSchema,
  type SingleFieldFormIdentificationItem,
  MultiAnswerFormIdentificationItemSchema,
  type MultiAnswerFormIdentificationItem,
  type FormIdentificationStep,
} from '@/src/types/exercises/schemas/form-identification';
import { compactReadingSteps } from '@/src/lib/morphology/readings';
import { getAcceptedAnswersForStep } from '@/src/lib/morphology/answer-spellings';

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

/**
 * Highest total from pairing each row with a different column (the Hungarian algorithm). The
 * student's answer sets the matrix size, so trying every pairing could stall grading.
 */
const bestPairing = (scores: number[][]): [number, number][] => {
  if (!scores[0]?.length) return [];
  const tall = scores.length > (scores[0]?.length ?? 0);
  const matrix = tall ? scores[0].map((_, column) => scores.map(row => row[column])) : scores;
  const columnCount = matrix[0]?.length ?? 0;
  const rowPotential = Array<number>(matrix.length + 1).fill(0);
  const columnPotential = Array<number>(columnCount + 1).fill(0);
  // Index 0 is a placeholder column holding the row currently being placed.
  const rowOfColumn = Array<number>(columnCount + 1).fill(0);
  const previousColumn = Array<number>(columnCount + 1).fill(0);

  for (let row = 1; row <= matrix.length; row++) {
    rowOfColumn[0] = row;
    let column = 0;
    const slack = Array<number>(columnCount + 1).fill(Infinity);
    const visited = Array<boolean>(columnCount + 1).fill(false);
    do {
      visited[column] = true;
      const currentRow = rowOfColumn[column];
      let delta = Infinity;
      let nextColumn = 0;
      for (let candidate = 1; candidate <= columnCount; candidate++) {
        if (visited[candidate]) continue;
        const cost = -matrix[currentRow - 1][candidate - 1] - rowPotential[currentRow] - columnPotential[candidate];
        if (cost < slack[candidate]) {
          slack[candidate] = cost;
          previousColumn[candidate] = column;
        }
        if (slack[candidate] < delta) {
          delta = slack[candidate];
          nextColumn = candidate;
        }
      }
      for (let candidate = 0; candidate <= columnCount; candidate++) {
        if (visited[candidate]) {
          rowPotential[rowOfColumn[candidate]] += delta;
          columnPotential[candidate] -= delta;
        } else {
          slack[candidate] -= delta;
        }
      }
      column = nextColumn;
    } while (rowOfColumn[column] !== 0);
    do {
      const previous = previousColumn[column];
      rowOfColumn[column] = rowOfColumn[previous];
      column = previous;
    } while (column !== 0);
  }

  const pairs: [number, number][] = [];
  for (let column = 1; column <= columnCount; column++) {
    const row = rowOfColumn[column];
    if (row > 0) pairs.push(tall ? [column - 1, row - 1] : [row - 1, column - 1]);
  }
  return pairs;
};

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

/** Grade the columns of a Require All response against distinct required readings.
 * Each column uses one complete path, including when an alternative earns the most credit. */
export function scoreMultiAnswerSteps(items: MultiAnswerFormIdentificationItem[], answers: Record<string, string>) {
  const fractions = items.map(() => 0);
  const first = items[0];
  if (!first?.primaryFormPaths.length) return fractions;

  const slots = requiredReadings(first).map(slot =>
    slot.map(path =>
      items.map(({ step }) => {
        const value = path[step];
        return value ? getAcceptedAnswersForStep(step, value).map(normalizeAnswer) : [];
      })
    )
  );
  const responses = items.map(item => {
    const parts = (answers[item.id] ?? '').split(';').map(normalizeAnswer);
    return parts.length === item.expectedAnswerCount ? parts : [];
  });
  // Break equal-credit ties in favor of earlier steps. One extra matched field
  // must outweigh every possible tiebreak across the entire assignment.
  const fieldWeight = 1 + slots.length * items.length * items.length;
  const comparisons = slots.map((_, submitted) =>
    slots.map(readings => {
      let best = { weight: 0, matches: [] as number[] };
      for (const reading of readings) {
        const matches = reading.flatMap((aliases, step) =>
          responses[step][submitted] && aliases.includes(responses[step][submitted]) ? [step] : []
        );
        const weight = matches.reduce((sum, step) => sum + fieldWeight + items.length - step, 0);
        if (weight > best.weight) best = { weight, matches };
      }
      return best;
    })
  );
  for (const [submitted, expected] of bestPairing(comparisons.map(row => row.map(pair => pair.weight)))) {
    for (const step of comparisons[submitted][expected].matches) fractions[step]++;
  }
  return fractions.map(count => count / slots.length);
}

export const validateMultiAnswerStep = (
  userAnswer: string,
  currentItem: MultiAnswerFormIdentificationItem,
  previous?: string[][]
) => {
  const validatedItem = MultiAnswerFormIdentificationItemSchema.parse(currentItem);
  const userParts = userAnswer.split(';').map(part => part.trim());
  const rejected = { isCorrect: false, answerSlots: [] as string[] };

  if (!normalizeAnswer(userAnswer) || userParts.length !== validatedItem.expectedAnswerCount) return rejected;

  if (previous && previous.length !== validatedItem.stepIndex) return rejected;
  const rows = [...(previous ?? []), userParts];
  const steps = previous ? validatedItem.steps.slice(0, validatedItem.stepIndex + 1) : [validatedItem.step];
  const match = validatePartialMultiAnswerPaths(
    rows,
    steps,
    validatedItem.primaryFormPaths,
    validatedItem.readingAlternatives
  );
  if (!match.isCorrect) return rejected;
  return { isCorrect: true, answerSlots: userParts };
};

export const validatePartialMultiAnswerPaths = (
  answerSlotsSoFar: string[][],
  stepsCompleted: FormIdentificationStep[],
  primaryFormPaths: MultiAnswerFormIdentificationItem['primaryFormPaths'],
  alternatives?: MultiAnswerFormIdentificationItem['readingAlternatives']
) => {
  const slotCount = answerSlotsSoFar[0]?.length ?? 0;
  const orderedReadings: Reading[] = [];
  if (slotCount === 0) return { isCorrect: false, failedSlots: [] as number[], orderedReadings };

  const slots = requiredReadings({ primaryFormPaths, readingAlternatives: alternatives });
  const rows = answerSlotsSoFar.map(row => row.map(normalizeAnswer));
  const spellings = slots.map(slot =>
    slot.map(path =>
      stepsCompleted.map(step => (path[step] ? getAcceptedAnswersForStep(step, path[step]).map(normalizeAnswer) : []))
    )
  );
  // A column must match one coherent reading of a distinct required slot.
  const matchingReading = (column: number, slot: number) =>
    spellings[slot].findIndex(reading => reading.every((aliases, row) => aliases.includes(rows[row]?.[column])));
  const possibleSlots = Array.from({ length: slotCount }, (_, column) =>
    slots.flatMap((_, index) => (matchingReading(column, index) >= 0 ? [index] : []))
  );
  const pathAssignedToSlot = Array<number>(slots.length).fill(-1);
  const assignSlotToPath = (slotIndex: number, visitedPaths: Set<number>): boolean => {
    for (const pathIndex of possibleSlots[slotIndex]) {
      if (visitedPaths.has(pathIndex)) continue;
      visitedPaths.add(pathIndex);
      const assignedSlot = pathAssignedToSlot[pathIndex];
      if (assignedSlot === -1 || assignSlotToPath(assignedSlot, visitedPaths)) {
        pathAssignedToSlot[pathIndex] = slotIndex;
        return true;
      }
    }

    return false;
  };
  const failedSlots: number[] = [];
  for (let slotIndex = 0; slotIndex < slotCount; slotIndex++) {
    if (!assignSlotToPath(slotIndex, new Set())) failedSlots.push(slotIndex);
  }

  // A later practice reveal must follow the student's order and any alternative they chose.
  pathAssignedToSlot.forEach((column, slot) => {
    if (column !== -1) orderedReadings[column] = slots[slot][matchingReading(column, slot)];
  });
  return { isCorrect: failedSlots.length === 0, failedSlots, orderedReadings };
};

type FormItemUnits = [
  itemId: string,
  units: {
    earnedUnits: number;
    availableUnits: number;
    stepKey?: Pick<FormIdentificationItem, 'correctAnswer' | 'acceptedAnswers'>;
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
      const fractions = scoreMultiAnswerSteps(ordered, answers);
      ordered.forEach((item, index) => scores.push([item.id, shareOfWord(fractions[index], ordered.length)]));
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
