import type { AdjectiveDeclension, NounDeclension, WordType } from '@/shared/types/vocabulary/schemas/enums';

export interface Word {
  id: string;
  word: string;
  dictionary_entry?: string | null;
  wordType: string;
  translation: string;
  section: string;
  subsection?: string;
  grammaticalInfo: string;
  definitions?: string[];
  etymology?: string;
  pronunciation?: string;
  gender?: string;
  declensionClass?: string;
  declensionType?: string;
  conjugationClass?: string;
  isDeponent?: boolean;
  principalParts?: string[];
  alternateForm?: string;
  createdAt?: Date;
  updatedAt?: Date;
}

export interface VocabularyFilters {
  wordType: string;
  coreType: WordType | null;
  nounDeclension?: NounDeclension[] | 'all';
  adjectiveDeclension?: AdjectiveDeclension[] | 'all';
  search: string;
}

export interface EditingCell {
  rowIndex: number;
  cellKey: string;
  tableType: string;
}
