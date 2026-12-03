import { normalizeAnswer } from './helpers';
import {
  FormIdentificationItemSchema,
  type FormIdentificationItem,
  SingleFieldFormIdentificationItemSchema,
  type SingleFieldFormIdentificationItem,
  MultiAnswerFormIdentificationItemSchema,
  type MultiAnswerFormIdentificationItem,
  type FormIdentificationStep,
} from '@/src/types/exercises/schemas/form-identification';
import { compactReadingSteps, getAcceptedAnswersForStep } from './formIdentificationHelpers';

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
    path[step] ? getAcceptedAnswersForStep(step, path[step], path).map(normalizeAnswer) : []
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
): SingleFieldPartialCredit => {
  const validatedItem = SingleFieldFormIdentificationItemSchema.parse(currentItem);
  const expectedPaths = validatedItem.primaryFormPaths;
  const steps = validatedItem.steps;
  const availableUnits = expectedPaths.length * steps.length;
  if (availableUnits === 0) return { earnedUnits: 0, availableUnits };

  const acceptedPaths = expectedPaths.map((path, index) =>
    [path, ...(validatedItem.readingAlternatives?.[index] ?? [])].map(reading =>
      prepareSingleFieldReading(steps, reading)
    )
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
    // A correct reading the exercise did not ask for is not a wrong guess.
    const isUnaskedReading =
      !scores.includes(steps.length) && unaskedPaths.some(match => match(userPath).score === steps.length);
    if (!isUnaskedReading) guessCount += 1;
  }
  if (userPaths.size === 0) return { earnedUnits: 0, availableUnits };

  const scores = [...userPaths.values()];
  const matchedParts = bestPairing(scores).reduce((total, [row, column]) => total + scores[row][column], 0);

  return {
    earnedUnits: (matchedParts * expectedPaths.length) / Math.max(expectedPaths.length, guessCount),
    availableUnits,
  };
};

/** Grade the columns of a Require All response against distinct required readings.
 * Each column uses one complete path, including when an alternative earns the most credit. */
export function scoreMultiAnswerSteps(items: MultiAnswerFormIdentificationItem[], answers: Record<string, string>) {
  const fractions = items.map(() => 0);
  const first = items[0];
  if (!first?.primaryFormPaths.length) return fractions;

  const slots = first.primaryFormPaths.map((primary, index) =>
    [primary, ...(first.readingAlternatives?.[index] ?? [])].map(path =>
      items.map(({ step }) => {
        const value = path[step];
        return value ? getAcceptedAnswersForStep(step, value, path).map(normalizeAnswer) : [];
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

export const validateMultiAnswerStep = (userAnswer: string, currentItem: MultiAnswerFormIdentificationItem) => {
  const validatedItem = MultiAnswerFormIdentificationItemSchema.parse(currentItem);
  const userParts = userAnswer.split(';').map(part => part.trim());
  const rejected = { isCorrect: false, answerSlots: [] as string[] };

  if (!normalizeAnswer(userAnswer) || userParts.length !== validatedItem.expectedAnswerCount) return rejected;

  const step = validatedItem.step;
  const primaryPaths = validatedItem.primaryFormPaths;
  const normalizedUserParts = userParts.map(normalizeAnswer);
  const acceptedByPath = primaryPaths.map((path, index) =>
    [path, ...(validatedItem.readingAlternatives?.[index] ?? [])].flatMap(reading =>
      getAcceptedAnswersForStep(step, reading[step] ?? '', reading).map(normalizeAnswer)
    )
  );
  const userAssignedToPath = Array<number>(acceptedByPath.length).fill(-1);
  const assignUserToPath = (userIndex: number, visitedPaths: Set<number>): boolean => {
    for (let pathIndex = 0; pathIndex < acceptedByPath.length; pathIndex++) {
      if (visitedPaths.has(pathIndex) || !acceptedByPath[pathIndex].includes(normalizedUserParts[userIndex])) continue;

      visitedPaths.add(pathIndex);
      const assignedUser = userAssignedToPath[pathIndex];
      if (assignedUser === -1 || assignUserToPath(assignedUser, visitedPaths)) {
        userAssignedToPath[pathIndex] = userIndex;
        return true;
      }
    }

    return false;
  };

  if (!normalizedUserParts.every((_, userIndex) => assignUserToPath(userIndex, new Set()))) return rejected;

  return { isCorrect: true, answerSlots: userParts };
};

export const validatePartialMultiAnswerPaths = (
  answerSlotsSoFar: string[][],
  stepsCompleted: FormIdentificationStep[],
  primaryFormPaths: MultiAnswerFormIdentificationItem['primaryFormPaths'],
  alternatives?: MultiAnswerFormIdentificationItem['readingAlternatives']
) => {
  const slotCount = answerSlotsSoFar[0]?.length ?? 0;
  if (slotCount === 0) return { isCorrect: false, failedSlots: [] as number[] };

  const partialPaths = Array.from({ length: slotCount }, (_, slotIndex) => {
    const partialPath: Record<string, string> = {};
    for (let stepIndex = 0; stepIndex < stepsCompleted.length; stepIndex++) {
      const step = stepsCompleted[stepIndex];
      partialPath[step] = answerSlotsSoFar[stepIndex][slotIndex];
    }
    return partialPath;
  });
  const pathAssignedToSlot = Array<number>(primaryFormPaths.length).fill(-1);
  const assignSlotToPath = (slotIndex: number, visitedPaths: Set<number>): boolean => {
    const partialPath = partialPaths[slotIndex];

    for (let pathIndex = 0; pathIndex < primaryFormPaths.length; pathIndex++) {
      if (visitedPaths.has(pathIndex)) continue;

      const paths = [primaryFormPaths[pathIndex], ...(alternatives?.[pathIndex] ?? [])];
      const matches = paths.some(primaryPath =>
        stepsCompleted.every(step => {
          const userValue = normalizeAnswer(partialPath[step] || '');
          const primaryValue = primaryPath[step];
          if (!primaryValue) return false;
          return getAcceptedAnswersForStep(step, primaryValue, primaryPath).map(normalizeAnswer).includes(userValue);
        })
      );

      if (!matches) continue;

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

  return { isCorrect: failedSlots.length === 0, failedSlots };
};
