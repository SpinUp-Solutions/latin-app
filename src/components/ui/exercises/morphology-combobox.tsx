'use client';

import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import * as Popover from '@radix-ui/react-popover';
import { Check, ChevronDown, Lock } from 'lucide-react';
import { Input } from '@/src/components/ui/input';
import { formatLabel } from '@/src/utils/label-formatter';
import styles from './morphology-entry.module.css';
import { cn } from '@/src/lib/utils';
import { getAcceptedAnswersForStep } from '@/src/lib/morphology/answer-spellings';
import { optionLabel } from '@/src/lib/morphology/entries';
import type { FormIdentificationStep } from '@/src/types/exercises/schemas/form-identification';

type Choice = { value: string; label: string };
export type SelectionAction = 'pick' | 'advance' | 'add';
type Props = {
  id: string;
  step: FormIdentificationStep;
  choices: Choice[];
  value: string;
  locked: boolean;
  describedBy?: string;
  onSelect: (value: string, action: SelectionAction) => void;
};

// Prefer the start of a name (Perfect before Imperfect), then abbreviations and other matches.
function matchesFor(choices: Choice[], step: FormIdentificationStep, query: string) {
  const term = query.trim().toLowerCase();
  if (!term) return [];
  const prefixes: Choice[] = [];
  const others: Choice[] = [];
  for (const choice of choices) {
    const label = choice.label.toLowerCase();
    if (label.startsWith(term) || choice.value.startsWith(term)) prefixes.push(choice);
    else if (
      label.includes(term) ||
      getAcceptedAnswersForStep(step, choice.value.replaceAll(' ', '_')).includes(term)
    ) {
      others.push(choice);
    }
  }
  return [...prefixes, ...others];
}

/** Search text stays local. Only a choice from this prompt's menu can become an answer. */
export function MorphologyCombobox({ id, step, choices, value, locked, describedBy, onSelect }: Props) {
  const [menu, setMenu] = useState<{ query?: string; highlight: number } | null>(null);
  const { query, highlight = 0 } = menu ?? {};
  const input = useRef<HTMLInputElement>(null);
  const open = menu !== null && !locked;
  const matches = query
    ? matchesFor(choices, step, query)
    : value
      ? [...choices, { value: '', label: 'Clear selection' }]
      : choices;
  const active = open ? matches[highlight] : undefined;
  const listId = id + '-options';
  const activeId = active ? listId + '-' + highlight : undefined;
  const Icon = locked ? Lock : ChevronDown;

  useEffect(() => {
    if (activeId) document.getElementById(activeId)?.scrollIntoView?.({ block: 'nearest' });
  }, [activeId]);

  // Keep the accepted text replaceable on a retry or after cancelling a search.
  useLayoutEffect(() => {
    if (!open && input.current === document.activeElement) input.current?.select();
  }, [open, value]);

  function browse() {
    input.current?.select();
    setMenu({
      highlight: Math.max(
        0,
        choices.findIndex(choice => choice.value === value)
      ),
    });
  }

  function pick(selection: string) {
    setMenu(null);
    onSelect(selection, 'pick');
  }

  function handleKey(event: KeyboardEvent<HTMLInputElement>) {
    if (event.nativeEvent.isComposing) return;
    if (event.key === 'Enter') {
      event.preventDefault();
      const selection = open ? active?.value : value;
      if (event.repeat || selection === undefined) return;
      if (!selection) {
        if (active) pick('');
        return;
      }
      setMenu(null);
      onSelect(selection, event.shiftKey ? 'add' : 'advance');
    } else if (event.key === 'Escape' && open) {
      event.preventDefault();
      event.stopPropagation();
      setMenu(null);
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (!open) browse();
      else if (matches.length) {
        const direction = event.key === 'ArrowDown' ? 1 : -1;
        const start = highlight < 0 && direction < 0 ? 0 : highlight;
        setMenu({ query, highlight: (start + direction + matches.length) % matches.length });
      }
    } else if ((event.key === 'Backspace' || event.key === 'Delete') && !query && value) {
      event.preventDefault();
      pick('');
    }
  }

  return (
    <Popover.Root
      open={open}
      onOpenChange={next => {
        if (!next) setMenu(null);
      }}>
      <Popover.Anchor asChild>
        <div className={cn(styles.cell, 'group relative min-w-0')}>
          <label
            htmlFor={id}
            className={cn(
              styles.label,
              'pointer-events-none absolute text-xs font-medium text-stone-500 group-focus-within:text-roman-red'
            )}>
            {formatLabel(step)}
          </label>
          <Input
            ref={input}
            id={id}
            role="combobox"
            aria-autocomplete="list"
            aria-expanded={open}
            aria-controls={open ? listId : undefined}
            aria-activedescendant={activeId}
            aria-describedby={describedBy}
            disabled={locked}
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            autoCorrect="off"
            enterKeyHint="next"
            placeholder="Type or choose…"
            value={query ?? (value ? optionLabel(value) : '')}
            onFocus={event => event.currentTarget.select()}
            onClick={() => {
              if (!open) browse();
            }}
            onBlur={() => setMenu(null)}
            onChange={event => setMenu({ query: event.target.value, highlight: event.target.value ? 0 : -1 })}
            onKeyDown={handleKey}
            className={cn(
              styles.input,
              'rounded-lg border-stone-300 bg-white font-medium text-slate-900 placeholder:font-normal placeholder:text-stone-400 hover:border-stone-400 focus:border-roman-red focus:outline-none focus:ring-2 focus:ring-roman-red/15 focus-visible:ring-roman-red/15 focus-visible:ring-offset-0',
              locked && 'border-dashed bg-slate-100 text-slate-500 shadow-none disabled:opacity-100'
            )}
          />
          <Icon
            className="pointer-events-none absolute right-2 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
            aria-hidden="true"
          />
        </div>
      </Popover.Anchor>
      <Popover.Portal>
        <Popover.Content
          role="listbox"
          id={listId}
          aria-label={step.replaceAll('_', ' ')}
          sideOffset={4}
          collisionPadding={8}
          onOpenAutoFocus={event => event.preventDefault()}
          onCloseAutoFocus={event => event.preventDefault()}
          onInteractOutside={event => {
            if (event.target === input.current) event.preventDefault();
          }}
          onMouseDown={event => event.preventDefault()}
          className="z-50 min-w-[min(13rem,90vw)] max-h-[min(16rem,var(--radix-popover-content-available-height))] w-[var(--radix-popover-trigger-width)] overflow-y-auto rounded-lg border border-slate-200 bg-white p-1 text-sm text-slate-900 shadow-lg">
          {matches.map((choice, index) => (
            <div
              key={choice.value}
              role="option"
              id={listId + '-' + index}
              aria-selected={active === choice}
              className={cn(
                'flex cursor-pointer items-center justify-between rounded-md px-2 py-2',
                active === choice && 'bg-rose-50 font-medium text-roman-red'
              )}
              onMouseMove={() => {
                if (index !== highlight) setMenu({ query, highlight: index });
              }}
              onClick={() => pick(choice.value)}>
              {choice.label}
              {value && value === choice.value && <Check aria-hidden="true" className="h-4 w-4 shrink-0" />}
            </div>
          ))}
          {!matches.length && (
            <div role="status" className="px-2 py-2 text-slate-500">
              No matches
            </div>
          )}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
