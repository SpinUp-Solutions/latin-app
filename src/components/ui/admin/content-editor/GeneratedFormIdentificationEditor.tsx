import React from 'react';
import { Button } from '@/src/components/ui/button';
import { Card, CardContent } from '@/src/components/ui/card';
import { Checkbox } from '@/src/components/ui/checkbox';
import { Alert, AlertDescription, AlertTitle } from '@/src/components/ui/alert';
import { Label } from '@/src/components/ui/label';
import { GeneratedFormIdentificationExercise } from '@/src/types/exercises/generated-form-identification';
import { useAppSelector } from '@/src/store/hooks';
import { getApiErrorMessage } from '@/src/store/api/baseQuery';
import { SimpleInput, SimpleTextarea } from '@/src/components/ui/form-components';
import { ExerciseFeedbackSection } from './ExerciseFeedbackSection';
import { AudioUploadSection } from './AudioUploadSection';
import { WordSourceSection } from './WordSourceSection';
import { MultiParadigmConfigSection } from './MultiParadigmConfigSection';
import { useFormIdentificationEditor } from '@/src/hooks/useFormIdentificationEditor';
import { MorphologyPreview } from './MorphologyPreview';
import { getGeneratedFormIdentificationConfigurationMessages } from '@/src/lib/morphology/configuration';
import { AlertTriangle, Loader2 } from 'lucide-react';
import { GeneratedVocabularyFilters } from './GeneratedVocabularyFilters';
import { GeneratedPoolSourceFields } from './GeneratedPoolSourceFields';
import { GeneratedUniqueWordCountField } from './GeneratedUniqueWordCountField';
import { getAppliedUniqueWordCount, getWordSourceUpdate } from '@/src/utils/exercises/generatorConfigDefaults';
import { GeneratedExerciseSummary } from './GeneratedExerciseSummary';
import { GeneratedPreviewPanel } from './GeneratedPreviewPanel';

export const GeneratedFormIdentificationEditor: React.FC = () => {
  const editingContent = useAppSelector(
    state => state.lessonEditor.editingContent?.content as GeneratedFormIdentificationExercise
  );

  if (!editingContent) {
    return <div>No content selected for editing</div>;
  }

  return <GeneratedFormIdentificationEditorView editingContent={editingContent} />;
};

const GeneratedFormIdentificationEditorView: React.FC<{
  editingContent: GeneratedFormIdentificationExercise;
}> = ({ editingContent }) => {
  const isSingleField = editingContent.data.mode === 'single-field';

  const editor = useFormIdentificationEditor(editingContent);
  const configurationMessages = getGeneratedFormIdentificationConfigurationMessages(editingContent);

  const setMode = (mode: 'step-by-step' | 'single-field') => {
    editor.updateContent({
      data: { ...editingContent.data, mode },
    });
  };

  const filtersContent = (
    <GeneratedVocabularyFilters
      derivedFilters={editor.derivedFilters}
      count={editor.config.count}
      limitMode="combined"
      onCountChange={count => editor.updateConfig({ count })}
      onFiltersChange={editor.handleGlobalFiltersChange}
      onReset={editor.handleResetFilters}
      onApply={() => editor.setIsPreviewOpen(true)}
      isLoading={editor.isPreviewFetching}
    />
  );

  const poolContent = (
    <GeneratedPoolSourceFields
      poolId={editor.config.poolId}
      count={editor.config.count}
      questionCountId="form-identification-question-count"
      countLabel="Number of Word Forms"
      onPoolChange={poolId => editor.updateConfig({ poolId })}
      onCountChange={count => editor.updateConfig({ count })}>
      <GeneratedUniqueWordCountField
        id="form-identification-unique-word-count"
        uniqueWordCount={editor.config.uniqueWordCount}
        count={editor.config.count}
        onChange={uniqueWordCount => editor.updateConfig({ uniqueWordCount })}
      />
    </GeneratedPoolSourceFields>
  );

  return (
    <div className="space-y-6">
      <Card>
        <CardContent className="p-4">
          <div className="space-y-2">
            <label className="block text-sm font-medium">Exercise Mode</label>
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                aria-pressed={!isSingleField}
                variant={!isSingleField ? 'default' : 'outline'}
                className={isSingleField ? 'border-slate-300 text-slate-700 hover:bg-slate-50' : undefined}
                size="sm"
                onClick={() => setMode('step-by-step')}>
                Step-by-step
              </Button>
              <Button
                type="button"
                aria-pressed={isSingleField}
                variant={isSingleField ? 'default' : 'outline'}
                className={!isSingleField ? 'border-slate-300 text-slate-700 hover:bg-slate-50' : undefined}
                size="sm"
                onClick={() => setMode('single-field')}>
                All fields together
              </Button>
            </div>
            <p className="text-xs text-gray-500">
              {isSingleField
                ? 'Students use dropdowns to complete each reading in any order.'
                : 'Students use dropdowns to answer one grammatical question at a time.'}
              {(isSingleField || editingContent.data.requireAllPrimaryAnswers) &&
                ' The number of readings is hidden. If you select only some readings, explain the scope in the instructions.'}
            </p>
          </div>
          {!isSingleField && (
            <div className="mt-4 pt-4 border-t space-y-2">
              <div className="flex items-center gap-2">
                <Checkbox
                  id="requireAllPrimaryAnswers"
                  checked={!!editingContent.data.requireAllPrimaryAnswers}
                  onCheckedChange={checked =>
                    editor.updateContent({
                      data: { ...editingContent.data, requireAllPrimaryAnswers: !!checked },
                    })
                  }
                />
                <Label htmlFor="requireAllPrimaryAnswers" className="text-sm cursor-pointer">
                  Require all selected readings
                </Label>
              </div>
              <p className="text-xs text-gray-500 ml-6">
                {editingContent.data.requireAllPrimaryAnswers
                  ? 'Students add an entry for each selected reading and keep the same order at every step. A value can repeat across readings.'
                  : 'One valid reading is enough. Each answer must fit the previous answers for that word.'}
              </p>
            </div>
          )}
          <div className="mt-4 pt-4 border-t space-y-2">
            <div className="flex items-center gap-2">
              <Checkbox
                id="showDictionaryEntry"
                checked={!!editingContent.data.showDictionaryEntry}
                onCheckedChange={checked =>
                  editor.updateContent({
                    data: { ...editingContent.data, showDictionaryEntry: !!checked },
                  })
                }
              />
              <Label htmlFor="showDictionaryEntry" className="text-sm cursor-pointer">
                Show dictionary entry
              </Label>
            </div>
            <p className="text-xs text-gray-500 ml-6">Display the dictionary entry next to the selected form.</p>
          </div>
        </CardContent>
      </Card>

      <div className="space-y-4">
        <SimpleInput
          label="Exercise Title"
          value={editingContent.title || ''}
          onChange={value => editor.updateContent({ title: value })}
          placeholder="Enter exercise title..."
        />

        <SimpleTextarea
          label="Instructions"
          value={editingContent.instructions || ''}
          onChange={value => editor.updateContent({ instructions: value })}
          placeholder="Provide instructions for students..."
          rows={3}
        />

        <AudioUploadSection
          audioPath={editingContent.audioPath}
          onAudioPathChange={audioPath => editor.updateContent({ audioPath })}
          contentItemId={editingContent.id}
        />
      </div>

      <div className="space-y-2">
        <div className="flex items-center gap-2">
          <Checkbox
            id="retryIncorrectAnswers"
            checked={editingContent.data.retryIncorrectAnswers ?? true}
            onCheckedChange={checked =>
              editor.updateContent({ data: { ...editingContent.data, retryIncorrectAnswers: checked === true } })
            }
          />
          <Label htmlFor="retryIncorrectAnswers">Repeat incorrect words until correct</Label>
        </div>
        <p className="text-sm text-gray-500">
          Practice only. Incorrect words return at the end of the queue. If any feedback level has Show Answer, a missed
          word shows the answer straight away and waits for the student to press Got it. Otherwise it moves on after the
          Incorrect Answer Delay under Timing Configuration. The reset-after-mistakes setting is ignored while this is
          enabled. Tests are unchanged.
        </p>
      </div>

      <WordSourceSection
        value={editor.config.wordSource}
        onChange={value => editor.updateConfig(getWordSourceUpdate(value, editor.config.count))}
        coreType={editor.config.coreType}
        onCoreTypeChange={coreType => editor.updateConfig({ coreType })}
        filtersContent={filtersContent}
        poolContent={poolContent}
      />

      {configurationMessages.length > 0 && (
        <Alert className="border-amber-200 bg-amber-50 text-amber-900">
          <AlertTriangle className="h-4 w-4 text-amber-600" />
          <AlertTitle>No answerable morphology forms remain</AlertTitle>
          <AlertDescription>
            <p>Add a compatible question or select a different form before saving.</p>
            <ul className="list-disc pl-4">
              {configurationMessages.map(message => (
                <li key={message}>{message}</li>
              ))}
            </ul>
          </AlertDescription>
        </Alert>
      )}

      {editor.paradigmInfo.isLoading ? (
        <Card>
          <CardContent className="p-6 flex items-center justify-center gap-2 text-gray-500">
            <Loader2 className="h-4 w-4 animate-spin" />
            <span>Loading paradigm information...</span>
          </CardContent>
        </Card>
      ) : editor.paradigmInfo.error ? (
        <Alert variant="destructive">
          <AlertTriangle className="h-4 w-4" />
          <AlertTitle>Could not load the vocabulary pool’s paradigms</AlertTitle>
          <AlertDescription>
            {getApiErrorMessage(editor.paradigmInfo.error, 'Your selections haven’t changed.')}{' '}
            <Button type="button" variant="link" className="h-auto p-0" onClick={editor.paradigmInfo.retry}>
              Try again
            </Button>
          </AlertDescription>
        </Alert>
      ) : editor.paradigmInfo.availableParadigms.length > 0 ? (
        <MultiParadigmConfigSection
          availableParadigms={editor.paradigmInfo.availableParadigms}
          paradigmWordCounts={editor.paradigmInfo.paradigmWordCounts}
          paradigmConfigs={editor.paradigmConfigs}
          onUpdateParadigmConfig={editor.handleUpdateParadigmConfig}
          onToggleParadigm={editor.handleToggleParadigm}
        />
      ) : (
        <Card>
          <CardContent className="p-4 text-gray-500 text-sm">
            {editor.config.wordSource === 'pool' && !editor.config.poolId
              ? 'Select a vocabulary pool above to see available paradigms.'
              : editor.config.wordSource === 'pool'
                ? 'No supported morphology paradigms were found in this pool. Try another pool.'
                : 'No paradigms available for the current filter settings.'}
          </CardContent>
        </Card>
      )}

      <GeneratedPreviewPanel
        isFetching={editor.isPreviewFetching}
        isOpen={editor.isPreviewOpen}
        previewError={editor.previewError}
        previewData={editor.previewData}
        idleLabel={`Preview Sample Items${editor.config.count !== 'all' ? ` (${editor.config.count})` : ''}`}
        onPreview={() => editor.setIsPreviewOpen(true)}
        renderItems={() => <MorphologyPreview items={editor.previewData?.items ?? []} />}
      />

      <GeneratedExerciseSummary
        countLabel="Number of Word Forms"
        collection={editor.config.collection}
        count={editor.config.count}
        uniqueWordCount={getAppliedUniqueWordCount(editor.config)}
        partOfSpeech={editor.derivedFilters.partOfSpeech}
        selectedFormCount={editor.derivedFormSelection?.selectedCellPaths.length}
      />

      <ExerciseFeedbackSection
        feedbackConfig={editingContent.feedbackConfig}
        onChange={feedbackConfig => editor.updateContent({ feedbackConfig })}
        itemProgressionDelay={editingContent.itemProgressionDelay}
        onItemProgressionDelayChange={itemProgressionDelay => editor.updateContent({ itemProgressionDelay })}
        incorrectItemProgressionDelay={editingContent.incorrectItemProgressionDelay}
        onIncorrectItemProgressionDelayChange={
          (editingContent.data.retryIncorrectAnswers ?? true)
            ? incorrectItemProgressionDelay => editor.updateContent({ incorrectItemProgressionDelay })
            : undefined
        }
        hintAvailable={false}
      />
    </div>
  );
};
