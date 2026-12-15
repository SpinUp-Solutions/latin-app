import { expect, test, type Locator } from '@playwright/test';
import { signIn } from './fixtures/journeys';
import { E2E_IDS, E2E_USERS, seedAcceptanceData } from './fixtures/seed';

// Next's App Router re-renders on pushState. A guard that subscribes again
// on each render can freeze the tab without ever throwing a page error.
async function checkEdits(field: Locator, title: string) {
  const historyLength = () => field.page().evaluate(() => history.length);
  await expect(field).toBeEditable();
  const before = await historyLength();
  await field.fill(title);
  await expect.poll(historyLength).toBe(before + 1);
  await field.pressSequentially(' revised');
  await expect(field).toHaveValue(title + ' revised');
  expect(await historyLength()).toBe(before + 1);
}

test('lesson create and edit stay responsive with one Back guard per draft', async ({ page }) => {
  await seedAcceptanceData();
  await signIn(page, E2E_USERS.admin, '/admin');
  await page.goto('/admin/lessons/create');
  const title = page.getByPlaceholder('Enter lesson title...');
  await checkEdits(title, 'Noun forms');
  await page.getByRole('button', { name: 'Save Lesson', exact: true }).click();
  await expect(page).toHaveURL(/\/admin\/lessons\/edit\/[^/]+$/);
  await expect(title).toHaveValue('Noun forms revised');
  await checkEdits(title, 'Noun and verb forms');
});

test('test and mock editors stay responsive with one Back guard per draft', async ({ page }) => {
  await seedAcceptanceData();
  await signIn(page, E2E_USERS.admin, '/admin');
  for (const path of [
    '/admin/tests/create',
    `/admin/tests/edit/${E2E_IDS.scoreTest}/versions/create`,
    `/admin/tests/edit/${E2E_IDS.scoreTest}/versions/${E2E_IDS.scoreVersion}/edit`,
    '/admin/mock-tests/create',
    `/admin/mock-tests/${E2E_IDS.nudgeMock}`,
  ]) {
    await test.step(path, async () => {
      await page.goto(path);
      await checkEdits(page.getByLabel('Version name'), 'Grammar');
    });
  }
});
