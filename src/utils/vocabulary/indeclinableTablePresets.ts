import {
  AdjectiveDeclensionTableSchema,
  DeclensionTableSchema,
  type AdjectiveDeclensionTable,
  type DeclensionNumberForms,
  type DeclensionTable,
  type GenderForms,
} from '@/shared/types/vocabulary/schemas/declension';
import { DegreesTableSchema, type DegreesTable } from '@/shared/types/vocabulary/schemas/adjective';
import { buildEmptyFromSchema } from '@/src/utils/schema-defaults';

export type IndeclinableNounPreset = 'nom-acc-sg' | 'all-sg' | 'all' | 'clear';
export type IndeclinableAdjectivePreset = 'all' | 'plural' | 'singular' | 'clear';

const NON_LOCATIVE_CASES = [
  'nominative',
  'genitive',
  'dative',
  'accusative',
  'ablative',
  'vocative',
] as const;

const NOM_ACC_CASES = ['nominative', 'accusative'] as const;

const splitForms = (value?: string | null): string[] =>
  (value ?? '')
    .split(/[,;/]+/)
    .map(part => part.trim())
    .filter(Boolean);

/** Extracts unique non-empty headword + alternate forms for indeclinable quick-fill. */
export function parseIndeclinableSurfaceForms(word: string, alternateForm?: string | null): string[] {
  return [...new Set([...splitForms(word), ...splitForms(alternateForm)])];
}

const cellForms = (forms: string[], include: boolean): string[] | null =>
  include && forms.length > 0 ? [...forms] : null;

const numberForms = (forms: string[], singular: boolean, plural: boolean): DeclensionNumberForms => ({
  singular: cellForms(forms, singular),
  plural: cellForms(forms, plural),
});

const genderForms = (forms: string[], singular: boolean, plural: boolean): GenderForms => ({
  masculine: numberForms(forms, singular, plural),
  feminine: numberForms(forms, singular, plural),
  neuter: numberForms(forms, singular, plural),
});

export function buildIndeclinableNounTable(forms: string[], preset: IndeclinableNounPreset): DeclensionTable {
  const table = buildEmptyFromSchema(DeclensionTableSchema) as DeclensionTable;
  if (preset === 'clear' || forms.length === 0) return table;

  const cases = preset === 'nom-acc-sg' ? NOM_ACC_CASES : NON_LOCATIVE_CASES;
  const includePlural = preset === 'all';

  for (const grammaticalCase of cases) {
    table[grammaticalCase] = numberForms(forms, true, includePlural);
  }
  return table;
}

export function buildIndeclinableAdjectivePositiveTable(
  forms: string[],
  preset: IndeclinableAdjectivePreset
): AdjectiveDeclensionTable {
  const table = buildEmptyFromSchema(AdjectiveDeclensionTableSchema) as AdjectiveDeclensionTable;
  if (preset === 'clear' || forms.length === 0) return table;

  const includeSingular = preset === 'all' || preset === 'singular';
  const includePlural = preset === 'all' || preset === 'plural';

  for (const grammaticalCase of NON_LOCATIVE_CASES) {
    table[grammaticalCase] = genderForms(forms, includeSingular, includePlural);
  }
  return table;
}

/** Updates only the positive degree so declined comparative/superlative forms (e.g. nēquior, potior) stay intact. */
export function buildIndeclinableAdjectiveDegreesTable(
  existingTable: unknown,
  forms: string[],
  preset: IndeclinableAdjectivePreset
): DegreesTable {
  const emptyDegrees = buildEmptyFromSchema(DegreesTableSchema) as DegreesTable;
  const existing = existingTable && typeof existingTable === 'object' ? (existingTable as Partial<DegreesTable>) : {};
  return {
    positive: buildIndeclinableAdjectivePositiveTable(forms, preset),
    comparative: existing.comparative ?? emptyDegrees.comparative,
    superlative: existing.superlative ?? emptyDegrees.superlative,
  };
}
