import React from 'react';
import { MAX_GENERATED_WORD_COUNT } from '@/src/config/generatedExerciseLimits';
import { GeneratedIntegerField } from './GeneratedIntegerField';

interface GeneratedUniqueWordCountFieldProps {
  id: string;
  uniqueWordCount: number | null | undefined;
  count: number | 'all';
  onChange: (uniqueWordCount: number | null) => void;
}

export const GeneratedUniqueWordCountField: React.FC<GeneratedUniqueWordCountFieldProps> = ({
  id,
  uniqueWordCount,
  count,
  onChange,
}) => (
  <GeneratedIntegerField
    id={id}
    label="Unique Words"
    value={uniqueWordCount ?? null}
    max={count === 'all' ? MAX_GENERATED_WORD_COUNT : count}
    disabled={count === 'all'}
    allowEmpty
    placeholder="One form per word"
    description={
      count === 'all'
        ? 'Set a numeric word-form count to limit how many different words are used.'
        : 'Choose how many different words to use. Each can appear again in a different form. Leave blank to draw a fresh word each time.'
    }
    onCommit={onChange}
  />
);
