import { expect, test, type Page } from '@playwright/test';
import { TEST_VERSIONS_COLLECTION, VOCABULARY_WORDS_COLLECTION } from '@/shared/constants/firestore';
import { getTestVersionSummaryFields } from '@/src/lib/tests/domain';
import { examples, formats, morphologyFixture } from '../helpers/morphologyExamples';
import { E2E_IDS, E2E_USERS, getE2EAdmin, seedAcceptanceData } from './fixtures/seed';
import { answerSaveStatus, signIn, submitCurrentTest } from './fixtures/journeys';

for (const mode of formats) {
  test(`students can identify every paradigm and verb form in ${mode}`, async ({ page }) => {
    test.slow();
    await seedAcceptanceData();
    const { db } = getE2EAdmin();
    const samples = examples.map(example => morphologyFixture(example, mode));
    const batch = db.batch();
    for (const { word } of samples) batch.set(db.collection(VOCABULARY_WORDS_COLLECTION).doc(word.id), word.data);
    const pages = [{ id: 'morphology', items: samples.map(({ exercise }) => ({ ...exercise, maxPoints: 1 })) }];
    batch.update(db.collection(TEST_VERSIONS_COLLECTION).doc(E2E_IDS.scoreVersion), {
      pages,
      ...getTestVersionSummaryFields(pages),
    });
    await batch.commit();
    await signIn(page, E2E_USERS.scoreOnly);
    await page.goto('/test/' + E2E_IDS.scoreTest);
    await page.getByRole('button', { name: 'Start Test', exact: true }).click();
    await expect(page.getByRole('textbox')).toHaveCount(0);
    for (const [index, { expected, spelling }] of samples.entries()) {
      await expect(page.getByText(spelling, { exact: true })).toBeVisible();
      if (mode === 'single-field') {
        const entry = page.getByRole('group', { name: 'Entry 1', exact: true }).nth(index);
        if (spelling === 'rosā') {
          // A narrow exercise column on a wide screen must not squeeze four selectors onto one line.
          const declension = entry.getByRole('combobox', { name: 'Declension' });
          await declension.press('i');
          await expect(entry.getByRole('combobox', { name: 'Case' })).toBeDisabled();
          await expect(entry.getByRole('combobox', { name: 'Gender' })).toBeVisible();
          await entry.evaluate(el => (el.style.maxWidth = '300px'));
          for (const select of await entry.getByRole('combobox').all()) {
            await expect(select).toBeVisible();
            expect(await select.evaluate(el => el.clientWidth)).toBeGreaterThan(150);
          }
          await declension.selectOption('1');
          await expect(entry.getByRole('combobox', { name: 'Case' })).toBeEnabled();
          await entry.evaluate(el => el.style.removeProperty('max-width'));
        }
        for (const [field, part] of Object.entries(expected)) {
          await entry
            .getByRole('combobox', { name: field.replace('_', ' '), exact: false })
            .selectOption(part === '1st' ? 'first' : part);
        }
        await page.getByRole('button', { name: 'Check', exact: true }).nth(index).click();
      } else {
        for (const [field, part] of Object.entries(expected)) {
          const select = page.getByRole('combobox').nth(index);
          await expect(select).toHaveAccessibleName(new RegExp(`^${field.replace('_', ' ')}$`, 'i'));
          await select.selectOption(part === '1st' ? 'first' : part);
          await page.getByRole('button', { name: 'Check', exact: true }).nth(index).click();
        }
      }
    }
    await submitCurrentTest(page);
    await expect(page.getByText(`${samples.length} / ${samples.length} points`, { exact: true })).toBeVisible();
  });
}

async function startRosae(page: Page, mode: (typeof formats)[number]) {
  await seedAcceptanceData();
  const noun = examples.find(example => example[0] === 'noun')!;
  const { word, exercise } = morphologyFixture(noun, mode);
  const paradigm = exercise.data.paradigmConfigs['noun-declension']!;
  paradigm.steps = ['case', 'number'];
  paradigm.formSelection!.selectedCellPaths = ['genitive.singular', 'nominative.plural'];
  const pages = [{ id: 'section', items: [{ ...exercise, maxPoints: 2 }] }];
  const { db } = getE2EAdmin();
  const batch = db.batch();
  batch.set(db.collection(VOCABULARY_WORDS_COLLECTION).doc(word.id), {
    ...word.data,
    word: 'rosa',
    declension_table: { genitive: { singular: ['rosae'] }, nominative: { plural: ['rosae'] } },
  });
  batch.update(db.collection(TEST_VERSIONS_COLLECTION).doc(E2E_IDS.scoreVersion), {
    pages,
    ...getTestVersionSummaryFields(pages),
  });
  await batch.commit();
  await signIn(page, E2E_USERS.scoreOnly);
  await page.goto('/test/' + E2E_IDS.scoreTest);
  await page.getByRole('button', { name: 'Start Test', exact: true }).click();
}

async function openRosaeReview(page: Page) {
  await page.getByRole('link', { name: 'Review answers' }).click();
  const toggle = page.getByRole('button', { name: /Exercise 1: noun/i });
  if ((await toggle.getAttribute('aria-expanded')) !== 'true') await toggle.click();
}

test('submitted step-by-step review explains why genitive plural was rejected for rosae', async ({
  page,
}, testInfo) => {
  await startRosae(page, 'step-by-step');
  const check = page.getByRole('button', { name: 'Check', exact: true });
  await page.getByRole('combobox', { name: 'Case' }).selectOption('genitive');
  await check.click();
  await page.getByRole('combobox', { name: 'Number' }).selectOption('plural');
  await check.click();
  await submitCurrentTest(page);
  await expect(page.getByText('1 / 2 points', { exact: true })).toBeVisible();
  await openRosaeReview(page);
  const number = page.getByText('rosa — number', { exact: true }).locator('..');
  await expect(number).toContainText('Incorrect');
  const accepted = number.getByText('Accepted answers:', { exact: true }).locator('..');
  await expect(accepted).toContainText('singular');
  await expect(accepted).not.toContainText('plural');
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export PDF' }).click();
  await (await download).saveAs(testInfo.outputPath('rosae.pdf'));
});

test('Require All carries the student’s own dropdown order into the next step and review', async ({ page }) => {
  await startRosae(page, 'require-all');
  const fields = page.getByRole('combobox');
  await expect(fields).toHaveCount(1);
  await expect(page.getByText(/readings? required|answers? required|semicolons/i)).toHaveCount(0);
  const check = page.getByRole('button', { name: 'Check', exact: true });
  await fields.first().selectOption('nominative');
  await expect(check).toBeEnabled();
  await page.getByRole('button', { name: 'Add entry' }).click();
  await fields.nth(1).selectOption('genitive');
  await check.press('Enter');
  await expect(fields.first()).toBeFocused();
  await expect(page.getByRole('group', { name: 'Entry 1' })).toContainText('Case: Nominative');
  await expect(page.getByRole('group', { name: 'Entry 2' })).toContainText('Case: Genitive');
  await fields.first().selectOption('plural');
  await fields.nth(1).selectOption('plural');
  await page.getByRole('button', { name: 'Clear entry 1' }).click();
  await expect(fields.first()).toHaveValue('');
  await expect(fields.nth(1)).toHaveValue('plural');
  await expect(page.getByRole('group', { name: 'Entry 2' })).toContainText('Case: Genitive');
  await fields.first().selectOption('plural');
  await expect(page.getByText(/Duplicate entries/)).toHaveCount(0);
  await check.click();
  await expect(answerSaveStatus(page)).toContainText('Answers saved.');
  await page.reload();
  await page.getByRole('button', { name: /Continue Test/, exact: true }).click();
  await page.getByRole('button', { name: 'Review section', exact: true }).click();
  const review = page.getByTestId('section-answer-review');
  await expect(review.getByRole('combobox')).toHaveCount(4);
  const numbers = review.getByRole('group', { name: 'Identify Number' });
  await expect(numbers.getByRole('group', { name: 'Entry 2' })).toContainText('Case: Genitive');
  await numbers.getByRole('combobox').nth(1).selectOption('singular');
  await numbers.getByRole('button', { name: 'Clear entry 1' }).click();
  await expect(numbers.getByRole('combobox').nth(1)).toHaveValue('singular');
  await numbers.getByRole('combobox').first().selectOption('plural');
  await submitCurrentTest(page);
  await expect(page.getByText('2 / 2 points', { exact: true })).toBeVisible();
  await openRosaeReview(page);
  await expect(page.getByText('Nominative; Genitive', { exact: true })).toBeVisible();
  await expect(page.getByText('Plural; Singular', { exact: true })).toBeVisible();
});

test('a cleared number stays blank after reload and earns three quarters in Require All', async ({
  page,
}, testInfo) => {
  await startRosae(page, 'require-all');
  const fields = page.getByRole('combobox');
  const check = page.getByRole('button', { name: 'Check', exact: true });
  await fields.first().selectOption('genitive');
  await page.getByRole('button', { name: 'Add entry' }).click();
  await fields.nth(1).selectOption('nominative');
  await check.press('Enter');
  await expect(fields.first()).toBeFocused();
  await fields.first().selectOption('singular');
  await fields.nth(1).selectOption('plural');
  await page.getByRole('button', { name: 'Clear entry 1' }).click();
  await expect(fields.first()).toBeFocused();
  await check.click();
  await expect(answerSaveStatus(page)).toContainText('Answers saved.');
  await page.reload();
  await page.getByRole('button', { name: 'Continue Test', exact: true }).click();
  await page.getByRole('button', { name: 'Review section', exact: true }).click();
  const numbers = page.getByTestId('section-answer-review').getByRole('group', { name: 'Identify Number' });
  await expect(numbers.getByRole('combobox').first()).toHaveValue('');
  await expect(numbers.getByRole('combobox').nth(1)).toHaveValue('plural');
  await expect(numbers.getByRole('group', { name: 'Entry 2' })).toContainText('Case: Nominative');
  await submitCurrentTest(page);
  await expect(page.getByText('1.5 / 2 points', { exact: true })).toBeVisible();
  await openRosaeReview(page);
  await expect(page.getByText('—; plural (1 of 2 answers)', { exact: true })).toBeVisible();
  await expect(page.getByText('Singular; Plural', { exact: true })).toBeVisible();
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export PDF' }).click();
  await (await download).saveAs(testInfo.outputPath('cleared.pdf'));
});

test('two readings survive test resume and can be edited in section review', async ({ page }, testInfo) => {
  await startRosae(page, 'single-field');
  await expect(page.getByText('Add an entry for each answer.')).toBeVisible();
  await expect(page.getByText(/readings? required/)).toHaveCount(0);
  const fields = page.getByRole('combobox');
  await fields.nth(0).selectOption('genitive');
  await fields.nth(1).selectOption('singular');
  await page.getByRole('button', { name: /add entry/i }).click();
  await fields.nth(2).selectOption('nominative');
  await fields.nth(3).selectOption('singular');
  await page.getByRole('button', { name: 'Check', exact: true }).click();
  await expect(answerSaveStatus(page)).toContainText('Answers saved.');
  await page.reload();
  await page.getByRole('button', { name: /Continue Test/, exact: true }).click();
  await page.getByRole('button', { name: 'Review section', exact: true }).click();
  const review = page
    .getByTestId('section-answer-review')
    .getByRole('group', { name: 'Identify Case, Number', exact: true });
  const restored = review.getByRole('combobox');
  await expect(review).toHaveAccessibleDescription('Add an entry for each answer.');
  await expect(restored.nth(0)).toHaveValue('genitive');
  await expect(restored.nth(2)).toHaveValue('nominative');
  await restored.nth(3).selectOption('plural');
  await review.screenshot({ path: testInfo.outputPath('entries.png') });
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(restored.nth(3)).toHaveValue('plural');
  expect(await review.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
  await submitCurrentTest(page);
  await expect(page.getByText('2 / 2 points', { exact: true })).toBeVisible();
});

for (const scenario of [
  { title: 'one complete reading', cases: ['genitive'], numbers: ['singular'], points: 1 },
  {
    title: 'a third case only',
    cases: ['genitive', 'nominative', 'ablative'],
    numbers: ['singular', 'plural'],
    points: 1,
  },
  {
    title: 'an extra answer on both steps',
    cases: ['genitive', 'nominative', 'ablative'],
    numbers: ['singular', 'plural', 'singular'],
    points: 0,
  },
]) {
  test(`Require All scores ${scenario.title} for rosae`, async ({ page }) => {
    await startRosae(page, 'require-all');
    const fields = page.getByRole('combobox');
    const check = page.getByRole('button', { name: 'Check', exact: true });
    await expect(page.getByText(/Extra answers score zero/)).toBeVisible();
    for (const [index, value] of scenario.cases.entries()) {
      if (index) await page.getByRole('button', { name: 'Add entry' }).click();
      await fields.nth(index).selectOption(value);
    }
    await check.click();
    await expect(fields.first()).toBeFocused();
    for (const [index, value] of scenario.numbers.entries()) await fields.nth(index).selectOption(value);
    await check.click();
    await submitCurrentTest(page);
    await expect(page.getByText(`${scenario.points} / 2 points`, { exact: true })).toBeVisible();
    await openRosaeReview(page);
    for (const [step, values] of [
      ['case', scenario.cases],
      ['number', scenario.numbers],
    ] as const) {
      const row = page.getByText('rosa — ' + step, { exact: true }).locator('..');
      if (values.length > 2) {
        await expect(row).toContainText('too many answers');
        await expect(row).toContainText('0 / 1 points');
      } else if (values.length === 1) {
        await expect(row).toContainText('Partly correct');
        await expect(row).toContainText('0.5 / 1 points');
      } else {
        await expect(row).toContainText('1 / 1 points');
      }
    }
  });
}
