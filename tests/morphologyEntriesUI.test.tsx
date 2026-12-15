import { pickOption } from './helpers/morphologyControls';
import React, { useState } from 'react';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import Morphology from '@/src/components/ui/exercises/generated-form-identification-exercise';
import { MorphologyPreview } from '@/src/components/ui/admin/content-editor/MorphologyPreview';
import { SectionAnswerReview } from '@/src/components/ui/test/section-answer-review';
import { createGeneratedFormIdentificationItems } from '@/src/lib/morphology/items';
import type { GeneratedFormIdentificationExercise } from '@/src/types/exercises';
import type { ExerciseAnswer } from '@/src/types/runtime-mode';
import type { StudentTestDelivery } from '@/src/types/test';
import type { SingleFieldFormIdentificationItem } from '@/src/types/exercises/schemas/form-identification';
import type { FeedbackConfig } from '@/src/types/exercises/base';
import { VOCABULARY_WORDS_COLLECTION } from '@/shared/constants/firestore';

// The section review imports the lesson renderer, which loads Firebase; these prompts never use it.
jest.mock('@/src/components/ui/lesson/content-renderer', () => ({ __esModule: true, default: () => null }));

const continueFeedback: FeedbackConfig = {
  escalationLevels: [{ message: 'Try again later' }],
  progressionRules: { autoAdvanceOnCorrect: false, showProgress: true },
};

const exercise = (
  feedbackConfig: FeedbackConfig = continueFeedback,
  retryIncorrectAnswers = true
): GeneratedFormIdentificationExercise => ({
  id: 'morphology',
  type: 'generated-form-identification',
  title: 'Morphology',
  instructions: '',
  feedbackConfig,
  data: {
    mode: 'single-field',
    retryIncorrectAnswers,
    generatorConfig: { collection: VOCABULARY_WORDS_COLLECTION, wordSource: 'filters', count: 2 },
    paradigmConfigs: {},
  },
});

/** Marked as a newly resolved item; older frozen items have no entryPartOfSpeech. */
const nounItem = (id: string, overrides: Partial<SingleFieldFormIdentificationItem> = {}) =>
  ({
    id,
    wordId: `word-${id}`,
    word: 'rēs',
    root_word: 'rēs',
    dictionary_entry: 'rēs, reī',
    selected_form: 'rēs',
    hasSelectedForm: true,
    entryPartOfSpeech: 'noun',
    steps: ['case', 'number'],
    correctAnswerDisplay: 'nominative, plural; accusative, plural',
    primaryFormPaths: [
      { case: 'nominative', number: 'plural' },
      { case: 'accusative', number: 'plural' },
    ],
    optionalFormPaths: [],
    ...overrides,
  }) satisfies SingleFieldFormIdentificationItem;

const entry = (index: number) => within(screen.getByRole('group', { name: `Entry ${index}` }));
const choose = (index: number, field: string, value: string) => pickOption(entry(index).getByLabelText(field), value);
const check = () => fireEvent.click(screen.getByRole('button', { name: 'Check' }));
const addEntry = () => fireEvent.click(screen.getByRole('button', { name: 'Add entry' }));
const entryGroups = () => screen.queryAllByRole('group', { name: /^Entry \d+$/ });

afterEach(cleanup);

function typeAndEnter(input: HTMLElement, value: string, shiftKey = false) {
  fireEvent.change(input, { target: { value } });
  fireEvent.keyDown(input, { key: 'Enter', shiftKey });
}

describe('keyboard entry', () => {
  it('accepts Enter on the last field but waits for an explicit Check before advancing', () => {
    const onAnswer = jest.fn();
    render(
      <Morphology
        exercise={exercise()}
        runtimeMode="test"
        resolvedItems={[nounItem('a'), nounItem('b')]}
        onAnswer={onAnswer}
      />
    );
    const input = entry(1).getByLabelText('Case');
    fireEvent.change(input, { target: { value: 'a' } });
    expect(screen.getByRole('option', { selected: true })).toHaveTextContent('Accusative');
    fireEvent.keyDown(input, { key: 'ArrowDown' });
    const active = screen.getByRole('option', { selected: true });
    expect(active).toHaveTextContent('Ablative');
    expect(input).toHaveAttribute('aria-activedescendant', active.id);
    fireEvent.keyDown(input, { key: 'Enter' });
    const number = entry(1).getByLabelText('Number');
    expect(number).toHaveFocus();
    expect(onAnswer).not.toHaveBeenCalled();
    typeAndEnter(number, 'SG');
    fireEvent.keyDown(number, { key: 'Enter' });
    expect(number).toHaveValue('Singular');
    expect(number).toHaveFocus();
    expect(onAnswer).not.toHaveBeenCalled();
    check();
    expect(onAnswer).toHaveBeenCalledTimes(1);
    expect(onAnswer).toHaveBeenCalledWith({
      type: 'generated-form-identification',
      answers: { a: 'ablative, singular' },
    });
    expect(entry(1).getByLabelText('Case')).toHaveFocus();
    expect(entry(1).getByLabelText('Case')).toHaveValue('');
  });

  it('skips auto-filled fields and checks the latest canonical values', () => {
    const onAnswer = jest.fn();
    render(
      <Morphology
        exercise={exercise()}
        runtimeMode="test"
        resolvedItems={[nounItem('a', { steps: ['case', 'number', 'gender'] })]}
        onAnswer={onAnswer}
      />
    );
    typeAndEnter(entry(1).getByLabelText('Case'), 'ind');
    expect(entry(1).getByLabelText('Number')).toBeDisabled();
    expect(entry(1).getByLabelText('Gender')).toHaveFocus();
    typeAndEnter(entry(1).getByLabelText('Gender'), 'neut');
    expect(onAnswer).not.toHaveBeenCalled();
    check();
    expect(onAnswer).toHaveBeenCalledWith({
      type: 'generated-form-identification',
      answers: { a: 'indeclinable, indeclinable, neuter' },
    });
  });

  it('returns to an earlier blank, then adds a reading and respects the practice confirmation', () => {
    const onCompletionAccepted = jest.fn();
    render(
      <Morphology
        exercise={exercise()}
        resolvedItems={[nounItem('a'), nounItem('b')]}
        onCompletionAccepted={onCompletionAccepted}
      />
    );
    typeAndEnter(entry(1).getByLabelText('Number'), 'pl');
    expect(entry(1).getByLabelText('Case')).toHaveFocus();
    typeAndEnter(entry(1).getByLabelText('Case'), 'nom');
    fireEvent.keyDown(entry(1).getByLabelText('Number'), { key: 'Enter', shiftKey: true });
    expect(entry(2).getByLabelText('Case')).toHaveFocus();
    typeAndEnter(entry(2).getByLabelText('Case'), 'acc');
    typeAndEnter(entry(2).getByLabelText('Number'), 'pl');
    expect(screen.queryByRole('button', { name: 'Continue' })).not.toBeInTheDocument();
    check();
    expect(screen.getByRole('button', { name: 'Continue' })).toHaveFocus();
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    expect(entry(1).getByLabelText('Case')).toHaveFocus();
    expect(onCompletionAccepted).not.toHaveBeenCalled();
  });
});

describe('single-field dropdown entries', () => {
  it('keeps the original text input for older frozen items without a part of speech', () => {
    const { entryPartOfSpeech: _omitted, ...legacy } = nounItem('legacy');
    render(<Morphology exercise={exercise()} resolvedItems={[legacy]} />);

    expect(screen.getByRole('textbox')).toBeInTheDocument();
    expect(screen.queryByRole('combobox')).not.toBeInTheDocument();
    expect(screen.getByText(/^Separate fields with commas/)).toBeInTheDocument();
  });

  it('shows one labelled dropdown per configured step without giving away the number of readings', () => {
    render(<Morphology exercise={exercise()} resolvedItems={[nounItem('a')]} />);

    expect(entryGroups()).toHaveLength(1);
    const caseSelect = entry(1).getByLabelText('Case');
    expect(entry(1).getByLabelText('Number')).toBeInTheDocument();
    fireEvent.click(caseSelect);
    const options = screen.getAllByRole('option').map(option => option.textContent);
    expect(options).toEqual(expect.arrayContaining(['Nominative', 'Accusative', 'Indeclinable']));
    expect(screen.getByRole('group', { name: 'Identify Case, Number' })).toHaveAccessibleDescription(
      'Add an entry for each answer.'
    );
    expect(screen.queryByText(/semicolons/)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Remove entry/ })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Check' })).toBeDisabled();
  });

  it('renders identical controls, hints and Check state for different answer counts', () => {
    const item = nounItem('a', {
      primaryFormPaths: [{ case: 'genitive', number: 'singular' }],
      correctAnswerDisplay: 'genitive, singular',
    });
    const renderSequence = (prompt: SingleFieldFormIdentificationItem) => {
      const { container, unmount } = render(<Morphology exercise={exercise()} resolvedItems={[prompt]} />);
      const states = [container.textContent];
      for (const value of ['genitive', 'nominative', 'dative']) {
        if (states.length > 1) addEntry();
        choose(states.length, 'Case', value);
        choose(states.length, 'Number', 'singular');
        expect(screen.getByRole('button', { name: 'Check' })).toBeEnabled();
        states.push(container.textContent);
      }
      unmount();
      return states;
    };
    expect(renderSequence(item)).toEqual(renderSequence(nounItem('a')));
  });

  it('keeps the text input for an unrecognised part of speech or step', () => {
    const unknownPos = {
      ...nounItem('a'),
      entryPartOfSpeech: 'participle',
    } as unknown as SingleFieldFormIdentificationItem;
    const { unmount } = render(<Morphology exercise={exercise()} resolvedItems={[unknownPos]} />);
    expect(screen.getByRole('textbox')).toBeInTheDocument();
    unmount();

    const unknownStep = { ...nounItem('a'), steps: ['case', 'aspect'] } as unknown as SingleFieldFormIdentificationItem;
    render(<Morphology exercise={exercise()} resolvedItems={[unknownStep]} />);
    expect(screen.getByRole('textbox')).toBeInTheDocument();
    expect(screen.queryByRole('combobox')).not.toBeInTheDocument();
  });

  it('opens saved text the dropdowns cannot show as text, unchanged, without switching while typing', () => {
    const onAnswer = jest.fn();
    render(
      <Morphology
        exercise={exercise()}
        runtimeMode="test"
        resolvedItems={[nounItem('a'), nounItem('b')]}
        initialAnswer={{ type: 'generated-form-identification', answers: { b: 'nom, pl, extra' } }}
        onAnswer={onAnswer}
      />
    );
    // The resumed blank question uses dropdowns.
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
    choose(1, 'Case', 'genitive');
    check();

    // The next question opens with its saved mixed-version text, kept exactly in the text input.
    const input = screen.getByRole('textbox');
    expect(input).toHaveValue('nom, pl, extra');
    // Text the dropdowns could show keeps the text input while typing.
    fireEvent.change(input, { target: { value: 'nominative, plural' } });
    expect(screen.getByRole('textbox')).toHaveValue('nominative, plural');
    expect(screen.queryByRole('combobox')).not.toBeInTheDocument();
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onAnswer).toHaveBeenCalledTimes(1);
    check();

    expect(onAnswer).toHaveBeenLastCalledWith({
      type: 'generated-form-identification',
      answers: { a: 'genitive, ', b: 'nominative, plural' },
    });
  });

  it('duplicates a complete reading and lets the student change only the differing fields before Check', () => {
    const onAnswer = jest.fn();
    const item = nounItem('audiam', {
      entryPartOfSpeech: 'verb',
      steps: ['mood', 'tense', 'voice', 'person', 'number', 'verb_form', 'conjugation'],
    });
    render(<Morphology exercise={exercise()} runtimeMode="test" resolvedItems={[item]} onAnswer={onAnswer} />);
    const duplicate = screen.getByRole('button', { name: 'Duplicate entry 1' });
    expect(duplicate).toBeDisabled();
    const values = ['indicative', 'future', 'active', 'first', 'singular', 'finite', '4'];
    entry(1)
      .getAllByRole('combobox')
      .forEach((input, i) => typeAndEnter(input, values[i]));
    fireEvent.click(duplicate);
    expect(entry(2).getByLabelText('Mood')).toHaveFocus();
    expect(screen.getByText('Duplicate entries count once.')).toBeVisible();
    typeAndEnter(entry(2).getByLabelText('Mood'), 'subj');
    typeAndEnter(entry(2).getByLabelText('Tense'), 'pres');
    expect(entry(1).getByLabelText('Mood')).toHaveValue('Indicative');
    expect(screen.queryByText('Duplicate entries count once.')).not.toBeInTheDocument();
    expect(onAnswer).not.toHaveBeenCalled();
    check();
    expect(onAnswer).toHaveBeenCalledWith({
      type: 'generated-form-identification',
      answers: {
        audiam:
          'indicative, future, active, first, singular, finite, 4; subjunctive, present, active, first, singular, finite, 4',
      },
    });
  });

  it('keeps indeclinable locks independent and focuses the first editable field in a copy', () => {
    render(
      <Morphology
        exercise={exercise()}
        resolvedItems={[nounItem('fas', { steps: ['case', 'number', 'declension', 'gender'] })]}
      />
    );
    choose(1, 'Number', 'indeclinable');
    choose(1, 'Gender', 'neuter');
    fireEvent.click(screen.getByRole('button', { name: 'Duplicate entry 1' }));
    expect(entry(2).getByLabelText('Case')).toBeDisabled();
    expect(entry(2).getByLabelText('Number')).toHaveFocus();
    choose(2, 'Number', 'plural');
    expect(entry(2).getByLabelText('Case')).toBeEnabled();
    expect(entry(1).getByLabelText('Case')).toBeDisabled();
  });

  it('adds and removes entries independently of the answer key and keeps blank rows across rerenders', () => {
    const { rerender } = render(<Morphology exercise={exercise()} resolvedItems={[nounItem('a')]} />);
    addEntry();
    addEntry();
    addEntry();
    expect(entryGroups()).toHaveLength(4);
    expect(entry(4).getByLabelText('Case')).toHaveFocus();

    rerender(<Morphology exercise={exercise()} resolvedItems={[nounItem('a')]} />);
    expect(entryGroups()).toHaveLength(4);
    expect(screen.getByRole('button', { name: 'Check' })).toBeDisabled();

    choose(3, 'Case', 'genitive');
    const remove = screen.getByRole('button', { name: 'Remove entry 2' });
    expect(remove).toHaveTextContent(/^$/);
    fireEvent.click(remove);
    expect(entryGroups()).toHaveLength(3);
    expect(entry(2).getByLabelText('Case')).toHaveValue('Genitive');
    expect(screen.getByRole('button', { name: 'Add entry' })).toHaveFocus();
  });

  it('grades the serialized entries with Check and completes the exercise', () => {
    const onComplete = jest.fn();
    const onCompletionAccepted = jest.fn();
    render(
      <Morphology
        exercise={exercise()}
        resolvedItems={[nounItem('a')]}
        onComplete={onComplete}
        onCompletionAccepted={onCompletionAccepted}
      />
    );
    choose(1, 'Case', 'accusative');
    choose(1, 'Number', 'plural');
    addEntry();
    choose(2, 'Case', 'nominative');
    choose(2, 'Number', 'plural');
    check();

    expect(screen.getByText(/^correct/i)).toBeInTheDocument();
    expect(onCompletionAccepted).toHaveBeenCalledWith(100);
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    expect(onComplete).toHaveBeenCalledWith(100);
  });

  it('blocks unfinished fields but lets the student decide how many readings to check', () => {
    render(<Morphology exercise={exercise()} resolvedItems={[nounItem('a')]} />);
    const submit = screen.getByRole('button', { name: 'Check' });
    choose(1, 'Case', 'nominative');
    expect(submit).toBeDisabled();
    expect(screen.getByText(/Complete all fields/)).toBeVisible();
    choose(1, 'Number', 'plural');
    expect(submit).toBeEnabled();
    expect(screen.queryByText(/different entries filled|readings? required/i)).not.toBeInTheDocument();
    addEntry();
    choose(2, 'Case', 'nominative');
    choose(2, 'Number', 'plural');
    expect(screen.getByText(/Duplicate entries count once/)).toBeVisible();
    expect(submit).toBeEnabled();
    addEntry(); // Blank extra rows do not prevent checking.
    expect(submit).toBeEnabled();
    expect(screen.queryByText('Try again later')).not.toBeInTheDocument();
    check();
    expect(screen.getByText('Try again later')).toBeVisible();
  });

  it('distinguishes a valid unselected reading from the missing required reading on reveal', () => {
    const feedback = { ...continueFeedback, escalationLevels: [{ message: 'Try again', showAnswer: true }] };
    const rosae = nounItem('rosae', {
      primaryFormPaths: [
        { case: 'genitive', number: 'singular' },
        { case: 'nominative', number: 'plural' },
      ],
      optionalFormPaths: [{ case: 'dative', number: 'singular' }],
    });
    render(<Morphology exercise={exercise(feedback)} resolvedItems={[rosae]} />);
    choose(1, 'Case', 'dative');
    choose(1, 'Number', 'singular');
    addEntry();
    choose(2, 'Case', 'genitive');
    choose(2, 'Number', 'singular');
    expect(screen.queryByText('Missing:')).not.toBeInTheDocument();
    check();
    expect(screen.getByText('Matched:').parentElement).toHaveTextContent('Genitive, Singular');
    expect(screen.getByText('Missing:').parentElement).toHaveTextContent('Nominative, Plural');
    expect(screen.getByText('Also valid (not required):').parentElement).toHaveTextContent('Dative, Singular');
  });

  it('recognizes an exact reading even when two partial matches earn the same mark, then clears stale feedback', () => {
    const feedback = { ...continueFeedback, escalationLevels: [{ message: 'Try again', showAnswer: true }] };
    render(<Morphology exercise={exercise(feedback, false)} resolvedItems={[nounItem('a')]} />);
    choose(1, 'Case', 'nominative');
    choose(1, 'Number', 'singular');
    addEntry();
    choose(2, 'Case', 'nominative');
    choose(2, 'Number', 'plural');
    check();
    expect(screen.getByText('Matched:').parentElement).toHaveTextContent('Nominative, Plural');
    expect(screen.getByText('Missing:').parentElement).toHaveTextContent('Accusative, Plural');

    choose(1, 'Case', 'accusative');
    expect(screen.queryByText('Missing:')).not.toBeInTheDocument();
    choose(1, 'Number', 'plural');
    addEntry();
    choose(3, 'Case', 'genitive');
    choose(3, 'Number', 'singular');
    check();
    expect(screen.getAllByText('Matched:')).toHaveLength(2);
    expect(screen.getByText(/Remove extra incorrect entries/i)).toBeVisible();
  });

  it('submits a meaningful incomplete answer in a test and persists only the committed string', () => {
    const onAnswer = jest.fn();
    render(
      <Morphology
        exercise={exercise()}
        runtimeMode="test"
        resolvedItems={[nounItem('a'), nounItem('b')]}
        onAnswer={onAnswer}
      />
    );
    addEntry();
    choose(1, 'Case', 'nominative');
    expect(screen.getByRole('button', { name: 'Check' })).toBeEnabled();
    expect(onAnswer).not.toHaveBeenCalled();
    check();

    expect(onAnswer).toHaveBeenCalledTimes(1);
    expect(onAnswer).toHaveBeenCalledWith({
      type: 'generated-form-identification',
      answers: { a: 'nominative, ' },
    });
    // The next question starts with one blank entry.
    expect(entryGroups()).toHaveLength(1);
    expect(entry(1).getByLabelText('Case')).toHaveValue('');
  });

  it('works with a sanitized test prompt and restores saved entries on resume', () => {
    const { primaryFormPaths: _p, optionalFormPaths: _o, correctAnswerDisplay: _c, ...prompt } = nounItem('a');
    const sanitized = prompt as unknown as SingleFieldFormIdentificationItem;
    render(
      <Morphology
        exercise={exercise()}
        runtimeMode="test"
        resolvedItems={[sanitized]}
        initialAnswer={{
          type: 'generated-form-identification',
          answers: { a: 'nominative, plural; accusative, plural' },
        }}
      />
    );

    expect(entryGroups()).toHaveLength(2);
    expect(entry(1).getByLabelText('Case')).toHaveValue('Nominative');
    expect(entry(2).getByLabelText('Case')).toHaveValue('Accusative');
    expect(entry(2).getByLabelText('Number')).toHaveValue('Plural');
  });

  it('marks fields auto-filled by an indeclinable choice and lets the student reverse it', () => {
    render(
      <Morphology exercise={exercise()} resolvedItems={[nounItem('a', { steps: ['declension', 'case', 'number'] })]} />
    );
    choose(1, 'Case', 'indeclinable');

    const declension = entry(1).getByLabelText('Declension');
    const number = entry(1).getByLabelText('Number');
    expect(declension).toBeDisabled();
    expect(number).toBeDisabled();
    expect(number).toHaveValue('Indeclinable');
    expect(number).toHaveAccessibleDescription(
      'Filled in because Case is Indeclinable. Change Case to edit Declension and Number.'
    );
    expect(declension).toHaveAccessibleDescription(/Declension and Number/);
    expect(entry(1).getByLabelText('Case')).toBeEnabled();

    choose(1, 'Case', 'nominative');
    expect(number).toBeEnabled();
    expect(number).toHaveValue('');
    expect(declension).toBeEnabled();
  });

  it('starts a requeued word with one blank entry, even when it is the only word', () => {
    render(<Morphology exercise={exercise()} resolvedItems={[nounItem('a')]} />);
    addEntry();
    choose(1, 'Case', 'genitive');
    choose(1, 'Number', 'singular');
    choose(2, 'Case', 'nominative');
    choose(2, 'Number', 'plural');
    check();
    expect(screen.getByText('Try again later')).toBeInTheDocument();
    expect(screen.queryByText('Missing:')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));

    expect(entryGroups()).toHaveLength(1);
    expect(entry(1).getByLabelText('Case')).toHaveValue('');
    expect(screen.getByRole('button', { name: 'Check' })).toBeDisabled();
  });

  it('resets entries for the next word and on Start over', () => {
    const resetFeedback: FeedbackConfig = { ...continueFeedback, maxLevelFailures: 1 };
    render(<Morphology exercise={exercise(resetFeedback, false)} resolvedItems={[nounItem('a'), nounItem('b')]} />);

    choose(1, 'Case', 'nominative');
    choose(1, 'Number', 'plural');
    addEntry();
    choose(2, 'Case', 'accusative');
    choose(2, 'Number', 'plural');
    check();
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    expect(entryGroups()).toHaveLength(1);
    expect(entry(1).getByLabelText('Case')).toHaveValue('');

    addEntry();
    choose(1, 'Case', 'genitive');
    choose(1, 'Number', 'singular');
    choose(2, 'Case', 'nominative');
    choose(2, 'Number', 'plural');
    check();
    fireEvent.click(screen.getByRole('button', { name: 'Start over' }));
    expect(entryGroups()).toHaveLength(1);
    expect(entry(1).getByLabelText('Case')).toHaveValue('');
  });
});

describe('step-by-step dropdowns', () => {
  function steps(requireAllPrimaryAnswers: boolean, firstNumber = 'plural') {
    const config = exercise(continueFeedback, false);
    config.data.mode = 'step-by-step';
    config.data.requireAllPrimaryAnswers = requireAllPrimaryAnswers;
    config.data.paradigmConfigs = {
      'noun-declension': { enabled: true, steps: ['case', 'number'], filters: {} },
    };
    const items = createGeneratedFormIdentificationItems(config, [
      {
        id: 'res',
        root_word: 'rēs',
        dictionary_entry: null,
        selected_form: 'rēs',
        part_of_speech: 'noun',
        form_path: null,
        primary_form_paths: [
          { case: 'nominative', number: firstNumber },
          { case: 'accusative', number: 'plural' },
        ],
      },
    ]);
    return { exercise: config, resolvedItems: items };
  }

  it('offers just the current field in ordinary mode, with no row controls or hints about alternatives', () => {
    const onCompletionAccepted = jest.fn();
    render(<Morphology {...steps(false)} onCompletionAccepted={onCompletionAccepted} />);
    expect(screen.queryByRole('button', { name: 'Add entry' })).not.toBeInTheDocument();
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
    pickOption(screen.getByRole('combobox', { name: 'Case' }), 'accusative');
    check();
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    expect(screen.getByText('Case: Accusative')).toBeVisible();
    pickOption(screen.getByRole('combobox', { name: 'Number' }), 'plural');
    check();
    expect(onCompletionAccepted).toHaveBeenCalledWith(100);
  });

  it('accepts repeated values for distinct readings, not a single answer reused for both', () => {
    const onCompletionAccepted = jest.fn();
    render(<Morphology {...steps(true)} onCompletionAccepted={onCompletionAccepted} />);
    expect(entryGroups()).toHaveLength(1);
    choose(1, 'Case', 'accusative');
    check();
    expect(screen.getByText('Try again later')).toBeVisible();
    addEntry();
    choose(2, 'Case', 'nominative');
    check();
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    expect(entry(1).getByText('Case: Accusative')).toBeVisible();
    expect(entry(2).getByText('Case: Nominative')).toBeVisible();
    choose(1, 'Number', 'plural');
    choose(2, 'Number', 'plural');
    expect(screen.queryByText(/Duplicate entries/)).not.toBeInTheDocument();
    check();
    expect(onCompletionAccepted).toHaveBeenCalledWith(100);
  });

  it('reveals a correction in the student’s chosen order, not the order of the key', () => {
    const props = steps(true, 'singular');
    props.exercise.feedbackConfig = { ...continueFeedback, escalationLevels: [{ showAnswer: true }] };
    render(<Morphology {...props} />);
    choose(1, 'Case', 'accusative');
    addEntry();
    choose(2, 'Case', 'nominative');
    check();
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    choose(1, 'Number', 'singular');
    choose(2, 'Number', 'plural');
    check();
    expect(screen.getByText('Plural; Singular')).toBeVisible();
  });

  it.each(['nominative', 'nominative; accusative; vocative'])(
    'restores only the student’s own positions after an incorrect first step: %s',
    saved => {
      render(
        <Morphology
          {...steps(true)}
          runtimeMode="test"
          initialAnswer={{ type: 'generated-form-identification', answers: { 'res-case': saved } }}
        />
      );
      expect(entryGroups()).toHaveLength(saved.split(';').length);
      expect(screen.queryByText(/readings? required|answers? required/)).not.toBeInTheDocument();
    }
  );

  it('focuses the next dropdown, clears a linked number in place and preserves its partner on submit', () => {
    const onAnswer = jest.fn();
    render(<Morphology {...steps(true, 'singular')} runtimeMode="test" onAnswer={onAnswer} />);
    choose(1, 'Case', 'nominative');
    addEntry();
    choose(2, 'Case', 'accusative');
    screen.getByRole('button', { name: 'Check' }).focus();
    check();
    expect(entry(1).getByLabelText('Number')).toHaveFocus();
    choose(1, 'Number', 'singular');
    choose(2, 'Number', 'plural');
    fireEvent.click(screen.getByRole('button', { name: 'Clear entry 1' }));
    expect(entry(1).getByLabelText('Number')).toHaveFocus();
    expect(entry(1).getByLabelText('Number')).toHaveValue('');
    expect(entry(2).getByText('Case: Accusative')).toBeVisible();
    expect(entry(2).getByLabelText('Number')).toHaveValue('Plural');
    addEntry();
    fireEvent.click(screen.getByRole('button', { name: 'Remove entry 3' }));
    check();
    expect(onAnswer).toHaveBeenLastCalledWith({
      type: 'generated-form-identification',
      answers: { 'res-case': 'nominative; accusative', 'res-number': '; plural' },
    });
  });

  it('restores a trailing blank from the earlier answers and keeps the middle gap stable', () => {
    const onAnswer = jest.fn();
    render(
      <Morphology
        {...steps(true)}
        runtimeMode="test"
        initialAnswer={{
          type: 'generated-form-identification',
          answers: { 'res-case': 'accusative; nominative; vocative', 'res-number': 'plural; singular' },
        }}
        onAnswer={onAnswer}
      />
    );
    expect(entry(3).getByLabelText('Number')).toHaveValue('');
    choose(3, 'Number', 'plural');
    fireEvent.click(screen.getByRole('button', { name: 'Clear entry 2' }));
    expect(entry(3).getByText('Case: Vocative')).toBeVisible();
    check();
    expect(onAnswer).toHaveBeenLastCalledWith({
      type: 'generated-form-identification',
      answers: { 'res-case': 'accusative; nominative; vocative', 'res-number': 'plural; ; plural' },
    });
  });

  it('restores a gap without shifting a later selection to another reading', () => {
    const onAnswer = jest.fn();
    render(
      <Morphology
        {...steps(true)}
        runtimeMode="test"
        initialAnswer={{
          type: 'generated-form-identification',
          answers: {
            'res-case': 'accusative; nominative',
            'res-number': '; plural',
          },
        }}
        onAnswer={onAnswer}
      />
    );
    expect(entry(1).getByLabelText('Number')).toHaveValue('');
    expect(entry(2).getByLabelText('Number')).toHaveValue('Plural');
    choose(1, 'Number', 'singular');
    choose(1, 'Number', '');
    check();
    expect(onAnswer).toHaveBeenCalledWith({
      type: 'generated-form-identification',
      answers: { 'res-case': 'accusative; nominative', 'res-number': '; plural' },
    });
  });

  it('preserves a non-dropdown Require All answer without disclosing the key length', () => {
    render(
      <Morphology
        {...steps(true)}
        runtimeMode="test"
        initialAnswer={{
          type: 'generated-form-identification',
          answers: {
            'res-case': 'acc;nom',
            'res-number': 'pl;pl',
          },
        }}
      />
    );
    expect(screen.getByRole('textbox')).toHaveValue('pl;pl');
    expect(screen.getByText(/Separate answers with semicolons/)).toBeVisible();
    expect(screen.queryByText(/Enter \d+ answers/)).not.toBeInTheDocument();
  });
});

describe('teacher preview', () => {
  it('marks only fallback text items without repeating mode instructions on dropdown cards', () => {
    const { entryPartOfSpeech: _omitted, ...legacy } = nounItem('legacy', { wordId: 'legacy' });
    render(<>{MorphologyPreview({ items: [nounItem('a'), legacy] })}</>);

    expect(screen.getAllByText('Text input')).toHaveLength(1);
    expect(screen.queryByText(/not told/)).not.toBeInTheDocument();
  });
});

const reviewDelivery = (prompts: object[], requireAll: boolean): StudentTestDelivery =>
  ({
    versionId: 'v1',
    pages: [
      {
        id: 'page-1',
        title: 'Section',
        items: [
          {
            id: 'exercise',
            type: 'generated-form-identification',
            title: 'Identify forms',
            instructions: '',
            maxPoints: 10,
            feedbackConfig: { escalationLevels: [] },
            data: requireAll ? { mode: 'step-by-step', requireAllPrimaryAnswers: true } : { mode: 'single-field' },
          },
        ],
      },
    ],
    resolvedExercises: { exercise: { items: prompts } },
  }) as unknown as StudentTestDelivery;

/** As the test player sanitizes a new single-field item. */
const reviewPrompt = (id: string, overrides: object = {}) => ({
  id,
  wordId: `word-${id}`,
  word: 'rēs',
  root_word: 'rēs',
  dictionary_entry: 'rēs, reī',
  selected_form: `form-${id}`,
  hasSelectedForm: true,
  entryPartOfSpeech: 'noun',
  steps: ['case', 'number'],
  expectedAnswerCount: 2,
  ...overrides,
});

function Review({
  prompts,
  requireAll = false,
  initial = {},
  changed = jest.fn(),
}: {
  prompts: object[];
  requireAll?: boolean;
  initial?: Record<string, string>;
  changed?: jest.Mock;
}) {
  const [answers, setAnswers] = useState<Record<string, ExerciseAnswer>>({
    exercise: { type: 'generated-form-identification', answers: initial },
  });
  return (
    <SectionAnswerReview
      delivery={reviewDelivery(prompts, requireAll)}
      answers={answers}
      onAnswer={event => {
        changed(event);
        setAnswers(current => ({ ...current, [event.exerciseId]: event.answer }));
      }}
    />
  );
}

const reviewField = (label: string) => within(screen.getByRole('group', { name: label }));

describe('section review dropdown entries', () => {
  it('keeps searches local until confirmed and never saves an unmatched edit or IME composition', () => {
    const changed = jest.fn();
    render(<Review prompts={[reviewPrompt('a')]} initial={{ a: 'genitive, singular' }} changed={changed} />);
    const input = entry(1).getByLabelText('Case');
    typeAndEnter(input, 'xyz');
    expect(screen.getByText('No matches')).toBeVisible();
    fireEvent.keyDown(input, { key: 'Escape' });
    expect(input).toHaveValue('Genitive');
    fireEvent.change(input, { target: { value: 'nom' } });
    fireEvent.keyDown(input, { key: 'Enter', isComposing: true });
    fireEvent.blur(input);
    expect(input).toHaveValue('Genitive');
    expect(changed).not.toHaveBeenCalled();
    typeAndEnter(input, 'nom');
    expect(changed).toHaveBeenCalledWith({
      exerciseId: 'exercise',
      answer: { type: 'generated-form-identification', answers: { a: 'nominative, singular' } },
    });
    fireEvent.keyDown(input, { key: 'Backspace' });
    expect(changed).toHaveBeenLastCalledWith({
      exerciseId: 'exercise',
      answer: { type: 'generated-form-identification', answers: { a: ', singular' } },
    });
  });

  it('protects linked positions in both directions as the student edits earlier steps', () => {
    const changed = jest.fn();
    const prompts = ['case', 'number'].map(step => reviewPrompt(step, { wordId: 'rosae', step }));
    render(
      <Review
        requireAll
        prompts={prompts}
        initial={{ case: 'genitive; nominative', number: 'singular; plural' }}
        changed={changed}
      />
    );
    const cases = reviewField('Identify Case');
    const numbers = reviewField('Identify Number');
    fireEvent.click(cases.getByRole('button', { name: 'Clear entry 1' }));
    expect(changed).toHaveBeenLastCalledWith({
      exerciseId: 'exercise',
      answer: { type: 'generated-form-identification', answers: { case: '; nominative', number: 'singular; plural' } },
    });
    expect(numbers.getByText('Case: Nominative').closest('fieldset')).toHaveTextContent('Entry 2');
    pickOption(cases.getAllByLabelText('Case')[0], 'genitive');
    fireEvent.click(screen.getAllByRole('button', { name: 'Add entry' })[0]);
    pickOption(cases.getAllByLabelText('Case')[2], 'dative');
    expect(numbers.getAllByLabelText('Number')[2]).toHaveValue('');
    pickOption(numbers.getAllByLabelText('Number')[2], 'singular');
    fireEvent.click(numbers.getByRole('button', { name: 'Clear entry 2' }));
    expect(changed).toHaveBeenLastCalledWith({
      exerciseId: 'exercise',
      answer: {
        type: 'generated-form-identification',
        answers: { case: 'genitive; nominative; dative', number: 'singular; ; singular' },
      },
    });
  });

  it('saves each selection without Check and ignores the count on old prompts', () => {
    const changed = jest.fn();
    render(<Review prompts={[reviewPrompt('a')]} changed={changed} />);
    const field = reviewField('Identify Case, Number');

    expect(screen.queryByRole('button', { name: 'Check' })).not.toBeInTheDocument();
    expect(screen.getByRole('group', { name: 'Identify Case, Number' })).toHaveAccessibleDescription(
      'Add an entry for each answer.'
    );
    expect(screen.queryByText(/readings? required/)).not.toBeInTheDocument();
    expect(field.getByText('Entry 1')).toBeInTheDocument();
    expect(screen.getByText('Unanswered')).toBeInTheDocument();

    pickOption(field.getByLabelText('Case'), 'nominative');
    expect(changed).toHaveBeenLastCalledWith({
      exerciseId: 'exercise',
      answer: { type: 'generated-form-identification', answers: { a: 'nominative, ' } },
    });
    expect(screen.queryByText('Unanswered')).not.toBeInTheDocument();
  });

  it('keeps blank rows across rerenders without saving them, and edits one prompt without clearing another', () => {
    const changed = jest.fn();
    render(
      <Review
        prompts={[reviewPrompt('a'), reviewPrompt('b', { expectedAnswerCount: 1 })]}
        initial={{ a: 'nominative, plural', b: 'genitive, singular' }}
        changed={changed}
      />
    );
    const groups = () => screen.getAllByRole('group', { name: 'Identify Case, Number' });
    expect(groups()).toHaveLength(2);

    fireEvent.click(screen.getAllByRole('button', { name: 'Add entry' })[0]);
    expect(changed).not.toHaveBeenCalled();
    expect(within(groups()[0]).getAllByRole('group', { name: /^Entry \d$/ })).toHaveLength(2);

    // Editing the second prompt rerenders the first; its blank row survives.
    pickOption(within(groups()[1]).getByLabelText('Number'), 'plural');
    expect(changed).toHaveBeenLastCalledWith({
      exerciseId: 'exercise',
      answer: {
        type: 'generated-form-identification',
        answers: { a: 'nominative, plural', b: 'genitive, plural' },
      },
    });
    expect(within(groups()[0]).getAllByRole('group', { name: /^Entry \d$/ })).toHaveLength(2);

    const second = within(within(groups()[0]).getByRole('group', { name: 'Entry 2' }));
    pickOption(second.getByLabelText('Case'), 'accusative');
    pickOption(second.getByLabelText('Number'), 'plural');
    expect(changed).toHaveBeenLastCalledWith({
      exerciseId: 'exercise',
      answer: {
        type: 'generated-form-identification',
        answers: { a: 'nominative, plural; accusative, plural', b: 'genitive, plural' },
      },
    });
  });

  it('keeps unrecognised saved text in a text field with the original guidance', () => {
    const changed = jest.fn();
    render(<Review prompts={[reviewPrompt('a')]} initial={{ a: 'nom, pl, extra' }} changed={changed} />);
    const input = screen.getByLabelText('Identify Case, Number');

    expect(input).toHaveValue('nom, pl, extra');
    expect(screen.getByText(/^Separate fields with commas/)).toBeInTheDocument();
    fireEvent.change(input, { target: { value: 'nominative, plural' } });
    expect(screen.getByLabelText('Identify Case, Number')).toHaveValue('nominative, plural');
    expect(screen.queryByRole('combobox')).not.toBeInTheDocument();
    expect(changed).toHaveBeenLastCalledWith({
      exerciseId: 'exercise',
      answer: { type: 'generated-form-identification', answers: { a: 'nominative, plural' } },
    });
  });

  it('resumes a mixed indeclinable reading of fās exactly as saved in the text field', () => {
    const prompt = reviewPrompt('fas', {
      word: 'fās',
      root_word: 'fās',
      dictionary_entry: 'fās (indecl., n.)',
      selected_form: 'fās',
      steps: ['case', 'number', 'gender'],
      expectedAnswerCount: 1,
    });
    const saved = 'indeclinable, plural, feminine';
    render(<Review prompts={[prompt]} initial={{ fas: saved }} />);

    expect(screen.getByRole('textbox', { name: 'Identify Case, Number, Gender' })).toHaveValue(saved);
  });

  it('keeps the text field for prompts without a valid part of speech', () => {
    const { entryPartOfSpeech: _omitted, ...legacy } = reviewPrompt('a');
    render(<Review prompts={[legacy, reviewPrompt('b', { entryPartOfSpeech: 'participle' })]} />);

    expect(screen.getAllByRole('textbox')).toHaveLength(2);
    expect(screen.queryByRole('combobox')).not.toBeInTheDocument();
  });
});
