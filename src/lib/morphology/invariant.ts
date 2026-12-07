import type { ExerciseWordResponse } from '@/src/types/api/exercise-word-responses';
import type { FormIdentificationStep } from '@/src/types/exercises/schemas/form-identification';
import { stripMacrons } from '@/src/utils/exercises/helpers';
import { parseIndeclinableSurfaceForms } from '@/src/utils/vocabulary/indeclinableTablePresets';

const nounFields = ['declension', 'case', 'number'] as const;
const adjectiveFields = [...nounFields, 'gender'] as const;

/** A noun retains its lexical gender. An adjective retains its degree. */
export function invariantFields(pos: string): readonly FormIdentificationStep[] {
  if (pos === 'noun') return nounFields;
  if (pos === 'adjective') return adjectiveFields;
  return [];
}

/**
 * True when an indeclinable noun/adjective's selected form is its invariant headword/alternate form
 * (e.g. fās, frūgī, quattuor, positive nēquam, nīl, pote), and false for declined forms stored in
 * the same table (e.g. comparative/superlative nēquior/nēquissimus, oblique nihilī/nihilō, plural mīlia).
 */
export function isInvariantIndeclinableForm(word: ExerciseWordResponse): boolean {
  if ((word.part_of_speech !== 'noun' && word.part_of_speech !== 'adjective') || word.declension !== 'indeclinable') {
    return false;
  }
  const selectedKey = stripMacrons(word.selected_form || '')
    .toLowerCase()
    .trim();
  if (!selectedKey) return false;

  const headwordForms = parseIndeclinableSurfaceForms(word.root_word || '', word.alternate_form).map(form =>
    stripMacrons(form).toLowerCase().trim()
  );
  return headwordForms.includes(selectedKey);
}
