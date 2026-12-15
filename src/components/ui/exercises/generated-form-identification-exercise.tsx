'use client';

import { morphologyResponseFormat, typedAnswerHint } from '@/src/lib/morphology/response-format';
import React, { useState } from 'react';
import { GeneratedFormIdentificationExercise } from '@/src/types/exercises/generated-form-identification';
import { useExerciseFeedback } from '@/src/hooks/useExerciseFeedback';
import { useGeneratedExerciseQueue } from '@/src/hooks/useGeneratedExerciseQueue';
import { useExerciseProgression } from '@/src/hooks/useExerciseProgression';
import { ExerciseInput, FeedbackDisplay } from '../feedback';
import { ExerciseProgress } from './exercise-progress';
import { ExerciseIntro } from './exercise-intro';
import { SimpleRichDisplay } from '../core/simple-rich-display';
import { type GeneratedExerciseQuerySource } from '@/src/store/api/generatedExerciseApi';
import { Card, CardContent } from '../card';
import { ExerciseMessageCard } from './exercise-status-card';
import { GeneratedExerciseItems } from './generated-exercise-items';
import {
  validateGeneratedFormIdentificationExercise,
  validateSingleFieldFormIdentificationExercise,
  validateMultiAnswerStep,
} from '@/src/lib/morphology/scoring';
import { stepCorrection } from '@/src/lib/morphology/review-display';
import { formatLabel } from '@/src/utils/label-formatter';
import type {
  ExerciseAnswer,
  ExerciseAnswerHandler,
  ExerciseCompletionHandler,
  RuntimeMode,
} from '@/src/types/runtime-mode';
import { getContentTypeLabel } from '@/src/lib/content/registry';
import { narrowFormIdentificationItem, type ResolvedFormIdentificationItem } from '@/src/lib/tests/generated-exercises';
import { gradeExercisePercentage } from '@/src/lib/tests/grading';
import { MISSED_ANSWER_PROGRESSION_DELAY } from '@/src/utils/feedbackDefaults';
import { revealsHintOrAnswer } from '@/src/utils/feedbackVisibility';
import { openMorphologyAnswer, stepContext, type MorphologyDraft } from '@/src/lib/morphology/entries';
import { MorphologyEntryField } from './morphology-entry-field';
import { MorphologyReadings } from './morphology-readings';

interface Props {
  exercise: GeneratedFormIdentificationExercise;
  onComplete?: (score: number) => void;
  onCompletionAccepted?: ExerciseCompletionHandler;
  runtimeMode?: RuntimeMode;
  onAnswer?: ExerciseAnswerHandler;
  initialAnswer?: ExerciseAnswer;
  resolvedItems?: ResolvedFormIdentificationItem[];
  generatedExerciseSource?: GeneratedExerciseQuerySource;
}

const GeneratedFormIdentificationExerciseComponent: React.FC<Props> = props => (
  <GeneratedExerciseItems
    exercise={props.exercise}
    runtimeMode={props.runtimeMode}
    resolvedItems={props.resolvedItems}
    source={props.generatedExerciseSource}>
    {items => <GeneratedExerciseSession {...props} items={items} />}
  </GeneratedExerciseItems>
);

const GeneratedExerciseSession: React.FC<Props & { items: ResolvedFormIdentificationItem[] }> = ({
  exercise,
  onComplete,
  onCompletionAccepted,
  runtimeMode,
  onAnswer,
  initialAnswer,
  items,
}) => {
  const mode = runtimeMode ?? 'practice';
  const queueEnabled = mode === 'practice' && (exercise.data.retryIncorrectAnswers ?? true);
  const testAnswerMode = mode === 'test';
  const format = morphologyResponseFormat(exercise.data);
  const restoredAnswers =
    !queueEnabled && initialAnswer?.type === 'generated-form-identification' ? initialAnswer.answers : {};
  const firstUnansweredIndex = items.findIndex(item => !restoredAnswers[item.id]?.trim());
  const restoredIndex = firstUnansweredIndex >= 0 ? firstUnansweredIndex : Math.max(items.length - 1, 0);
  const [draft, setDraft] = useState<MorphologyDraft | null>(null);
  const [isProcessing, setIsProcessing] = useState(false);
  const [submittedAnswers, setSubmittedAnswers] = useState<Record<string, string>>(restoredAnswers);

  const { order, requeueWord } = useGeneratedExerciseQueue(items.map(item => item.wordId));
  const [failures, setFailures] = useState<Record<number, number>>({});
  const {
    currentIndex,
    isLastItem,
    isAwaitingConfirmation,
    autoAdvanceIfEnabled,
    awaitConfirmation,
    confirmAdvance,
    resetIndex,
    goToItem,
    nextItem,
    cancelPendingAdvance,
  } = useExerciseProgression({
    totalItems: items.length,
    initialIndex: restoredIndex,
    itemProgressionDelay: exercise.itemProgressionDelay,
    progressionRules: exercise.feedbackConfig.progressionRules,
  });

  const itemIndex = order[currentIndex];

  const {
    isCorrect,
    message,
    level,
    showExplanation,
    handleCorrect,
    handleIncorrect,
    clearFeedback,
    reset,
    shouldResetExercise,
    resetExercise,
  } = useExerciseFeedback(exercise.feedbackConfig);

  const resetRequired = mode === 'practice' && !queueEnabled && shouldResetExercise;
  const escalationLevels = exercise.feedbackConfig.escalationLevels ?? [];
  // A missed word leaves for the back of the queue, so it shows the answer at once when any level reveals it.
  const answerLevel = escalationLevels.find(candidate => candidate.showAnswer);
  const levelAfterMisses = (misses: number) =>
    answerLevel ?? escalationLevels[Math.min(misses - 1, escalationLevels.length - 1)];
  const queueLevel = levelAfterMisses(failures[itemIndex] ?? 0);
  const feedbackLevel = queueEnabled && isCorrect === false ? queueLevel : level;
  const feedbackMessage =
    queueEnabled && isCorrect === false ? queueLevel?.message || 'Incorrect. You’ll try this word again.' : message;

  if (items.length === 0) {
    return (
      <ExerciseMessageCard
        tone="warning"
        title="No items found"
        message="No matching word forms found."
      />
    );
  }

  const context = stepContext(items, itemIndex, submittedAnswers);
  const { previous } = context;
  const previousSlots = previous.map(({ values }) => values);
  // Practice advances only on a correct step. A retry already clears the entire word.
  const prompt = items[itemIndex];
  const currentItem =
    !testAnswerMode && 'acceptedAnswers' in prompt
      ? narrowFormIdentificationItem(prompt, Object.fromEntries(previous.map(({ step, values }) => [step, values[0]])))
      : prompt;
  const correctAnswer =
    'correctAnswerDisplay' in currentItem ? currentItem.correctAnswerDisplay : currentItem.correctAnswer;
  const { answer: answerToSubmit, field } =
    draft ?? openMorphologyAnswer(currentItem, submittedAnswers[currentItem.id] ?? '', format);

  const typedHint = !field ? typedAnswerHint(format) : null;
  let feedbackAnswer: React.ReactNode = correctAnswer;
  if (!testAnswerMode && field && feedbackLevel?.showAnswer && isCorrect === false) {
    if ('stepIndex' in currentItem) feedbackAnswer = stepCorrection(currentItem, previousSlots);
    else if (!('step' in currentItem)) {
      feedbackAnswer = (
        <MorphologyReadings item={currentItem} steps={field.steps} answer={submittedAnswers[currentItem.id]} />
      );
    }
  }
  const updateDraft = (next: MorphologyDraft) => {
    if (isCorrect === false && next.answer !== answerToSubmit) clearFeedback();
    setDraft(next);
  };

  const handleExerciseReset = () => {
    cancelPendingAdvance();
    setDraft(null);
    setSubmittedAnswers({});
    setIsProcessing(false);
    resetIndex();
    resetExercise();
  };

  const handleSubmit = (answer = answerToSubmit) => {
    if (isProcessing || resetRequired || !answer.trim()) return;
    const nextAnswers = { ...submittedAnswers, [currentItem.id]: answer };
    setSubmittedAnswers(nextAnswers);
    setIsProcessing(true);

    if (testAnswerMode) {
      onAnswer?.({ type: 'generated-form-identification', answers: nextAnswers });
      continueTest();
      return;
    }

    const { isCorrect: correct } = !('step' in currentItem)
      ? validateSingleFieldFormIdentificationExercise(answer, currentItem)
      : 'stepIndex' in currentItem
        ? validateMultiAnswerStep(answer, currentItem, previousSlots)
        : validateGeneratedFormIdentificationExercise(answer, currentItem);

    if (correct) handleCorrect(isLastItem);
    else handleIncorrect();

    if (queueEnabled && !correct) {
      setFailures(previous => ({ ...previous, [itemIndex]: (previous[itemIndex] ?? 0) + 1 }));
    }
    if (!queueEnabled && !correct) {
      setIsProcessing(false);
      return;
    }

    let finalScore: number | null = null;
    if (correct && isLastItem) {
      finalScore = Math.round(
        gradeExercisePercentage(
          { exercise, resolvedItems: items },
          { type: 'generated-form-identification', answers: nextAnswers }
        )
      );
    }
    if (finalScore !== null) onCompletionAccepted?.(finalScore);
    const afterAdvance = () => {
      if (finalScore !== null) {
        onComplete?.(finalScore);
        return;
      }
      if (queueEnabled && !correct) {
        const wordId = currentItem.wordId;
        setSubmittedAnswers(previous => {
          const next = { ...previous };
          for (const item of items) if (item.wordId === wordId) delete next[item.id];
          return next;
        });
        goToItem(requeueWord(currentIndex));
      }
      setDraft(null);
      reset();
      setIsProcessing(false);
    };
    // A shown answer stays until the student acknowledges it.
    const missLevel = levelAfterMisses((failures[itemIndex] ?? 0) + 1);
    if (!correct && revealsHintOrAnswer(missLevel, undefined, correctAnswer)) {
      awaitConfirmation(afterAdvance);
      return;
    }
    autoAdvanceIfEnabled(
      afterAdvance,
      false,
      correct ? undefined : (exercise.incorrectItemProgressionDelay ?? MISSED_ANSWER_PROGRESSION_DELAY)
    );
  };

  const continueTest = () => {
    if (isLastItem) {
      onComplete?.(0);
      return;
    }
    setDraft(null);
    setIsProcessing(false);
    reset();
    nextItem();
  };

  const nextWordId = items[order[currentIndex + 1]]?.wordId;
  const completedWords =
    new Set(
      order
        .slice(0, currentIndex)
        .map(index => items[index].wordId)
        .filter(id => id !== currentItem.wordId)
    ).size + (isCorrect === true && nextWordId !== currentItem.wordId ? 1 : 0);
  const totalWords = new Set(items.map(item => item.wordId)).size;

  return (
    <div className="space-y-4">
      <ExerciseIntro
        variant="plain"
        title={exercise.title || getContentTypeLabel(exercise.type)}
        audioPath={exercise.audioPath}
        instructions={exercise.instructions}
      />

      {/* Practice counts words, matching the authored question count; tests grade and count each step. */}
      <ExerciseProgress
        currentIndex={testAnswerMode ? currentIndex : completedWords}
        completed={
          testAnswerMode ? items.filter(item => Boolean(submittedAnswers[item.id]?.trim())).length : completedWords
        }
        total={testAnswerMode ? items.length : totalWords}
        label={testAnswerMode ? 'Question' : 'Word'}
        showProgress={exercise.feedbackConfig.progressionRules?.showProgress !== false}
      />

      <Card>
        <CardContent className="space-y-4 p-4 sm:p-6">
          <div className="text-lg font-medium flex flex-wrap items-baseline gap-2">
            <span className="bg-roman-red text-white px-2 py-0.5 rounded">
              <SimpleRichDisplay
                className="text-white prose-p:text-white"
                content={
                  currentItem.hasSelectedForm
                    ? currentItem.selected_form
                    : currentItem.dictionary_entry || currentItem.selected_form
                }
              />
            </span>
            {exercise.data.showDictionaryEntry &&
              currentItem.hasSelectedForm &&
              (currentItem.dictionary_entry || currentItem.root_word) &&
              (currentItem.dictionary_entry || currentItem.root_word) !== currentItem.selected_form && (
                <span className="text-xs font-medium text-gray-400">
                  <SimpleRichDisplay content={currentItem.dictionary_entry || currentItem.root_word} />
                </span>
              )}
          </div>

          {field ? (
            <MorphologyEntryField
              questionId={currentItem.id}
              lastQuestion={isLastItem}
              field={field}
              context={context}
              practice={!testAnswerMode}
              onChange={updateDraft}
              onSubmit={handleSubmit}
              disabled={isProcessing || resetRequired}
            />
          ) : (
            <>
              <div className="space-y-1 text-sm text-slate-600">
                <strong>
                  Identify{' '}
                  {'step' in currentItem
                    ? formatLabel(currentItem.step)
                    : currentItem.steps.map(formatLabel).join(', ')}
                </strong>
                {typedHint && <p>{typedHint}</p>}
                {previous.map(({ step, values }) => (
                  <p key={step}>
                    {formatLabel(step)}: {values.join('; ')}
                  </p>
                ))}
              </div>
              <ExerciseInput
                value={answerToSubmit}
                onChange={answer => updateDraft({ answer })}
                onSubmit={handleSubmit}
                placeholder={
                  'step' in currentItem
                    ? 'Type your answer...'
                    : `e.g., ${currentItem.steps.map(() => 'value').join(',')}`
                }
                disabled={isProcessing || resetRequired}
              />
            </>
          )}

          {/* No hint is passed: a word's definition does not help identify its form. */}
          {!testAnswerMode && (
            <FeedbackDisplay
              focusAction={Boolean(field)}
              isCorrect={isCorrect}
              message={feedbackMessage}
              level={feedbackLevel}
              correctAnswer={feedbackAnswer}
              showExplanation={showExplanation}
              onContinue={(isCorrect || queueEnabled) && isAwaitingConfirmation ? confirmAdvance : undefined}
              allowContinueOnIncorrect={queueEnabled}
              onStartOver={resetRequired ? handleExerciseReset : undefined}
            />
          )}
        </CardContent>
      </Card>
    </div>
  );
};

export default GeneratedFormIdentificationExerciseComponent;
