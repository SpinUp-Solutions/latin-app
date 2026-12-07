import { expect, test } from '@playwright/test';
import { FieldValue } from 'firebase-admin/firestore';
import { E2E_USERS, getE2EAdmin, seedAcceptanceData } from './fixtures/seed';
import { signIn } from './fixtures/journeys';
import { feedbackBucket } from './fixtures/feedback';

test.beforeEach(() => seedAcceptanceData());

test('a legacy student can edit their profile and see it after reloading', async ({ page }) => {
  const student = E2E_USERS.scoreOnly;
  const profile = getE2EAdmin().db.collection('users').doc(student.uid);
  await profile.update({ role: FieldValue.delete(), dateOfBirth: '2001-01-15' });
  await signIn(page, student);
  await page.goto('/profile');
  await expect(page.getByLabel('First name')).toHaveValue(student.firstName);
  await expect(page.getByLabel('Role', { exact: true })).toHaveValue('Student');
  await page.getByLabel('Last name').fill('Updated');
  await page.getByRole('button', { name: 'Save Changes' }).click();
  await expect(page.getByText('Profile updated successfully!')).toBeVisible();
  await page.reload();
  await expect(page.getByLabel('Last name')).toHaveValue('Updated');
  expect((await profile.get()).get('role')).toBeUndefined();
});

for (const kind of ['normal', 'mock'] as const) {
  test(`creating a ${kind} test saves its version audio and opens the saved assessment`, async ({ page }) => {
    const mock = kind === 'mock';
    await signIn(page, E2E_USERS.admin, '/admin');
    await page.goto(mock ? '/admin/mock-tests/create' : '/admin/tests/create');
    await page.getByLabel('Test title').fill('Audio assessment');
    await page.getByLabel('Version name').fill('Audio version');
    const id = await page.getByLabel('Test ID', { exact: true }).inputValue();
    const addFill = page.getByRole('button', { name: 'Fill-in-Blank', exact: true });
    if (!(await addFill.isVisible())) await page.getByRole('button', { name: 'Add Page' }).click();
    await addFill.click();
    await page.getByRole('button', { name: 'Edit Fill in the Blanks' }).click();
    const file = { name: 'audio.mp3', mimeType: 'audio/mpeg', buffer: Buffer.from('audio fixture') };
    await page.locator('input[accept="audio/*"]').setInputFiles(file);
    await page.getByRole('button', { name: 'Upload', exact: true }).click();
    await expect(page.getByText('Audio file uploaded')).toBeVisible();
    if (mock) {
      // The local Storage emulator has no signing credentials. Exercise the browser's
      // authenticated signing request and new-tab navigation with a stand-in response.
      const signedUrl = new URL('/qa-signed-audio', page.url()).href;
      await page.context().route(signedUrl, route => route.fulfill({ contentType: 'text/plain', body: 'Audio file' }));
      await page.route('**/api/get-signed-audio-url', route => route.fulfill({ json: { signedUrl } }));
      const signing = page.waitForRequest('**/api/get-signed-audio-url');
      const opened = page.waitForEvent('popup');
      await page.getByRole('button', { name: /\.mp3$/ }).click();
      const request = await signing;
      expect(request.headers().authorization).toMatch(/^Bearer /);
      expect(request.postDataJSON().audioPath).toMatch(/\/content_audio\/[^/]+\.mp3$/);
      const tab = await opened;
      await expect(tab).toHaveURL(signedUrl);
      expect(await tab.evaluate(() => window.opener === null)).toBe(true);
      await tab.close();
    }
    await page.getByRole('button', { name: 'Save Changes', exact: true }).click();
    await page.getByRole('button', { name: 'Save Test', exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`/admin/${mock ? 'mock-tests' : 'tests/edit'}/${id}$`));

    const { db } = getE2EAdmin();
    const assessment = await db
      .collection(mock ? 'mockTests' : 'lessons')
      .doc(id)
      .get();
    const versionId = mock ? assessment.get('versionId') : assessment.get('rotationVersions')[0].versionId;
    const version = await db.collection('testVersions').doc(versionId).get();
    const audioPath = version.get('pages')[0].items[0].audioPath as string;
    const bucket = feedbackBucket();
    const objectPath = new URL(audioPath).pathname.slice(bucket.name.length + 2);
    expect(objectPath).toMatch(new RegExp(`^lessons/${versionId}/content_audio/`));
    const [bytes] = await bucket.file(objectPath).download();
    expect(bytes).toEqual(file.buffer);
    if (mock) {
      expect(assessment.get('isLive')).toBe(false);
      await page.reload();
      await expect(page.getByLabel('Student-facing title')).toHaveValue('Audio assessment');
      await page.getByRole('button', { name: 'Edit Fill in the Blanks' }).click();
      await page.getByRole('button', { name: 'Remove audio' }).click();
      await page.locator('input[accept="audio/*"]').setInputFiles({ ...file, buffer: Buffer.from('new recording') });
      await page.getByRole('button', { name: 'Upload', exact: true }).click();
      await expect(page.getByText('Audio file uploaded')).toBeVisible();
      await page.getByRole('button', { name: 'Save Changes', exact: true }).click();
      await page.getByRole('button', { name: 'Save Test', exact: true }).click();
      await expect.poll(async () => (await version.ref.get()).get('pages')[0].items[0].audioPath).not.toBe(audioPath);
      expect((await bucket.file(objectPath).download())[0]).toEqual(file.buffer);
    }
  });
}
