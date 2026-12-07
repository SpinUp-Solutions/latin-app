import { PARADIGMS } from '@/src/config/paradigmDefinitions';
import type { FormIdentificationStep } from '@/src/types/exercises/schemas/form-identification';
import type { TableType } from '@/src/utils/schema-helpers';
import { parseFormPathFromString } from '@/src/utils/exerciseFormPaths';
import { getSupportedVerbFormStepsForParsedPath } from '@/src/lib/morphology/verb-forms';

export interface FormPathStepSupport {
  label: string;
  supportedSteps: readonly FormIdentificationStep[];
}

export interface FormPathCompatibility {
  path: string;
  support: FormPathStepSupport;
  applicableSteps: FormIdentificationStep[];
}

export interface FormIdentificationCompatibilitySummary {
  selectedCount: number;
  answerableCount: number;
  skipped: FormPathCompatibility[];
  unknownPaths: string[];
}

// A saved gendered pronoun can carry person, although it is not offered for new questions.
const genderedPronounSteps: readonly FormIdentificationStep[] = ['pronoun_type', 'person', 'gender', 'case', 'number'];

const supportForTableType = (tableType: Exclude<TableType, 'conjugation'>): FormPathStepSupport => {
  switch (tableType) {
    case 'declension':
      return { label: 'Noun forms', supportedSteps: PARADIGMS['noun-declension'].availableSteps };
    case 'adjective-declension':
      return { label: 'Adjective forms', supportedSteps: PARADIGMS['adjective-declension'].availableSteps };
    case 'pronoun-declension':
      return { label: 'Personal pronoun forms', supportedSteps: PARADIGMS['pronoun-personal'].availableSteps };
    case 'pronoun-adjective-declension':
      return { label: 'Gendered pronoun forms', supportedSteps: genderedPronounSteps };
  }
};

/**
 * Returns the grammatical fields a selected table path can answer. This is
 * deliberately path based: a saved selection can contain a mixture of finite
 * verbs, infinitives, participles, gerunds, and supines.
 */
export function getFormPathStepSupport(path: string, tableType: TableType): FormPathStepSupport | null {
  const parsedPath = parseFormPathFromString(path, tableType);
  if (!parsedPath) return null;
  return tableType === 'conjugation'
    ? getSupportedVerbFormStepsForParsedPath(parsedPath)
    : supportForTableType(tableType);
}

/**
 * Same compatibility lookup for paths already parsed into a generated word.
 * The editor uses string paths while student generation uses parsed paths.
 */
export function getParsedFormPathStepSupport(
  partOfSpeech: string,
  path: Record<string, string | undefined>
): FormPathStepSupport | null {
  if (partOfSpeech === 'verb') return getSupportedVerbFormStepsForParsedPath(path);
  if (partOfSpeech === 'noun') return supportForTableType('declension');
  if (partOfSpeech === 'adjective') return supportForTableType('adjective-declension');
  if (partOfSpeech === 'pronoun') {
    return path.gender
      ? supportForTableType('pronoun-adjective-declension')
      : supportForTableType('pronoun-declension');
  }
  return null;
}

export function getApplicableStepsForFormPath(
  path: string,
  tableType: TableType,
  selectedSteps: readonly FormIdentificationStep[]
): FormPathCompatibility | null {
  const support = getFormPathStepSupport(path, tableType);
  if (!support) return null;
  const selected = new Set(selectedSteps);
  return {
    path,
    support,
    applicableSteps: support.supportedSteps.filter(step => selected.has(step)),
  };
}

export function getFormIdentificationCompatibilitySummary(
  tableType: TableType,
  selectedPaths: readonly string[],
  selectedSteps: readonly FormIdentificationStep[]
): FormIdentificationCompatibilitySummary {
  const skipped: FormPathCompatibility[] = [];
  const unknownPaths: string[] = [];
  let answerableCount = 0;

  selectedPaths.forEach(path => {
    const compatibility = getApplicableStepsForFormPath(path, tableType, selectedSteps);
    if (!compatibility) {
      unknownPaths.push(path);
      return;
    }
    if (compatibility.applicableSteps.length === 0) skipped.push(compatibility);
    else answerableCount += 1;
  });

  return {
    selectedCount: selectedPaths.length,
    answerableCount,
    skipped,
    unknownPaths,
  };
}

export function getCompatibilityStepLabels(steps: readonly FormIdentificationStep[]): string {
  const labels = steps.map(step => {
    const humanized = step.replace(/_/g, ' ');
    return humanized.charAt(0).toUpperCase() + humanized.slice(1);
  });

  if (labels.length <= 1) return labels[0] ?? '';
  if (labels.length === 2) return `${labels[0]} or ${labels[1]}`;
  return `${labels.slice(0, -1).join(', ')}, or ${labels[labels.length - 1]}`;
}
