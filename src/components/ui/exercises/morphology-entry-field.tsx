'use client';

import React, { useEffect, useId, useRef } from 'react';
import { ChevronDown, Lock, Plus, X } from 'lucide-react';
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
  /** Guidance shown under a visible legend and announced with the group. */
  description?: React.ReactNode;
}

const SELECT_CLASSNAME =
  'h-10 w-full appearance-none truncate rounded-lg border border-slate-300 bg-white pl-3 pr-9 text-sm text-slate-900 shadow-sm transition-colors hover:border-slate-400 focus-visible:border-roman-red focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-roman-red/40 disabled:cursor-not-allowed';

/**
 * Phones get one row per field with the label beside its dropdown, so values are not cut off. Wider
 * screens use balanced columns, so no row ends with a lone dropdown where it can be avoided.
 */
const GRID_COLUMNS: Record<number, string> = {
  1: 'sm:max-w-sm',
  2: 'sm:grid-cols-2',
  3: 'sm:grid-cols-3',
  4: 'sm:grid-cols-2 lg:grid-cols-4',
  5: 'sm:grid-cols-3',
  6: 'sm:grid-cols-3',
};
const MANY_FIELD_COLUMNS = 'sm:grid-cols-3 lg:grid-cols-4';

const listFormat = new Intl.ListFormat('en', { type: 'conjunction' });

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
  description,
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
      <fieldset
        ref={fieldRef}
        disabled={disabled}
        aria-describedby={description ? `${baseId}-description` : undefined}
        className="space-y-3 disabled:opacity-60">
        <legend className={showLegend ? 'text-sm font-medium leading-relaxed text-slate-700' : 'sr-only'}>
          {legend}
        </legend>
        {description && (
          <p id={`${baseId}-description`} className="!mt-1 text-xs leading-relaxed text-roman-stone">
            {description}
          </p>
        )}
        {entries.map((entry, index) => {
          const entryLabel = `Entry ${index + 1}`;
          const invariantLabel = entry.invariantStep ? formatLabel(entry.invariantStep) : '';
          const lockedSteps = steps.filter(step => isEntryFieldLocked(entry, step, partOfSpeech));
          const noteId = `${baseId}-${index}-locked`;
          return (
            <fieldset key={index} className="relative rounded-xl border border-slate-200 bg-slate-50/70 p-3 sm:p-4">
              <legend className="float-left mb-2.5 flex h-7 items-center text-xs font-semibold uppercase tracking-wide text-slate-500">
                {entryLabel}
              </legend>
              {entries.length > 1 && (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="absolute right-1.5 top-2.5 h-7 gap-1 px-2 font-sans text-xs text-slate-500 hover:bg-red-50 hover:text-roman-red sm:right-2.5 sm:top-3.5"
                  aria-label={`Remove entry ${index + 1}`}
                  onClick={() => remove(index)}>
                  <X className="h-3.5 w-3.5" aria-hidden="true" />
                  Remove
                </Button>
              )}
              <div
                className={cn(
                  'clear-left grid gap-x-3 gap-y-2 sm:gap-y-3',
                  GRID_COLUMNS[steps.length] ?? MANY_FIELD_COLUMNS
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
                  const Icon = locked ? Lock : ChevronDown;
                  return (
                    <div
                      key={step}
                      className="grid min-w-0 grid-cols-[6rem_minmax(0,1fr)] items-center gap-x-3 sm:block">
                      <label htmlFor={id} className="block truncate text-xs font-medium text-slate-600 sm:mb-1">
                        {formatLabel(step)}
                      </label>
                      <div className="relative">
                        <select
                          id={id}
                          value={value}
                          disabled={locked}
                          aria-describedby={locked ? noteId : undefined}
                          onChange={event => update(index, step, event.target.value)}
                          className={cn(
                            SELECT_CLASSNAME,
                            locked && 'border-dashed bg-slate-100 text-slate-500 shadow-none hover:border-slate-300',
                            !locked && !value && 'text-slate-400'
                          )}>
                          <option value="" className="text-slate-400">
                            Choose…
                          </option>
                          {options.map(option => (
                            <option key={option.value} value={option.value} className="text-slate-900">
                              {option.label}
                            </option>
                          ))}
                        </select>
                        <Icon
                          className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
                          aria-hidden="true"
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
              {lockedSteps.length > 0 && (
                <p id={noteId} className="mt-2.5 flex items-start gap-1.5 text-xs leading-relaxed text-slate-500">
                  <Lock className="mt-0.5 h-3 w-3 shrink-0" aria-hidden="true" />
                  <span>
                    Filled in because {invariantLabel} is Indeclinable. Change {invariantLabel} to edit{' '}
                    {listFormat.format(lockedSteps.map(formatLabel))}.
                  </span>
                </p>
              )}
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
          className="gap-1.5"
          disabled={disabled}
          onClick={() => {
            focusAddedEntry.current = true;
            onChange([...entries, { values: {} }]);
          }}>
          <Plus className="h-4 w-4" aria-hidden="true" />
          Add entry
        </Button>
        {hasCheck && (
          <Button
            type="submit"
            disabled={disabled || !canSubmit}
            className="min-w-24 bg-roman-red text-white hover:bg-red-700">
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
