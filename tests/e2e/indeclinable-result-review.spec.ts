import { test, expect } from '@playwright/test';
import { VOCABULARY_WORDS_COLLECTION, TEST_VERSIONS_COLLECTION } from '@/shared/constants/firestore';
import { getTestVersionSummaryFields } from '@/src/lib/tests/domain';
import { buildIndeclinableNounTable } from '@/src/utils/vocabulary/indeclinableTablePresets';
import { buildEmptyWord } from '@/src/utils/vocabulary-defaults';
import { E2E_IDS, E2E_USERS, getE2EAdmin, seedAcceptanceData } from './fixtures/seed';
import { signIn, submitCurrentTest } from './fixtures/journeys';

async function seedMorphologyReviewTest() {
  await seedAcceptanceData();
  const { db } = getE2EAdmin();
  const cases = ['nominative.singular', 'accusative.singular'];
  for (const [word, declension] of [
    ['qainvarform', 'indeclinable'],
    ['villa', '1'],
  ]) {
    const { id: _id, ...base } = buildEmptyWord('noun');
    const table = buildIndeclinableNounTable([word], 'nom-acc-sg');
    if (word === 'villa') table.accusative.singular = ['villam'];
    await db
      .collection(VOCABULARY_WORDS_COLLECTION)
      .doc(word)
      .set({
        ...base,
        word,
        sort_key: word,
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
        exercise('Single field', 'qainvarform', 'single-field'),
        exercise('All readings', 'qainvarform', 'step-by-step', true),
        exercise('Noun declension', 'villa', 'step-by-step'),
        exercise('Correct number', 'qainvarform', 'step-by-step', true),
        exercise('Correct case', 'qainvarform', 'step-by-step', true),
      ],
    },
  ];
  await db
    .collection(TEST_VERSIONS_COLLECTION)
    .doc(E2E_IDS.scoreVersion)
    .update({ pages, ...getTestVersionSummaryFields(pages) });
}

test('submitted review credits an alternate noun reading and exports the result', async ({ page }, testInfo) => {
  test.slow();
  await seedMorphologyReviewTest();
  await signIn(page, E2E_USERS.scoreOnly);
  await page.goto('/test/' + E2E_IDS.scoreTest);
  const starting = page.waitForResponse(r => r.url().endsWith('/api/test-attempts/start'));
  await page.getByRole('button', { name: 'Start Test', exact: true }).click();
  const response = await starting;
  expect(response.ok()).toBe(true);
  expect(await response.text()).not.toMatch(
    /"(?:readingAlternatives|correctAnswerDisplay|acceptedAnswers|primaryFormPaths)"/
  );
  const inputs = page.getByRole('textbox');
  const checks = page.getByRole('button', { name: 'Check', exact: true });
  const firstEntry = page.getByRole('group', { name: 'Entry 1', exact: true });
  const caseField = firstEntry.getByRole('combobox', { name: 'Case' });
  const numberField = firstEntry.getByRole('combobox', { name: 'Number' });
  await caseField.selectOption('indeclinable');
  await expect(numberField).toBeDisabled();
  await expect(numberField).toHaveValue('indeclinable');
  await firstEntry.screenshot({ path: testInfo.outputPath('invariant-entry.png') });
  await caseField.selectOption('accusative');
  await expect(numberField).toBeEnabled();
  await numberField.selectOption('singular');
  await checks.first().click();
  for (const [index, values] of [['acc', 'sg'], ['1st decl.'], ['dative', 'sg'], ['acc', 'pl']].entries()) {
    for (const value of values) {
      await inputs.nth(index).fill(value);
      await checks.nth(index + 1).click();
    }
  }
  await expect(page.getByText(/accepted examples|correct answer:/i)).toHaveCount(0);
  await submitCurrentTest(page);
  await expect(page.getByText('8 / 10 points', { exact: true })).toBeVisible();
  await page.getByRole('link', { name: 'Review answers' }).click();
  for (const name of [/Exercise 1: Single field/, /Exercise 2: All readings/]) {
    const toggle = page.getByRole('button', { name });
    if ((await toggle.getAttribute('aria-expanded')) !== 'true') await toggle.click();
    const region = page.getByRole('region', { name });
    await expect(region).toContainText('accusative, singular');
    await expect(region).toContainText('nominative, singular');
    await expect(region).toContainText('indeclinable');
  }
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

test('teacher preview shows selected grammatical alternatives for one required reading', async ({ page }) => {
  await seedMorphologyReviewTest();
  await signIn(page, E2E_USERS.admin, '/admin');
  await page.goto(`/admin/tests/edit/${E2E_IDS.scoreTest}/versions/${E2E_IDS.scoreVersion}/edit`);
  await page.getByRole('button', { name: 'Edit Single field', exact: true }).click();
  await expect(page.getByText(/dropdown/i).first()).toBeVisible();
  await page.getByRole('button', { name: /Preview Sample Items/ }).click();
  await expect(page.getByText(/1 reading required/)).toBeVisible();
  const answer = page.getByText('Answer:', { exact: true }).locator('..');
  for (const reading of ['indeclinable', 'nom,s', 'acc,s']) await expect(answer).toContainText(reading);
});
