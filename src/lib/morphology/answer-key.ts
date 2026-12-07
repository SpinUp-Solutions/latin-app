import type { FormIdentificationItem, FormIdentificationStep } from '@/src/types/exercises/schemas/form-identification';

export type Reading = FormIdentificationItem['primaryFormPaths'][number];
export type ReadingSlot = { preferred: Reading; alternatives: Reading[] };

export interface MorphologyAnswerKey {
  steps: FormIdentificationStep[];
  required: ReadingSlot[];
  optional: Reading[];
}

type FrozenReadings = Pick<FormIdentificationItem, 'primaryFormPaths' | 'readingAlternatives' | 'optionalFormPaths'>;

/** Frozen items store alternatives by primary index. Keep that representation at the wire boundary. */
export function freezeReadings(key: MorphologyAnswerKey): FrozenReadings {
  const readingAlternatives: Record<string, Reading[]> = {};
  key.required.forEach(({ alternatives }, index) => {
    if (alternatives.length) readingAlternatives[index] = alternatives;
  });
  return {
    primaryFormPaths: key.required.map(slot => slot.preferred),
    optionalFormPaths: key.optional,
    ...(Object.keys(readingAlternatives).length && { readingAlternatives }),
  };
}

export function requiredReadings(item: Pick<FrozenReadings, 'primaryFormPaths' | 'readingAlternatives'>): Reading[][] {
  return item.primaryFormPaths.map((primary, index) => [primary, ...(item.readingAlternatives?.[index] ?? [])]);
}
