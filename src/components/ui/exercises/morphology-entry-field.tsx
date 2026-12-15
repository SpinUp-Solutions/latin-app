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
  visibleEntries,
  type EntryDraft,
  type MorphologyDraft,
  type MorphologyEntry,
  type StepContext,
} from '@/src/lib/morphology/entries';
import { REQUIRE_ALL_SCORING_NOTE, type MorphologyResponseFormat } from '@/src/lib/morphology/response-format';
import type { FormIdentificationStep } from '@/src/types/exercises/schemas/form-identification';

interface Props {
  field: EntryDraft;
  context: StepContext;
  onChange: (draft: MorphologyDraft) => void;
  /** Adds a Check button. Without it, as in section review, each selection is the answer. */
  onSubmit?: () => void;
  questionId?: string;
  practice?: boolean;
  disabled?: boolean;
}

const SELECT_CLASSNAME =
  'h-10 w-full appearance-none rounded-lg border border-slate-300 bg-white pl-3 pr-8 text-sm text-slate-900 shadow-sm transition-colors hover:border-slate-400 focus-visible:border-roman-red focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-roman-red/40 disabled:cursor-not-allowed';

const listFormat = new Intl.ListFormat('en', { type: 'conjunction' });

const instructions: Partial<Record<MorphologyResponseFormat, string>> = {
  'all-readings': 'Add each answer in the same order across steps.',
  'single-field': 'Add an entry for each answer.',
};

/** Rows, choices, and Check depend only on the prompt and the student's own selections. */
export function MorphologyEntryField({
  field,
  context,
  onChange,
  onSubmit,
  questionId,
  practice = false,
  disabled,
}: Props) {
  const { steps, partOfSpeech, format } = field;
  const { previous, linkedRows } = context;
  const entries = visibleEntries(field, linkedRows);
  const allowMultiple = format !== 'one-reading';
  const instruction = instructions[format];
  const showScoringNote = format === 'all-readings' && !practice;
  const { hasAnswer, partial, duplicate } = entryProgress(field);
  const canSubmit = hasAnswer && !(practice && partial);
  const options = steps.map(step => ({ step, choices: entryOptions(step, partOfSpeech, steps) }));
  const offersIndeclinable = options.some(({ choices }) => choices.some(choice => choice.value === 'indeclinable'));
  const changeRows = (rows: MorphologyEntry[]) =>
    onChange({ field: { ...field, entries: rows }, answer: serializeEntries(rows, steps, partOfSpeech, format) });
  const baseId = useId();
  const fieldRef = useRef<HTMLFieldSetElement>(null);
  const addButtonRef = useRef<HTMLButtonElement>(null);
  const lastPrompt = useRef({ questionId, disabled });
  const focusAddedEntry = useRef(false);
  useEffect(() => {
    if (focusAddedEntry.current) {
      fieldRef.current?.querySelector<HTMLSelectElement>(':scope > fieldset:last-of-type select')?.focus();
      focusAddedEntry.current = false;
    }
  }, [entries.length]);
  const hasCheck = onSubmit !== undefined;

  // Test advancement can finish in one render without an intermediate disabled state.
  useEffect(() => {
    const last = lastPrompt.current;
    if (hasCheck && !disabled && (last.questionId !== questionId || last.disabled)) {
      fieldRef.current?.querySelector<HTMLSelectElement>('select:not(:disabled)')?.focus();
    }
    lastPrompt.current = { questionId, disabled };
  }, [disabled, hasCheck, questionId]);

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
        aria-describedby={instruction ? `${baseId}-description` : undefined}
        className="min-w-0 space-y-3 disabled:opacity-70">
        <legend className="sr-only">Identify {steps.map(formatLabel).join(', ')}</legend>
        {instruction && (
          <p id={`${baseId}-description`} className="!mt-0 text-xs text-slate-500">
            {instruction} {showScoringNote && REQUIRE_ALL_SCORING_NOTE}
          </p>
        )}
        {offersIndeclinable && (
          <p className="!mt-1 text-xs text-slate-600">
            Choose Indeclinable for forms that do not change with case or number.
          </p>
        )}
        {entries.map((entry, index) => {
          const linked = format === 'all-readings' && index < linkedRows;
          const action = linked ? 'Clear' : 'Remove';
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
              {entries.length > 1 && (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="absolute right-1.5 top-2 h-8 gap-1 px-2 font-sans text-xs text-slate-600 hover:bg-red-50 hover:text-roman-red"
                  aria-label={`${action} entry ${index + 1}`}
                  disabled={linked && !entry.values[steps[0]]}
                  onClick={event => {
                    if (!linked) return remove(index);
                    // Require All asks one field at a time. Leave the other rows in place.
                    update(index, steps[0], '');
                    event.currentTarget.closest('fieldset')?.querySelector('select')?.focus();
                  }}>
                  <X className="h-3.5 w-3.5" aria-hidden="true" />
                  {action}
                </Button>
              )}
            </fieldset>
          );
        })}
      </fieldset>
      <div aria-live="polite" className="text-xs text-slate-500 empty:hidden">
        {duplicate && <p>Duplicate entries count once.</p>}
        {practice && partial && <p>Complete all fields before checking.</p>}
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
