import React from 'react';
import { configureStore } from '@reduxjs/toolkit';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const mockBaseQuery = jest.fn();

jest.mock('@/src/store/api/baseQuery', () => ({
  createAuthenticatedBaseQuery:
    () =>
    (...args: unknown[]) =>
      mockBaseQuery(...args),
}));

jest.mock('@/src/components/ui/admin/vocabulary/AIAutocompleteButton', () => ({
  AIAutocompleteButton: () => null,
}));

import { appApi } from '@/src/store/api/appApi';
import { vocabularyApi } from '@/src/store/api/vocabularyApi';
import vocabularyReducer, { updateFilters, resetFilters } from '@/src/store/slices/vocabularySlice';
import { WordCard } from '@/src/components/ui/admin/vocabulary/WordCard';
import { WordEditPanel } from '@/src/components/ui/admin/vocabulary/WordEditPanel';
import { VocabularyFiltersComponent } from '@/src/components/ui/admin/vocabulary/VocabularyFilters';
import { WordFiltersPanel } from '@/src/components/ui/admin/vocabulary/WordFiltersPanel';
import { MultiParadigmConfigSection } from '@/src/components/ui/admin/content-editor/MultiParadigmConfigSection';
import { buildEmptyWord } from '@/src/utils/vocabulary-defaults';
import { buildIndeclinableAdjectivePositiveTable } from '@/src/utils/vocabulary/indeclinableTablePresets';
import type { VocabularyWordWithId } from '@/src/types/vocabulary/index';

beforeAll(() => {
  Element.prototype.hasPointerCapture = () => false;
  Element.prototype.releasePointerCapture = () => undefined;
  Element.prototype.scrollIntoView = () => undefined;
});

beforeEach(() => {
  mockBaseQuery.mockReset();
});

const createStore = () =>
  configureStore({
    reducer: {
      [appApi.reducerPath]: appApi.reducer,
      vocabulary: vocabularyReducer,
    },
    middleware: getDefaultMiddleware => getDefaultMiddleware({ serializableCheck: false }).concat(appApi.middleware),
  });

const makeNounWord = (overrides: Record<string, unknown> = {}): VocabularyWordWithId =>
  ({
    ...buildEmptyWord('noun'),
    id: 'noun-1',
    word: 'fās',
    translation: 'divine law',
    definitions: ['divine law'],
    gender: 'neuter',
    declension: 'indeclinable',
    ...overrides,
  }) as VocabularyWordWithId;

const makeAdjectiveWord = (overrides: Record<string, unknown> = {}): VocabularyWordWithId =>
  ({
    ...buildEmptyWord('adjective'),
    id: 'adj-1',
    word: 'nēquam',
    translation: 'worthless',
    definitions: ['worthless'],
    declension: 'indeclinable',
    ...overrides,
  }) as VocabularyWordWithId;

describe('indeclinable badge and card display', () => {
  it('shows "Indeclinable" instead of "Declension indeclinable" on WordCard', async () => {
    const user = userEvent.setup();
    render(
      <>
        <WordCard word={makeNounWord()} onSelect={jest.fn()} />
        <WordCard word={makeAdjectiveWord()} onSelect={jest.fn()} />
        <WordCard word={makeNounWord({ id: 'rosa', word: 'rosa', declension: '1' })} onSelect={jest.fn()} />
      </>
    );

    expect(screen.getAllByText('Indeclinable')).toHaveLength(2);
    expect(screen.getByText('Declension 1')).toBeInTheDocument();
    expect(screen.queryByText(/Declension indeclinable/i)).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Expand details for fās' }));
    expect(screen.getByText(/Declension:/).parentElement).toHaveTextContent('Declension: Indeclinable');
  });
});

describe('indeclinable editor quick-fill presets', () => {
  it('fills noun nom & acc singular using word + alternate_form and normalizes blank genitive to null', async () => {
    const onSave = jest.fn(async (_updates: unknown) => true);
    const nihil = makeNounWord({
      id: 'nihil',
      word: 'nihil',
      alternate_form: 'nīl',
      translation: 'nothing',
      declension: 'indeclinable',
    });

    render(<WordEditPanel word={nihil} onSave={onSave} updating={false} />);

    expect(screen.getByText(/Quick-fill indeclinable forms/)).toBeInTheDocument();
    const genitiveRow = screen.getByRole('row', { name: /Genitive/i });
    fireEvent.doubleClick(within(genitiveRow).getAllByTitle('Double-click to edit')[0]);
    fireEvent.change(screen.getByPlaceholderText('Enter value...'), { target: { value: 'nihilī' } });
    fireEvent.click(screen.getByRole('button', { name: 'Fill Nom & Acc Sg' }));
    fireEvent.click(screen.getByRole('button', { name: 'Apply' }));

    await waitFor(() => expect(onSave).toHaveBeenCalled());
    const payload = onSave.mock.calls[0][0] as {
      declension: string;
      genitive_singular: unknown;
      declension_table: Record<string, { singular: string[] | null; plural: string[] | null }>;
    };
    expect(payload.declension).toBe('indeclinable');
    expect(payload.genitive_singular).toBeNull();
    expect(payload.declension_table.nominative.singular).toEqual(['nihil', 'nīl']);
    expect(payload.declension_table.accusative.singular).toEqual(['nihil', 'nīl']);
    expect(payload.declension_table.genitive.singular).toEqual(['nihilī']);
    expect(payload.declension_table.nominative.plural).toBeNull();
  });

  it('keeps the authored plural mīlia when filling only singular mīlle', async () => {
    const onSave = jest.fn(async (_updates: unknown) => true);
    const positive = buildIndeclinableAdjectivePositiveTable([], 'clear');
    positive.nominative.neuter.plural = ['mīlia'];
    const word = makeAdjectiveWord({
      word: 'mīlle',
      degrees_table: {
        positive,
        comparative: buildIndeclinableAdjectivePositiveTable([], 'clear'),
        superlative: buildIndeclinableAdjectivePositiveTable([], 'clear'),
      },
    });
    render(<WordEditPanel word={word} onSave={onSave} updating={false} />);
    fireEvent.click(screen.getByRole('button', { name: 'Fill Positive (Singular Only)' }));
    fireEvent.click(screen.getByRole('button', { name: 'Apply' }));
    await waitFor(() =>
      expect(onSave).toHaveBeenCalledWith(
        expect.objectContaining({
          degrees_table: expect.objectContaining({
            positive: expect.objectContaining({
              nominative: expect.objectContaining({ neuter: { singular: ['mīlle'], plural: ['mīlia'] } }),
            }),
          }),
        })
      )
    );
  });

  it('fills adjective positive presets while preserving declined comparative and superlative tables', async () => {
    const onSave = jest.fn(async (_updates: unknown) => true);
    const comparative = buildIndeclinableAdjectivePositiveTable([], 'clear');
    comparative.nominative.masculine.singular = ['nēquior'];
    const superlative = buildIndeclinableAdjectivePositiveTable([], 'clear');
    superlative.nominative.masculine.singular = ['nēquissimus'];

    const nequam = makeAdjectiveWord({
      degrees_table: {
        positive: buildIndeclinableAdjectivePositiveTable([], 'clear'),
        comparative,
        superlative,
      },
    });

    render(<WordEditPanel word={nequam} onSave={onSave} updating={false} />);

    fireEvent.click(screen.getByRole('button', { name: 'Fill Positive (Plural Only)' }));
    fireEvent.click(screen.getByRole('button', { name: 'Apply' }));

    await waitFor(() => expect(onSave).toHaveBeenCalled());
    const payload = onSave.mock.calls[0][0] as {
      degrees_table: {
        positive: Record<
          string,
          Record<string, { singular: string[] | null; plural: string[] | null }>
        >;
        comparative: typeof comparative;
        superlative: typeof superlative;
      };
    };

    expect(payload.degrees_table.positive.nominative.masculine.singular).toBeNull();
    expect(payload.degrees_table.positive.nominative.masculine.plural).toEqual(['nēquam']);
    expect(payload.degrees_table.positive.locative.masculine.plural).toBeNull();
    expect(payload.degrees_table.comparative.nominative.masculine.singular).toEqual(['nēquior']);
    expect(payload.degrees_table.superlative.nominative.masculine.singular).toEqual(['nēquissimus']);
  });
});

describe('indeclinable filters across /admin/vocabulary, WordFiltersPanel, and MultiParadigmConfigSection', () => {
  it('shows declension pills on /admin/vocabulary for nouns and adjectives, chips when folded, and resets on type switch', async () => {
    window.localStorage.clear();
    const user = userEvent.setup();
    const store = createStore();

    const renderWithStore = () =>
      render(
        <VocabularyFiltersComponent
          filters={store.getState().vocabulary.filters}
          wordTypeCounts={{ noun: 10, adjective: 5 }}
          countsLoading={false}
          onFiltersChange={updates => store.dispatch(updateFilters(updates))}
          onSearch={jest.fn()}
          onReset={() => store.dispatch(resetFilters())}
        />
      );

    const { rerender } = renderWithStore();
    await user.click(screen.getByRole('button', { name: /^Filters/ }));
    expect(screen.queryByRole('group', { name: 'Declension' })).not.toBeInTheDocument();

    // Switch to Nouns
    await user.click(screen.getByRole('button', { name: /Nouns/ }));
    rerender(
      <VocabularyFiltersComponent
        filters={store.getState().vocabulary.filters}
        wordTypeCounts={{ noun: 10, adjective: 5 }}
        countsLoading={false}
        onFiltersChange={updates => store.dispatch(updateFilters(updates))}
        onSearch={jest.fn()}
        onReset={() => store.dispatch(resetFilters())}
      />
    );

    expect(screen.getByRole('group', { name: 'Declension' })).toBeInTheDocument();
    expect(screen.queryByText(/Declension indeclinable/i)).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Indeclinable' }));
    expect(store.getState().vocabulary.filters.nounDeclension).toEqual(['indeclinable']);

    rerender(
      <VocabularyFiltersComponent
        filters={store.getState().vocabulary.filters}
        wordTypeCounts={{ noun: 10, adjective: 5 }}
        countsLoading={false}
        onFiltersChange={updates => store.dispatch(updateFilters(updates))}
        onSearch={jest.fn()}
        onReset={() => store.dispatch(resetFilters())}
      />
    );
    expect(screen.getByRole('button', { name: 'Indeclinable' })).toHaveAttribute('aria-pressed', 'true');

    // Folded away, shows Declension: Indeclinable chip and removes it cleanly
    await user.click(screen.getByRole('button', { name: /^Filters \(2 active\)/ }));
    expect(screen.getByText('Declension: Indeclinable')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Remove filter: Declension: Indeclinable' }));
    expect(store.getState().vocabulary.filters.nounDeclension).toBe('all');

    // Switching wordType to adjective clears any active nounDeclension automatically
    store.dispatch(updateFilters({ wordType: 'noun', nounDeclension: ['indeclinable'] }));
    store.dispatch(updateFilters({ wordType: 'adjective' }));
    expect(store.getState().vocabulary.filters.nounDeclension).toBe('all');
    expect(store.getState().vocabulary.filters.adjectiveDeclension).toBe('all');
  });

  it('offers Indeclinable cleanly in WordFiltersPanel and MultiParadigmConfigSection', async () => {
    const user = userEvent.setup();
    const onFiltersChange = jest.fn();

    const firstRender = render(
      <WordFiltersPanel
        filters={{
          partOfSpeech: 'adjective',
          coreType: null,
          search: '',
          verbConjugation: 'all',
          isDeponent: 'both',
          nounDeclension: 'all',
          adjectiveDeclension: 'all',
          pronounType: 'all',
          pronounPerson: 'all',
        }}
        onFiltersChange={onFiltersChange}
        onReset={jest.fn()}
      />
    );

    await user.click(screen.getByRole('button', { name: 'All' }));
    expect(screen.getByText('Indeclinable')).toBeInTheDocument();
    expect(screen.queryByText(/Declension indeclinable/i)).not.toBeInTheDocument();
    firstRender.unmount();

    const onUpdateParadigm = jest.fn();
    render(
      <MultiParadigmConfigSection
        availableParadigms={['noun-declension']}
        paradigmConfigs={{
          'noun-declension': {
            enabled: true,
            filters: {},
            formSelection: { tableType: 'declension', selectedCellPaths: ['nominative.singular'] },
            steps: ['declension', 'case'],
          },
        }}
        onUpdateParadigmConfig={onUpdateParadigm}
        onToggleParadigm={jest.fn()}
      />
    );

    await user.click(screen.getByRole('button', { name: 'All' }));
    const allOptions = screen.getAllByText('All');
    await user.click(allOptions[allOptions.length - 1]);
    await user.click(screen.getByText('Indeclinable'));

    expect(onUpdateParadigm).toHaveBeenCalledWith(
      'noun-declension',
      expect.objectContaining({ filters: expect.objectContaining({ nounDeclension: 'indeclinable' }) })
    );
  });

  it('keeps paginated RTK Query word lists isolated per declension filter and replaces cleanly on first-page refetch', async () => {
    const urlOf = (request: unknown) => (typeof request === 'string' ? request : (request as { url: string }).url);
    const resolvers: Array<() => void> = [];
    let holdCursorPage = false;

    mockBaseQuery.mockImplementation((request: unknown) => {
      const params = new URL(urlOf(request), 'http://localhost').searchParams;
      const decl = params.get('nounDeclension') ?? params.get('adjectiveDeclension') ?? 'all';
      const cursor = params.get('lastWordId') ?? 'page1';
      const id = `${params.get('wordType') ?? 'all'}:${decl}:${cursor}`;
      const response = {
        data: {
          success: true,
          data: { words: [makeNounWord({ id, word: id })], hasMore: true, lastWordId: id, filters: {} },
        },
      };
      if (holdCursorPage && cursor !== 'page1') {
        return new Promise(resolve => {
          resolvers.push(() => resolve(response));
        });
      }
      return Promise.resolve(response);
    });

    const store = createStore();
    const loadedIds = (args: Parameters<typeof vocabularyApi.endpoints.getWords.select>[0]) =>
      vocabularyApi.endpoints.getWords.select(args)(store.getState()).data?.words.map(word => word.id);

    const indeclSub = store.dispatch(
      vocabularyApi.endpoints.getWords.initiate({ wordType: 'noun', nounDeclension: ['indeclinable'] })
    );
    const firstDeclSub = store.dispatch(
      vocabularyApi.endpoints.getWords.initiate({ wordType: 'noun', nounDeclension: ['1'] })
    );
    const adjIndeclSub = store.dispatch(
      vocabularyApi.endpoints.getWords.initiate({ wordType: 'adjective', adjectiveDeclension: ['indeclinable'] })
    );

    try {
      await Promise.all([indeclSub, firstDeclSub, adjIndeclSub]);

      // Cursor page appends to the indeclinable cache only
      await store.dispatch(
        vocabularyApi.endpoints.getWords.initiate({
          wordType: 'noun',
          nounDeclension: ['indeclinable'],
          lastWordId: 'noun:indeclinable:page1',
        })
      );

      expect(loadedIds({ wordType: 'noun', nounDeclension: ['indeclinable'] })).toEqual([
        'noun:indeclinable:page1',
        'noun:indeclinable:noun:indeclinable:page1',
      ]);
      expect(loadedIds({ wordType: 'noun', nounDeclension: ['1'] })).toEqual(['noun:1:page1']);
      expect(loadedIds({ wordType: 'adjective', adjectiveDeclension: ['indeclinable'] })).toEqual([
        'adjective:indeclinable:page1',
      ]);

      // Canonical order shares one cache entry
      const comboSub = store.dispatch(
        vocabularyApi.endpoints.getWords.initiate({ wordType: 'noun', nounDeclension: ['indeclinable', '1'] })
      );
      await comboSub;
      expect(loadedIds({ wordType: 'noun', nounDeclension: ['1', 'indeclinable'] })).toEqual([
        'noun:1,indeclinable:page1',
      ]);
      comboSub.unsubscribe();

      // Already-running cursor pagination followed by a first-page replacement
      holdCursorPage = true;
      const inFlightCursor = store.dispatch(
        vocabularyApi.endpoints.getWords.initiate({
          wordType: 'noun',
          nounDeclension: ['indeclinable'],
          lastWordId: 'noun:indeclinable:page2',
        })
      );
      expect(resolvers).toHaveLength(1);
      resolvers[0]();
      await inFlightCursor;

      holdCursorPage = false;
      await store.dispatch(
        vocabularyApi.endpoints.getWords.initiate(
          { wordType: 'noun', nounDeclension: ['indeclinable'], lastWordId: null },
          { forceRefetch: true }
        )
      );

      expect(loadedIds({ wordType: 'noun', nounDeclension: ['indeclinable'] })).toEqual(['noun:indeclinable:page1']);
    } finally {
      indeclSub.unsubscribe();
      firstDeclSub.unsubscribe();
      adjIndeclSub.unsubscribe();
    }
  });
});
