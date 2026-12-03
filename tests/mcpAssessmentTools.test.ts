import { VOCABULARY_POOL_COLLECTION } from '@/shared/constants/firestore';
import { CONTENT_SYNC_LOCK_ID } from '@/src/lib/vocabulary-pools/sync-lock.server';
import { assessmentTools } from '@/src/lib/mcp/assessment-tools.server';
import { FakeFirestore } from './helpers/testAttemptFirestore';

jest.mock('@/src/services/firebase-admin', () => jest.requireActual('./helpers/routeMocks'));
jest.mock('firebase-admin/firestore', () => ({ FieldPath: { documentId: () => '__name__' } }));

const test = { title: 'Chapter 1', passingPercentage: 80 };
const version = { name: 'A', pages: [] };
const scored = {
  name: 'Scored',
  pages: [
    {
      id: 'p1',
      items: [
        {
          id: 'q1',
          type: 'multiple-choice',
          maxPoints: 2,
          data: {
            question: 'Choose A',
            allowMultipleSelections: false,
            options: [
              { id: 'a', text: 'A', isCorrect: true },
              { id: 'b', text: 'B', isCorrect: false },
            ],
          },
        },
      ],
    },
  ],
};

const setup = () => {
  const db = new FakeFirestore();
  return {
    db,
    async call(name: string, input: unknown) {
      return assessmentTools
        .find(tool => tool.name === name)!
        .run(input, {
          db: db as never,
          uid: 'teacher',
          grantId: 'grant',
          client: 'claude',
        });
    },
  };
};

it('creates an inactive test and prevents stale concurrent replacements', async () => {
  const { db, call } = setup();
  const ids = (await call('create_test', { test, version })) as { testId: string; versionId: string };
  expect(db.read('lessons', ids.testId)).toMatchObject({ rotationVersions: [], createdBy: 'teacher' });
  expect(db.read('testVersionDrafts', ids.versionId)).toMatchObject({ testId: ids.testId });
  expect(db.readAll('testVersions')).toEqual([]);

  const { revision } = (await call('get_test_version', { versionId: ids.versionId })) as { revision: string };
  const writes = await Promise.allSettled(
    ['First', 'Second'].map(name => call('update_test_version', { ...ids, version: { ...version, name }, revision }))
  );
  expect(writes.filter(w => w.status === 'fulfilled')).toHaveLength(1);
  expect(writes).toContainEqual(
    expect.objectContaining({ reason: expect.objectContaining({ code: 'STALE_TEST_VERSION_DATA' }) })
  );
  expect(db.read('lessons', ids.testId)?.rotationVersions).toEqual([]);
});

it('creates hidden mocks and copies them into drafts once per request', async () => {
  const { db, call } = setup();
  const { testId } = (await call('create_test', { test, version })) as { testId: string };
  const { mockId, versionId } = (await call('create_mock_test', { mock: test, version: scored })) as {
    mockId: string;
    versionId: string;
  };
  expect(db.read('mockTests', mockId)).toMatchObject({ isLive: false, parent: { kind: 'standalone' } });
  const input = { mockId, testId, requestId: 'once' };
  const copied = (await call('duplicate_mock_into_test', input)) as { versionId: string };
  expect(await call('duplicate_mock_into_test', input)).toEqual(copied);
  expect(db.readAll('testVersions').map(v => v.id)).toEqual([versionId]);
  expect(db.read('testVersionDrafts', copied.versionId)).toMatchObject({ testId, totalPoints: 2 });
  expect(db.read('lessons', testId)?.rotationVersions).toEqual([]);
});

it('rejects unsafe IDs, forged lifecycle controls, and writes during the sync lock', async () => {
  const { db, call } = setup();
  const pages = [
    {
      id: 'p',
      items: [
        {
          id: 'e',
          type: 'generated-translation',
          data: {
            generatorConfig: { wordSource: 'pool', poolId: 'a/b/c' },
          },
        },
      ],
    },
  ];
  await expect(call('create_test', { test, version: { ...version, pages } })).rejects.toThrow();
  await expect(call('create_test_version', { testId: '__reserved__', version })).rejects.toThrow();
  await expect(call('create_test', { test: { ...test, rotationVersions: [] }, version })).rejects.toThrow();
  await expect(
    call('update_mock_test', { mockId: 'm', settingsRevision: '0'.repeat(64), changes: { isLive: true } })
  ).rejects.toThrow();
  expect(db.transactionCallbackCount).toBe(0);
  db.seed('content_sync_locks', CONTENT_SYNC_LOCK_ID, { ownerId: 'sync' });
  await expect(call('create_test', { test, version })).rejects.toMatchObject({
    code: 'VOCABULARY_CONTENT_SYNC_IN_PROGRESS',
  });
  expect(db.writeLog).toEqual([]);
});

it('reorders a large live scope in bounded transactions and converges after interruption', async () => {
  const { db, call } = setup();
  const ids = Array.from({ length: 530 }, (_, index) => `mock-${index}`);
  const timestamp = new Date().toISOString();
  ids.forEach((id, mockOrder) =>
    db.seed('mockTests', id, {
      id,
      versionId: `v-${id}`,
      parent: { kind: 'standalone' },
      title: id,
      description: '',
      passingPercentage: null,
      status: 'active',
      isLive: true,
      mockOrder,
      createdAt: timestamp,
      createdBy: 'teacher',
      updatedAt: timestamp,
      updatedBy: 'teacher',
    })
  );
  const runTransaction = db.runTransaction.bind(db);
  let largestBatch = 0;
  let completed = 0;
  db.runTransaction = async callback => {
    if (completed === 2) {
      completed++;
      throw new Error('Temporary interruption');
    }
    const before = db.writeLog.length;
    const value = await runTransaction(callback);
    largestBatch = Math.max(largestBatch, db.writeLog.length - before);
    completed++;
    return value;
  };
  const input = { mockIds: [...ids].reverse() };
  await expect(call('reorder_mock_tests', input)).rejects.toThrow('Temporary interruption');
  expect(new Set(db.readAll('mockTests').map(mock => mock.mockOrder)).size).toBe(ids.length);
  expect(await call('reorder_mock_tests', input)).toEqual(input.mockIds);
  expect(largestBatch).toBeLessThan(200);
  expect(input.mockIds.map(id => db.read('mockTests', id)?.mockOrder)).toEqual(ids.map((_, i) => i));
});

it('rejects missing and deletion-pending vocabulary references without creating a test', async () => {
  const { call, db } = setup();
  const input = { test, version: { ...version, vocabularyPoolId: 'pool' } };
  await expect(call('create_test', input)).rejects.toMatchObject({ code: 'VOCABULARY_POOL_NOT_FOUND' });
  db.seed(VOCABULARY_POOL_COLLECTION, 'pool', { _deletionPending: true });
  await expect(call('create_test', input)).rejects.toMatchObject({ code: 'VOCABULARY_POOL_PENDING' });
  expect(db.writeLog).toEqual([]);
});

it('keeps a newer settings edit when another caller uses an older revision', async () => {
  const { call, db } = setup();
  const { mockId } = (await call('create_mock_test', { mock: test, version: scored })) as { mockId: string };
  const { settingsRevision } = (await call('get_mock_test', { mockId })) as { settingsRevision: string };
  const input = { mockId, settingsRevision };
  await call('update_mock_test', { ...input, changes: { title: 'Edited title' } });
  await expect(call('update_mock_test', { ...input, changes: { title: 'Stale title' } })).rejects.toMatchObject({
    code: 'STALE_TEST_DATA',
  });
  expect(db.read('mockTests', mockId)?.title).toBe('Edited title');
});

it('keeps archive and unarchive behind the feedback admin UI', async () => {
  const { call } = setup();
  for (const action of ['archive', 'unarchive']) {
    await expect(call('set_feedback_state', { feedbackId: 'report', action })).rejects.toThrow();
  }
});
