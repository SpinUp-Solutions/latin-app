'use client';

import React, { useEffect, useId, useLayoutEffect, useRef } from 'react';
import { Copy, Lock, Plus, Trash2, X } from 'lucide-react';
import { Button } from '../button';
import { cn } from '@/src/lib/utils';
import { MorphologyCombobox, type SelectionAction } from './morphology-combobox';
import styles from './morphology-entry.module.css';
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
  lastQuestion?: boolean;
  practice?: boolean;
  disabled?: boolean;
}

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
  lastQuestion,
  practice = false,
  disabled,
}: Props) {
  const { steps, partOfSpeech, format } = field;
  const { previous, linkedRows } = context;
  const entries = visibleEntries(field, linkedRows);
  const allowMultiple = format !== 'one-reading';
  const detailed = format === 'single-field' && steps.length >= 4;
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
  const hasCheck = onSubmit !== undefined;

  // Test advancement can finish in one render without an intermediate disabled state.
  useEffect(() => {
    const last = lastPrompt.current;
    if (hasCheck && !disabled && (last.questionId !== questionId || last.disabled)) {
      fieldRef.current?.querySelector<HTMLInputElement>('input:not(:disabled)')?.focus();
    }
    lastPrompt.current = { questionId, disabled };
  }, [disabled, hasCheck, questionId]);

  // A change can unlock the destination. Focus it only once React has updated disabled fields.
  const nextField = useRef<number | null>(null);
  useLayoutEffect(() => {
    if (nextField.current === null) return;
    fieldRef.current?.querySelectorAll('input')[nextField.current]?.focus();
    nextField.current = null;
  }, [field]);

  const addEntry = (rows: MorphologyEntry[], source?: MorphologyEntry) => {
    const row = source ? { ...source, values: { ...source.values } } : { values: {} };
    const firstEditable = steps.findIndex(step => !isEntryFieldLocked(row, step, partOfSpeech));
    nextField.current = rows.length * steps.length + firstEditable;
    changeRows([...rows, row]);
  };

  const update = (index: number, step: FormIdentificationStep, value: string, action: SelectionAction = 'pick') => {
    const rows = entries.map((entry, i) => (i === index ? changeEntry(entry, step, value, partOfSpeech) : entry));
    if (action === 'pick') return changeRows(rows);

    const cells = rows.flatMap(entry =>
      steps.map(key => ({
        locked: isEntryFieldLocked(entry, key, partOfSpeech),
        value: entryValue(entry, key, partOfSpeech),
      }))
    );
    const current = index * steps.length + steps.indexOf(step);
    const following = cells.findIndex((cell, i) => i > current && !cell.locked);
    // Don't check a partially filled row if the student started in the middle.
    const destination = following >= 0 ? following : cells.findIndex(cell => !cell.value);
    if (destination >= 0) {
      nextField.current = destination;
      return changeRows(rows);
    }
    if (action === 'add' && allowMultiple) return addEntry(rows);
    changeRows(rows);
    if (!hasCheck) focusNextPrompt();
  };

  // Review saves each selection. In the player only the Check button can finish a prompt.
  const focusNextPrompt = () => {
    const currentGroup = fieldRef.current;
    const scope = currentGroup?.closest('[data-answer-section]');
    if (!currentGroup || !scope) return;
    const groups = Array.from(scope.querySelectorAll('[data-morphology-fields]'));
    groups[groups.indexOf(currentGroup) + 1]?.querySelector<HTMLInputElement>('input:not(:disabled)')?.focus();
  };

  const remove = (index: number) => {
    changeRows(entries.filter((_, i) => i !== index));
    addButtonRef.current?.focus();
  };

  return (
    <div className={allowMultiple ? 'space-y-3' : 'flex flex-wrap items-end gap-3'}>
      <fieldset
        ref={fieldRef}
        data-morphology-fields
        disabled={disabled}
        aria-describedby={instruction ? `${baseId}-description` : undefined}
        className={cn('min-w-0 space-y-2 disabled:opacity-70', !allowMultiple && 'flex-[1_1_15rem]')}>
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
        <div className={detailed ? 'space-y-3' : 'space-y-2'}>
          {entries.map((entry, index) => {
            const linked = format === 'all-readings' && index < linkedRows;
            const actionLabel = `${linked ? 'Clear' : 'Remove'} entry ${index + 1}`;
            const entryLabel = `Entry ${index + 1}`;
            const invariantLabel = entry.invariantStep ? formatLabel(entry.invariantStep) : '';
            const lockedSteps = steps.filter(step => isEntryFieldLocked(entry, step, partOfSpeech));
            const noteId = `${baseId}-${index}-locked`;
            const rowAction = entries.length > 1 && (
              <Button
                type="button"
                variant="ghost"
                size={linked ? 'sm' : 'icon'}
                className={cn(
                  'h-8 shrink-0 gap-1 px-1.5 font-sans text-xs text-slate-500 hover:bg-red-50 hover:text-roman-red',
                  !linked && 'w-8'
                )}
                aria-label={actionLabel}
                title={actionLabel}
                disabled={linked && !entry.values[steps[0]]}
                onClick={event => {
                  if (!linked) return remove(index);
                  // Require All asks one field at a time. Leave the other rows in place.
                  update(index, steps[0], '');
                  event.currentTarget.closest('fieldset')?.querySelector('input')?.focus();
                }}>
                {linked ? (
                  <>
                    <X className="h-3.5 w-3.5" aria-hidden="true" />
                    Clear
                  </>
                ) : (
                  <Trash2 className="h-4 w-4" aria-hidden="true" />
                )}
              </Button>
            );
            return (
              <fieldset
                key={index}
                className={cn(
                  'min-w-0',
                  styles.entry,
                  detailed && 'rounded-xl border border-stone-200 bg-stone-50/60 p-3 focus-within:border-roman-red/40'
                )}>
                {allowMultiple && <legend className="sr-only">{entryLabel}</legend>}
                {detailed && (
                  <div className="mb-2 flex min-h-8 flex-wrap items-center gap-1">
                    <span
                      aria-hidden="true"
                      className="mr-auto text-xs font-semibold uppercase tracking-wider text-roman-red">
                      {entryLabel}
                    </span>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="h-8 gap-1.5 px-2 font-sans text-xs text-stone-600 hover:bg-roman-parchment hover:text-roman-red"
                      aria-label={`Duplicate entry ${index + 1}`}
                      disabled={!steps.every(step => entryValue(entry, step, partOfSpeech))}
                      onClick={() => addEntry(entries, entry)}>
                      <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                      Duplicate
                    </Button>
                    {rowAction}
                  </div>
                )}
                <div className={cn(allowMultiple && !detailed && styles.shortRow)}>
                  {allowMultiple && !detailed && (
                    <span
                      aria-hidden="true"
                      className="flex h-6 w-6 items-center justify-center rounded-full bg-roman-red/10 text-xs font-semibold tabular-nums text-roman-red">
                      {index + 1}
                    </span>
                  )}
                  <div className={cn(styles.fields, (steps.length === 5 || steps.length === 6) && styles.thirds)}>
                    {previous.length > 0 && (
                      <div className="flex min-w-0 flex-[1_1_10rem] flex-wrap items-center gap-x-3 gap-y-1 text-sm text-slate-600">
                        {previous.map(({ step, values }) => (
                          <span key={step}>
                            {formatLabel(step)}: {values[index] ? optionLabel(values[index]) : '—'}
                          </span>
                        ))}
                      </div>
                    )}
                    {options.map(({ step, choices }) => {
                      const id = `${baseId}-${index}-${step}`;
                      const locked = isEntryFieldLocked(entry, step, partOfSpeech);
                      const value = entryValue(entry, step, partOfSpeech);

                      return (
                        <MorphologyCombobox
                          key={step}
                          id={id}
                          step={step}
                          value={value}
                          choices={choices}
                          locked={locked}
                          describedBy={
                            locked || (lockedSteps.length && entry.invariantStep === step) ? noteId : undefined
                          }
                          onSelect={(selection, action) => update(index, step, selection, action)}
                        />
                      );
                    })}
                  </div>
                  {!detailed && rowAction}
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
        </div>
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
              className="h-10 gap-1.5 border-dashed border-roman-red/50 font-sans text-roman-red hover:border-roman-red hover:bg-red-50"
              disabled={disabled}
              onClick={() => addEntry(entries)}>
              <Plus className="h-4 w-4" aria-hidden="true" />
              Add entry
            </Button>
          )}
          {hasCheck && (
            <Button
              type="button"
              disabled={disabled || !canSubmit}
              onClick={() => {
                onSubmit();
                if (!practice && lastQuestion) focusNextPrompt();
              }}
              className="ml-auto min-w-24 bg-roman-red text-white hover:bg-red-700">
              Check
            </Button>
          )}
        </div>
      )}
    </div>
  );
}
