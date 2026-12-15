import { pickOption } from './fixtures/morphology';
import { test, expect, type Page } from '@playwright/test';
import {
  VOCABULARY_POOL_COLLECTION,
  VOCABULARY_WORDS_COLLECTION,
  TEST_VERSIONS_COLLECTION,
} from '@/shared/constants/firestore';
import { getTestVersionSummaryFields } from '@/src/lib/tests/domain';
import { buildIndeclinableNounTable } from '@/src/utils/vocabulary/indeclinableTablePresets';
import { buildEmptyWord } from '@/src/utils/vocabulary-defaults';
import { E2E_IDS, E2E_USERS, getE2EAdmin, seedAcceptanceData } from './fixtures/seed';
import { signIn, submitCurrentTest } from './fixtures/journeys';

async function seedMorphologyReviewTest() {
  await seedAcceptanceData();
  const { db } = getE2EAdmin();
  const cases = ['nominative.singular', 'accusative.singular'];
  for (const [id, word, declension] of [
    ['qa-fas', 'fās', 'indeclinable'],
    ['villa', 'villa', '1'],
  ]) {
    const { id: _id, ...base } = buildEmptyWord('noun');
    const table = buildIndeclinableNounTable([word], 'nom-acc-sg');
    if (word === 'villa') table.accusative.singular = ['villam'];
    await db
      .collection(VOCABULARY_WORDS_COLLECTION)
      .doc(id)
      .set({
        ...base,
        word,
        sort_key: id,
        declension,
        declension_table: table,
        random_index: 0.5,
      });
  }
  function exercise(id: string, word: string, mode: string, requireAllPrimaryAnswers = false) {
    return {
      id,
      title: id,
      maxPoints: 2,
      type: 'generated-form-identification',
      feedbackConfig: { escalationLevels: [] },
      instructions: '',
      data: {
        mode,
        requireAllPrimaryAnswers,
        generatorConfig: {
          collection: VOCABULARY_WORDS_COLLECTION,
          wordSource: 'filters',
          count: 1,
          filters: { partOfSpeech: 'noun', search: word },
        },
        paradigmConfigs: {
          'noun-declension': {
            enabled: true,
            filters: { search: word },
            steps: word === 'villa' ? ['declension'] : ['case', 'number'],
            formSelection: { tableType: 'declension', selectedCellPaths: word === 'villa' ? [cases[0]] : cases },
          },
        },
      },
    };
  }
  const pages = [
    {
      id: 'review',
      items: [
        exercise('All fields together', 'qa-fas', 'single-field'),
        exercise('All readings', 'qa-fas', 'step-by-step', true),
        exercise('Noun declension', 'villa', 'step-by-step'),
        exercise('Correct number', 'qa-fas', 'step-by-step', true),
        exercise('Correct case', 'qa-fas', 'step-by-step', true),
        exercise('Step by step', 'qa-fas', 'step-by-step'),
      ],
    },
  ];
  await db
    .collection(TEST_VERSIONS_COLLECTION)
    .doc(E2E_IDS.scoreVersion)
    .update({ pages, ...getTestVersionSummaryFields(pages) });
}

test('submitted review rejects concrete readings of an invariant noun and exports the result', async ({
  page,
}, testInfo) => {
  test.slow();
  await seedMorphologyReviewTest();
  await signIn(page, E2E_USERS.scoreOnly);
  await page.goto('/test/' + E2E_IDS.scoreTest);
  const starting = page.waitForResponse(r => r.url().endsWith('/api/test-attempts/start'));
  await page.getByRole('button', { name: 'Start Test', exact: true }).click();
  const response = await starting;
  expect(response.ok()).toBe(true);
  expect(await response.text()).not.toMatch(
    /"(?:readingAlternatives|correctAnswerDisplay|acceptedAnswers|primaryFormPaths|expectedAnswerCount)"/
  );
  await expect(page.getByText('fās', { exact: true }).first()).toBeVisible();
  const inputs = page.getByRole('combobox');
  const checks = page.getByRole('button', { name: 'Check', exact: true });
  const firstEntry = page.getByRole('group', { name: 'Entry 1', exact: true }).first();
  const caseField = firstEntry.getByRole('combobox', { name: 'Case' });
  const numberField = firstEntry.getByRole('combobox', { name: 'Number' });
  await pickOption(caseField, 'indeclinable');
  await expect(numberField).toBeDisabled();
  await expect(numberField).toHaveValue('Indeclinable');
  await firstEntry.screenshot({ path: testInfo.outputPath('invariant-entry.png') });
  await pickOption(caseField, 'accusative');
  await expect(numberField).toBeEnabled();
  await pickOption(numberField, 'singular');
  await checks.first().click();
  for (const [index, values] of [
    ['indeclinable', 'indeclinable'],
    ['1'],
    ['dative', 'indeclinable'],
    ['indeclinable', 'plural'],
    ['nominative', 'singular'],
  ].entries()) {
    for (const value of values) {
      await pickOption(inputs.nth(index + 2), value);
      await checks.nth(index + 1).click();
    }
  }
  await expect(page.getByText(/accepted examples|correct answer:/i)).toHaveCount(0);
  await submitCurrentTest(page);
  await expect(page.getByText('6 / 12 points', { exact: true })).toBeVisible();
  await page.getByRole('link', { name: 'Review answers' }).click();
  for (const name of [/Exercise 1: All fields together/, /Exercise 2: All readings/]) {
    const toggle = page.getByRole('button', { name });
    if ((await toggle.getAttribute('aria-expanded')) !== 'true') await toggle.click();
    const region = page.getByRole('region', { name });
    await expect(region).not.toContainText(/nominative, singular/i);
    await expect(region).toContainText(/indeclinable/i);
  }
  const stepToggle = page.getByRole('button', { name: /Exercise 6: Step by step/ });
  if ((await stepToggle.getAttribute('aria-expanded')) !== 'true') await stepToggle.click();
  const stepReview = page.getByRole('region', { name: /Exercise 6: Step by step/ });
  await expect(stepReview.getByText('Incorrect', { exact: true })).toHaveCount(2);
  await expect(stepReview.getByText('Indeclinable', { exact: true })).toHaveCount(2);
  for (const name of [/Exercise 4: Correct number/, /Exercise 5: Correct case/]) {
    const toggle = page.getByRole('button', { name });
    if ((await toggle.getAttribute('aria-expanded')) !== 'true') await toggle.click();
    const region = page.getByRole('region', { name });
    await expect(region.getByText('Correct', { exact: true })).toHaveCount(1);
    await expect(region.getByText('Incorrect', { exact: true })).toHaveCount(1);
  }
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export PDF' }).click();
  await (await download).saveAs(testInfo.outputPath('review.pdf'));
});

async function openMorphologyEditor(page: Page) {
  await signIn(page, E2E_USERS.admin, '/admin');
  await page.goto(`/admin/tests/edit/${E2E_IDS.scoreTest}/versions/${E2E_IDS.scoreVersion}/edit`);
  await page.getByRole('button', { name: 'Edit All fields together', exact: true }).click();
}

test('teacher preview shows only Indeclinable for invariant nouns', async ({ page }) => {
  await seedMorphologyReviewTest();
  await openMorphologyEditor(page);
  await expect(page.getByRole('button', { name: 'All fields together', pressed: true })).toBeVisible();
  await page.getByRole('button', { name: /Preview Sample Items/ }).click();
  await expect(page.getByText('Case · Number', { exact: true })).toBeVisible();
  const answer = page.getByText('Answer:', { exact: true }).locator('..');
  await expect(answer).toHaveText('Answer: Indeclinable');
  await expect(page.getByText(/Also valid|Also accepted/)).toHaveCount(0);
});

test('switching pools distinguishes loading, a failed read and an empty result on retry', async ({ page }) => {
  await seedMorphologyReviewTest();
  const pools = getE2EAdmin().db.collection(VOCABULARY_POOL_COLLECTION);
  for (const [name, wordDocIds] of [
    ['Nouns', ['qa-fas']],
    ['Empty', []],
  ] as const) {
    await pools.doc(name).set({
      name,
      wordDocIds,
      metadata: {
        wordCount: wordDocIds.length,
        isActive: true,
        tags: [],
        difficulty: 'beginner',
        createdAt: new Date(),
        updatedAt: new Date(),
        createdBy: E2E_USERS.admin.uid,
      },
    });
  }
  await openMorphologyEditor(page);
  await page.getByRole('radio', { name: 'Vocabulary Pool' }).click();
  // The version-wide picker comes before the exercise picker.
  await page.getByRole('button', { name: 'Select Vocabulary Pool' }).last().click();
  const picker = page.getByRole('dialog', { name: 'Select Vocabulary Pool' });
  await picker.getByRole('heading', { name: 'Nouns', exact: true }).click();
  const paradigms = page.getByRole('heading', { name: 'Configure Paradigms' });
  await expect(paradigms).toBeVisible();

  // Only the first read of the second pool fails. Retry goes through to Firestore.
  const pending = Promise.withResolvers<void>();
  await page.route(
    '**/vocabulary-pools/Empty/paradigm-summary',
    async route => {
      await pending.promise;
      await route.fulfill({ status: 500, json: { error: 'Pool temporarily unavailable' } });
    },
    { times: 1 }
  );
  await page.getByRole('button', { name: 'Change Pool' }).click();
  await picker.getByRole('heading', { name: 'Empty', exact: true }).click();
  try {
    await expect(page.getByText('Loading paradigm information...')).toBeVisible();
    await expect(paradigms).toBeHidden();
  } finally {
    pending.resolve();
  }
  const empty = page.getByText(/No supported paradigms in this pool/);
  await expect(page.getByRole('alert').filter({ hasText: 'Could not load paradigms' })).toContainText(
    'Pool temporarily unavailable'
  );
  await expect(empty).toBeHidden();
  await page.getByRole('button', { name: 'Try again', exact: true }).click();
  await expect(empty).toBeVisible();
  await expect(page.getByText('Pool temporarily unavailable')).toBeHidden();
});
