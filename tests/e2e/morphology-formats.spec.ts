import { expect, test } from '@playwright/test';
import { TEST_VERSIONS_COLLECTION, VOCABULARY_WORDS_COLLECTION } from '@/shared/constants/firestore';
import { getTestVersionSummaryFields } from '@/src/lib/tests/domain';
import { examples, formats, morphologyFixture } from '../helpers/morphologyExamples';
import { E2E_IDS, E2E_USERS, getE2EAdmin, seedAcceptanceData } from './fixtures/seed';
import { signIn, submitCurrentTest } from './fixtures/journeys';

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
    for (const [index, { expected, spelling }] of samples.entries()) {
      await expect(page.getByText(spelling, { exact: true })).toBeVisible();
      const parts = Object.values(expected);
      for (const answer of mode === 'single-field' ? [parts.join(', ')] : parts) {
        await page.getByRole('textbox').nth(index).fill(answer);
        await page.getByRole('button', { name: 'Check', exact: true }).nth(index).click();
      }
    }
    await submitCurrentTest(page);
    await expect(page.getByText(`${samples.length} / ${samples.length} points`, { exact: true })).toBeVisible();
  });
}
