'use client';

import React, { useEffect, useId, useRef } from 'react';
import { ChevronDown, Lock, Plus, X } from 'lucide-react';
import { Button } from '../button';
import { cn } from '@/src/lib/utils';
import { formatLabel } from '@/src/utils/label-formatter';
import {
  changeEntry,
  entryOptions,
  entryProgress,
  entryValue,
  isEntryFieldLocked,
  optionLabel,
  serializeEntries,
  type EntryDraft,
  type MorphologyDraft,
  type MorphologyEntry,
  type PreviousStep,
} from '@/src/lib/morphology/entries';
import type { MorphologyResponseFormat } from '@/src/lib/morphology/response-format';
import type { FormIdentificationStep } from '@/src/types/exercises/schemas/form-identification';

interface Props {
  field: EntryDraft;
  previous: PreviousStep[];
  onChange: (draft: MorphologyDraft) => void;
  /** Adds a Check button. Without it, as in section review, each selection is the answer. */
  onSubmit?: () => void;
  practice?: boolean;
  disabled?: boolean;
}

const SELECT_CLASSNAME =
  'h-10 w-full appearance-none rounded-lg border border-slate-300 bg-white pl-3 pr-8 text-sm text-slate-900 shadow-sm transition-colors hover:border-slate-400 focus-visible:border-roman-red focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-roman-red/40 disabled:cursor-not-allowed';

const listFormat = new Intl.ListFormat('en', { type: 'conjunction' });

const instructions: Record<MorphologyResponseFormat, string> = {
  'one-reading': 'Follow the same reading throughout this word.',
  'all-readings': 'Add an entry for each reading. Keep the same order at every step, even when values repeat.',
  'single-field': 'Identify all readings for this exercise. Use Add entry for each additional reading, in any order.',
};

/** Rows, choices, and Check depend only on the prompt and the student's own selections. */
export function MorphologyEntryField({ field, previous, onChange, onSubmit, practice = false, disabled }: Props) {
  const { entries, steps, partOfSpeech, format } = field;
  const allowMultiple = format !== 'one-reading';
  const { hasAnswer, partial, duplicate } = entryProgress(field);
  const canSubmit = hasAnswer && !(practice && partial);
  const options = steps.map(step => ({ step, choices: entryOptions(step, partOfSpeech, steps) }));
  const changeRows = (rows: MorphologyEntry[]) =>
    onChange({ field: { ...field, entries: rows }, answer: serializeEntries(rows, steps, partOfSpeech, format) });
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
    changeRows(entries.map((entry, i) => (i === index ? changeEntry(entry, step, value, partOfSpeech) : entry)));

  const remove = (index: number) => {
    changeRows(entries.filter((_, i) => i !== index));
    addButtonRef.current?.focus();
  };

  const content = (
    <>
      <fieldset
        ref={fieldRef}
        disabled={disabled}
        aria-describedby={`${baseId}-description`}
        className="min-w-0 space-y-3 disabled:opacity-70">
        <legend className="sr-only">Identify {steps.map(formatLabel).join(', ')}</legend>
        <div id={`${baseId}-description`} className="!mt-0 text-sm leading-relaxed text-slate-600">
          {instructions[format]}
        </div>
        {entries.map((entry, index) => {
          const entryLabel = `Entry ${index + 1}`;
          const invariantLabel = entry.invariantStep ? formatLabel(entry.invariantStep) : '';
          const lockedSteps = steps.filter(step => isEntryFieldLocked(entry, step, partOfSpeech));
          const noteId = `${baseId}-${index}-locked`;
          return (
            <fieldset key={index} className="relative min-w-0 rounded-xl border border-slate-200 bg-slate-50/70 p-3">
              {allowMultiple && (
                <legend className="float-left mb-2 flex h-6 items-center text-xs font-semibold uppercase tracking-wide text-slate-600">
                  {entryLabel}
                </legend>
              )}
              {entries.length > 1 && (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="absolute right-1.5 top-2 h-8 gap-1 px-2 font-sans text-xs text-slate-600 hover:bg-red-50 hover:text-roman-red"
                  aria-label={`Remove entry ${index + 1}`}
                  onClick={() => remove(index)}>
                  <X className="h-3.5 w-3.5" aria-hidden="true" />
                  Remove
                </Button>
              )}
              {previous.length > 0 && (
                <div className="clear-left mb-2 flex flex-wrap gap-x-3 text-sm text-slate-600">
                  {previous.map(({ step, values }) => (
                    <span key={step}>
                      {formatLabel(step)}: {values[index] ? optionLabel(values[index]) : '—'}
                    </span>
                  ))}
                </div>
              )}
              <div className="clear-left grid grid-cols-[repeat(auto-fit,minmax(min(100%,10.5rem),1fr))] gap-x-3 gap-y-2">
                {options.map(({ step, choices }) => {
                  const id = `${baseId}-${index}-${step}`;
                  const locked = isEntryFieldLocked(entry, step, partOfSpeech);
                  const value = entryValue(entry, step, partOfSpeech);
                  const Icon = locked ? Lock : ChevronDown;
                  return (
                    <div key={step} className="flex min-w-0 flex-wrap items-center gap-1">
                      <label htmlFor={id} className="flex-[1_1_6rem] text-xs font-medium text-slate-600">
                        {formatLabel(step)}
                      </label>
                      <div className="relative min-w-0 flex-[3_1_10.5rem]">
                        <select
                          id={id}
                          value={value}
                          disabled={locked}
                          aria-describedby={
                            locked || (lockedSteps.length && entry.invariantStep === step) ? noteId : undefined
                          }
                          onChange={event => update(index, step, event.target.value)}
                          className={cn(
                            SELECT_CLASSNAME,
                            locked && 'border-dashed bg-slate-100 text-slate-500 shadow-none hover:border-slate-300',
                            !locked && !value && 'text-slate-500'
                          )}>
                          <option value="" className="text-slate-400">
                            Choose…
                          </option>
                          {choices.map(option => (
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
              {entry.values.declension === 'indeclinable declension' && !entry.invariantStep && (
                <p className="mt-2 text-xs text-slate-600">
                  You chose an indeclinable word with a specific form. Fill in the other fields manually.
                </p>
              )}
            </fieldset>
          );
        })}
      </fieldset>
      <div aria-live="polite" className="text-sm text-slate-600 empty:hidden">
        {duplicate && <p>Identical entries count only once.</p>}
        {partial && (
          <p>
            {practice
              ? 'Finish each entry or clear it before checking.'
              : 'Incomplete entry. You can still submit for partial credit.'}
          </p>
        )}
      </div>
      {(allowMultiple || hasCheck) && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          {allowMultiple && (
            <Button
              ref={addButtonRef}
              type="button"
              variant="outline"
              size="sm"
              className="gap-1.5 border-slate-300 bg-white font-sans text-roman-red hover:bg-red-50"
              disabled={disabled}
              onClick={() => {
                focusAddedEntry.current = true;
                changeRows([...entries, { values: {} }]);
              }}>
              <Plus className="h-4 w-4" aria-hidden="true" />
              Add entry
            </Button>
          )}
          {hasCheck && (
            <Button
              type="submit"
              disabled={disabled || !canSubmit}
              className="ml-auto min-w-24 bg-roman-red text-white hover:bg-red-700">
              Check
            </Button>
          )}
        </div>
      )}
      {format === 'single-field' && (
        <details className="text-xs leading-relaxed text-slate-600">
          <summary className="w-fit cursor-pointer font-medium">How entries count</summary>
          <p className="mt-1">
            One entry describes one reading of the word. Include every reading selected for this exercise. You can add
            other valid readings without penalty, but they don’t replace the required ones. Blank entries are ignored
            and duplicates count once. Extra wrong guesses can lower your score.
          </p>
          {steps.includes('declension') &&
            options.some(({ choices }) => choices.some(choice => choice.value === 'indeclinable declension')) && (
              <p className="mt-1">
                Choose <strong>Indeclinable</strong> to fill linked fields automatically, or{' '}
                <strong>Indecl. + form</strong> to specify a particular grammatical form.
              </p>
            )}
        </details>
      )}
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
