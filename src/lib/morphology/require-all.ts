import {
  MultiAnswerFormIdentificationItemSchema,
  type MultiAnswerFormIdentificationItem,
  type FormIdentificationStep,
} from '@/src/types/exercises/schemas/form-identification';
import { normalizeAnswer } from '@/src/utils/exercises/helpers';
import { requiredReadings, type Reading } from './answer-key';
import { getAcceptedAnswersForStep } from './answer-spellings';
import { bestPairing } from './pairing';
import { splitStepAnswer } from './response-format';

type Key = Pick<MultiAnswerFormIdentificationItem, 'primaryFormPaths' | 'readingAlternatives'>;

/**
 * Each answer string is a step. Position i in every step belongs to reading i.
 * Keep gaps, even if a different step was cleared or has too many answers.
 */
function matchSteps(steps: FormIdentificationStep[], answersByStep: string[][], key: Key) {
  const slots = requiredReadings(key);
  const counts = steps.map(() => 0);
  const orderedReadings: Reading[] = [];
  const failedSlots: number[] = [];
  if (!slots.length) return { fractions: counts, orderedReadings, failedSlots };

  // Include missing positions so the correction also shows what was omitted.
  // Only non-empty entries can create additional positions in a sparse draft.
  const positions = new Set(slots.map((_, index) => index));
  const responses = answersByStep.map(values => {
    if (values.filter(Boolean).length > slots.length) return [];
    const row = values.map(normalizeAnswer);
    row.forEach((value, index) => {
      if (value) positions.add(index);
    });
    return row;
  });

  // One submitted reading can earn credit against one required reading. Never
  // assemble a correct answer from parts of two alternative interpretations.
  const options = slots.map(slot =>
    slot.map(path => ({
      path,
      spellings: steps.map(step =>
        path[step] ? getAcceptedAnswersForStep(step, path[step]).map(normalizeAnswer) : []
      ),
    }))
  );
  // Prefer earlier fields on ties (case before number, for example). One more
  // correct field must outweigh every possible tiebreak in the assignment.
  const fieldWeight = 1 + slots.length * steps.length ** 2;
  const comparisons = [...positions]
    .sort((a, b) => a - b)
    .map(position =>
      options.map(readings => {
        let best = { weight: 0, matches: [] as number[], path: readings[0].path };
        for (const { path, spellings } of readings) {
          const matches = spellings.flatMap((aliases, step) =>
            aliases.includes(responses[step]?.[position]) ? [step] : []
          );
          const weight = matches.reduce((sum, step) => sum + fieldWeight + steps.length - step, 0);
          if (weight > best.weight) best = { weight, matches, path };
        }
        return best;
      })
    );
  const pairs = bestPairing(comparisons.map(row => row.map(pair => pair.weight)));
  for (const [submitted, expected] of pairs.sort(([a], [b]) => a - b)) {
    const { matches, path } = comparisons[submitted][expected];
    for (const step of matches) counts[step]++;
    if (matches.length < steps.length) failedSlots.push(submitted);
    orderedReadings.push(path);
  }
  return { fractions: counts.map(count => count / slots.length), orderedReadings, failedSlots };
}

/** A missing entry loses only its own share. Too many answers zero just that step. */
export function evaluateRequireAll(items: MultiAnswerFormIdentificationItem[], answers: Record<string, string>) {
  if (!items.length) return { fractions: [], orderedReadings: [], failedSlots: [] };
  return matchSteps(
    items.map(item => item.step),
    items.map(item => splitStepAnswer(answers[item.id] ?? '')),
    items[0]
  );
}

/** Practice requires full credit on every step completed so far. */
export function validatePartialMultiAnswerPaths(
  answerSlotsSoFar: string[][],
  stepsCompleted: FormIdentificationStep[],
  primaryFormPaths: Key['primaryFormPaths'],
  readingAlternatives?: Key['readingAlternatives']
) {
  const { failedSlots, orderedReadings } = matchSteps(stepsCompleted, answerSlotsSoFar, {
    primaryFormPaths,
    readingAlternatives,
  });
  const isCorrect = orderedReadings.length > 0 && stepsCompleted.length > 0 && failedSlots.length === 0;
  return { isCorrect, failedSlots, orderedReadings };
}

export function validateMultiAnswerStep(
  userAnswer: string,
  currentItem: MultiAnswerFormIdentificationItem,
  previous?: string[][]
) {
  const item = MultiAnswerFormIdentificationItemSchema.parse(currentItem);
  const userParts = splitStepAnswer(userAnswer);
  const rejected = { isCorrect: false, answerSlots: [] as string[] };
  if (userParts.filter(Boolean).length !== item.expectedAnswerCount) return rejected;
  if (previous && previous.length !== item.stepIndex) return rejected;

  const steps = previous ? item.steps.slice(0, item.stepIndex + 1) : [item.step];
  const { isCorrect } = validatePartialMultiAnswerPaths(
    [...(previous ?? []), userParts],
    steps,
    item.primaryFormPaths,
    item.readingAlternatives
  );
  return isCorrect ? { isCorrect, answerSlots: userParts } : rejected;
}
