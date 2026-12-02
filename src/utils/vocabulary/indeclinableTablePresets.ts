import {
  AdjectiveDeclensionTableSchema,
  DeclensionTableSchema,
  type AdjectiveDeclensionTable,
  type DeclensionNumberForms,
  type DeclensionTable,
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

function fillNumberForms(
  existing: DeclensionNumberForms | undefined,
  forms: string[],
  singular: boolean,
  plural: boolean
): DeclensionNumberForms {
  return {
    singular: singular ? [...forms] : (existing?.singular ?? null),
    plural: plural ? [...forms] : (existing?.plural ?? null),
  };
}

export function buildIndeclinableNounTable(
  forms: string[],
  preset: IndeclinableNounPreset,
  existing?: Partial<DeclensionTable>
): DeclensionTable {
  const empty = buildEmptyFromSchema(DeclensionTableSchema) as DeclensionTable;
  if (preset === 'clear') return empty;
  const table = { ...empty, ...existing };
  if (!forms.length) return table;
  for (const grammaticalCase of preset === 'nom-acc-sg' ? NOM_ACC_CASES : NON_LOCATIVE_CASES) {
    table[grammaticalCase] = fillNumberForms(table[grammaticalCase], forms, true, preset === 'all');
  }
  return table;
}

export function buildIndeclinableAdjectivePositiveTable(
  forms: string[],
  preset: IndeclinableAdjectivePreset,
  existing?: Partial<AdjectiveDeclensionTable>
): AdjectiveDeclensionTable {
  const empty = buildEmptyFromSchema(AdjectiveDeclensionTableSchema) as AdjectiveDeclensionTable;
  if (preset === 'clear') return empty;
  const table = { ...empty, ...existing };
  if (!forms.length) return table;
  for (const grammaticalCase of NON_LOCATIVE_CASES) {
    const row = { ...table[grammaticalCase] };
    for (const gender of ['masculine', 'feminine', 'neuter'] as const) {
      row[gender] = fillNumberForms(row[gender], forms, preset !== 'plural', preset !== 'singular');
    }
    table[grammaticalCase] = row;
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
    positive: buildIndeclinableAdjectivePositiveTable(forms, preset, existing.positive),
    comparative: existing.comparative ?? emptyDegrees.comparative,
    superlative: existing.superlative ?? emptyDegrees.superlative,
  };
}
