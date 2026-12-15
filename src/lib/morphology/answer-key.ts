import type {
  FormIdentificationItem,
  SingleFieldFormIdentificationItem,
} from '@/src/types/exercises/schemas/form-identification';

export type Reading = FormIdentificationItem['primaryFormPaths'][number];

// New exercises use the same fields from generation through delivery. A primary
// reading is required once, even if several selected table cells produced it.
export type MorphologyAnswerKey = Pick<
  SingleFieldFormIdentificationItem,
  'steps' | 'primaryFormPaths' | 'optionalFormPaths'
>;

/** Older attempts froze alternatives by primary index. Honor their original key. */
export function requiredReadings(
  item: Pick<FormIdentificationItem, 'primaryFormPaths' | 'readingAlternatives'>
): Reading[][] {
  return item.primaryFormPaths.map((primary, index) => [primary, ...(item.readingAlternatives?.[index] ?? [])]);
}
