'use client';

import React, { useEffect, useId, useRef } from 'react';
import { Plus, X } from 'lucide-react';
import { Button } from '../button';
import { cn } from '@/src/lib/utils';
import { formatLabel } from '@/src/utils/label-formatter';
import {
  changeEntry,
  entryOptions,
  entryValue,
  isEntryFieldLocked,
  type EntryPartOfSpeech,
  type MorphologyEntry,
} from '@/src/lib/morphology/entries';
import {
  EntryPartOfSpeechSchema,
  FormIdentificationStepSchema,
  type FormIdentificationStep,
} from '@/src/types/exercises/schemas/form-identification';

/**
 * Dropdown settings for a single-field prompt, or null when it predates entryPartOfSpeech or carries
 * values this client does not recognise. Such prompts keep the text input.
 */
const entryStepsSchema = FormIdentificationStepSchema.array().min(1);
export function entryFieldConfig(prompt: object) {
  if (!('entryPartOfSpeech' in prompt) || !('steps' in prompt)) return null;
  const partOfSpeech = EntryPartOfSpeechSchema.safeParse(prompt.entryPartOfSpeech);
  const steps = entryStepsSchema.safeParse(prompt.steps);
  return partOfSpeech.success && steps.success ? { partOfSpeech: partOfSpeech.data, steps: steps.data } : null;
}

interface Props {
  entries: MorphologyEntry[];
  steps: readonly FormIdentificationStep[];
  partOfSpeech: EntryPartOfSpeech;
  onChange: (entries: MorphologyEntry[]) => void;
  /** Adds a Check button. Without it, as in section review, each selection is the answer. */
  onSubmit?: () => void;
  /** Whether Check can run, given the serialized answer. */
  canSubmit?: boolean;
  disabled?: boolean;
  /** Accessible name of the whole answer. */
  legend?: string;
  showLegend?: boolean;
}

const SELECT_CLASSNAME =
  'flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm ring-offset-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:cursor-not-allowed';

/**
 * One row of dropdowns per entry, one dropdown per configured step. The options depend only on the
 * prompt, and students may add as many entries as they like, independently of the answer key.
 */
export function MorphologyEntryField({
  entries,
  steps,
  partOfSpeech,
  onChange,
  onSubmit,
  canSubmit = false,
  disabled,
  legend = 'Your answer',
  showLegend = false,
}: Props) {
  const baseId = useId();
  const fieldRef = useRef<HTMLFieldSetElement>(null);
  const addButtonRef = useRef<HTMLButtonElement>(null);
  const wasDisabledRef = useRef(false);
  const focusAddedEntry = useRef(false);
  useEffect(() => {
    if (focusAddedEntry.current) {
      fieldRef.current?.querySelector<HTMLSelectElement>(':scope > fieldset:last-of-type select')?.focus();
      focusAddedEntry.current = false;
    }
  }, [entries.length]);
  const hasCheck = onSubmit !== undefined;

  // In the player, return focus to the first dropdown when the field is enabled again, as the text input does.
  useEffect(() => {
    if (hasCheck && wasDisabledRef.current && !disabled) {
      fieldRef.current?.querySelector<HTMLSelectElement>('select:not(:disabled)')?.focus();
    }
    wasDisabledRef.current = !!disabled;
  }, [disabled, hasCheck]);

  const update = (index: number, step: FormIdentificationStep, value: string) =>
    onChange(entries.map((entry, i) => (i === index ? changeEntry(entry, step, value, partOfSpeech) : entry)));

  const remove = (index: number) => {
    onChange(entries.filter((_, i) => i !== index));
    addButtonRef.current?.focus();
  };

  const content = (
    <>
      <fieldset ref={fieldRef} disabled={disabled} className="space-y-3">
        <legend className={showLegend ? 'mb-2.5 text-sm font-medium leading-relaxed text-slate-700' : 'sr-only'}>
          {legend}
        </legend>
        {entries.map((entry, index) => {
          const entryLabel = `Entry ${index + 1}`;
          const invariantLabel = entry.invariantStep ? formatLabel(entry.invariantStep) : '';
          return (
            <fieldset key={index} className="relative rounded-md border border-gray-200 p-3 pt-2">
              <legend className="px-1 text-sm font-medium text-gray-700">{entryLabel}</legend>
              {entries.length > 1 && (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="absolute right-2 top-1 h-8"
                  aria-label={`Remove entry ${index + 1}`}
                  onClick={() => remove(index)}>
                  <X className="h-4 w-4" aria-hidden="true" />
                  Remove
                </Button>
              )}
              <div
                className={cn(
                  'grid gap-3',
                  steps.length > 1 && 'sm:grid-cols-2',
                  steps.length > 2 && 'lg:grid-cols-3',
                  entries.length > 1 && 'pt-8 sm:pt-6'
                )}>
                {steps.map(step => {
                  const id = `${baseId}-${index}-${step}`;
                  const locked = isEntryFieldLocked(entry, step, partOfSpeech);
                  const value = entryValue(entry, step, partOfSpeech);
                  const options = entryOptions(step, partOfSpeech, steps);
                  // Keep an unexpected restored value visible instead of silently showing a blank choice.
                  if (value && !options.some(option => option.value === value)) {
                    options.push({ value, label: formatLabel(value) });
                  }
                  return (
                    <div key={step} className="space-y-1">
                      <label htmlFor={id} className="block text-sm font-medium text-gray-700">
                        {formatLabel(step)}
                      </label>
                      <select
                        id={id}
                        value={value}
                        disabled={locked}
                        aria-describedby={locked ? `${id}-note` : undefined}
                        onChange={event => update(index, step, event.target.value)}
                        className={cn(
                          SELECT_CLASSNAME,
                          locked ? 'border-dashed bg-gray-100 text-gray-600 italic' : 'disabled:opacity-50'
                        )}>
                        <option value="">Choose…</option>
                        {options.map(option => (
                          <option key={option.value} value={option.value}>
                            {option.label}
                          </option>
                        ))}
                      </select>
                      {locked && (
                        <p id={`${id}-note`} className="text-xs text-gray-500">
                          Filled in because {invariantLabel} is Indeclinable. Change {invariantLabel} to edit.
                        </p>
                      )}
                    </div>
                  );
                })}
              </div>
            </fieldset>
          );
        })}
      </fieldset>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Button
          ref={addButtonRef}
          type="button"
          variant="outline"
          size="sm"
          disabled={disabled}
          onClick={() => {
            focusAddedEntry.current = true;
            onChange([...entries, { values: {} }]);
          }}>
          <Plus className="h-4 w-4" aria-hidden="true" />
          Add entry
        </Button>
        {hasCheck && (
          <Button type="submit" disabled={disabled || !canSubmit} className="bg-roman-red text-white hover:bg-red-700">
            Check
          </Button>
        )}
      </div>
    </>
  );

  if (!onSubmit) return <div className="space-y-3">{content}</div>;
  return (
    <form
      noValidate
      onSubmit={event => {
        event.preventDefault();
        if (!disabled && canSubmit) onSubmit();
      }}
      className="space-y-3">
      {content}
    </form>
  );
}
