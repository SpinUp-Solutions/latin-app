import { curriculumTools } from '@/src/lib/mcp/curriculum-tools.server';
import { FakeFirestore } from './helpers/testAttemptFirestore';
import { getPracticeCategoryMembershipId } from '@/src/lib/practice-categories/service';
import { z } from 'zod';

jest.mock('@/src/services/firebase-admin', () => ({ adminDb: {} }));

const actor = { uid: 'teacher', grantId: 'grant', client: 'claude' as const };
function run(db: FakeFirestore, name: string, args: unknown) {
  const tool = curriculumTools.find(tool => tool.name === name)!;
  return Promise.resolve().then(() => tool.run(args, { ...actor, db: db as never }));
}
const page = {
  id: 'p',
  items: [
    {
      id: 'q',
      type: 'multiple-choice',
      title: 'Question',
      data: {
        question: 'Translate amo',
        allowMultipleSelections: false,
        options: [
          { id: 'a', text: 'I love', isCorrect: true },
          { id: 'b', text: 'I see', isCorrect: false },
        ],
      },
    },
    { id: 'keep', type: 'text', content: 'Keep' },
  ],
};

it('registers model-readable schemas for each curriculum tool', () => {
  expect(curriculumTools).toHaveLength(20);
  for (const tool of curriculumTools)
    expect(z.toJSONSchema(tool.schema, { io: 'input', target: 'draft-7', unrepresentable: 'any' }).type).toBe('object');
});

it('creates an unpublished lesson and applies only explicit edits to its latest version', async () => {
  const db = new FakeFirestore();
  const created = (await run(db, 'create_lesson', {
    title: 'Original',
    type: 'normal',
    pages: [page, { id: 'other', items: [] }],
  })) as { id: string };
  const id = created.id;
  expect(db.read('lessons', id)).toMatchObject({ createdBy: 'teacher', isLive: false, version: 1 });
  await run(db, 'update_lesson', {
    lessonId: id,
    expectedVersion: 1,
    edits: [
      { action: 'edit_item', pageId: 'p', itemId: 'q', changes: { data: { question: 'New question' } } },
      { action: 'remove_item', pageId: 'p', itemId: 'keep' },
      { action: 'add_item', pageId: 'p', item: { id: 'new', type: 'text', content: 'New block' } },
    ],
  });
  expect(db.read('lessons', id)).toMatchObject({
    version: 2,
    pages: [
      {
        id: 'p',
        items: [
          { id: 'q', title: 'Question', data: { ...page.items[0].data, question: 'New question' } },
          { id: 'new', content: 'New block' },
        ],
      },
      { id: 'other', items: [] },
    ],
  });
  await expect(
    run(db, 'update_lesson', { lessonId: id, expectedVersion: 1, changes: { title: 'Stale' } })
  ).rejects.toMatchObject({ code: 'STALE_LESSON_VERSION' });
  expect(db.read('lessons', id)?.title).toBe('Original');
});

it('prevents identity, lifecycle, foreign collection and unsafe pool IDs from entering authored lessons', async () => {
  const db = new FakeFirestore();
  for (const fields of [
    { isLive: true },
    { createdBy: 'student' },
    { practiceCategoryIds: [] },
    { vocabulary_pool: 'nested/forbidden/path' },
    {
      pages: [
        {
          id: 'p',
          items: [{ id: 'i', type: 'text', data: { generatorConfig: { wordSource: 'pool', poolId: 'bad/path/id' } } }],
        },
      ],
    },
    { pages: [{ id: 'p', items: [{ id: 'i', type: 'text', data: { generatorConfig: { collection: 'users' } } }] }] },
  ])
    await expect(run(db, 'create_lesson', { type: 'normal', title: 'Test', ...fields })).rejects.toBeInstanceOf(
      z.ZodError
    );
  expect(db.writeLog).toEqual([]);
});

it('preserves unrelated path entries and blocks unpublished additions while allowing explicit removal', async () => {
  const db = new FakeFirestore();
  const base = { title: 'lesson', kind: 'lesson', type: 'normal' };
  db.seed('lessons', 'existing', { ...base, isLive: false });
  db.seed('lessons', 'published', { ...base, isLive: true });
  db.seed('lessons', 'draft', { ...base, isLive: false });
  db.seed('learningPaths', 'default', { revision: 3, unitIds: ['existing'], updatedAt: 'now', updatedBy: 'admin' });
  await expect(run(db, 'update_learning_path', { edits: [{ action: 'add', unitId: 'draft' }] })).rejects.toMatchObject({
    code: 'INELIGIBLE_LEARNING_UNIT',
  });
  expect(db.writeLog).toEqual([]);
  await expect(
    run(db, 'update_learning_path', { edits: [{ action: 'add', unitId: 'published', beforeUnitId: 'existing' }] })
  ).resolves.toEqual({ revision: 4, unitIds: ['published', 'existing'] });
  await expect(run(db, 'update_learning_path', { edits: [{ action: 'remove', unitId: 'existing' }] })).resolves.toEqual(
    { revision: 5, unitIds: ['published'] }
  );
  expect(db.read('lessons', 'existing')).toEqual({ ...base, isLive: false });
});

it('rejects a test masquerading as a practice lesson, and never offers category or tag archive controls', async () => {
  const db = new FakeFirestore();
  const fields = { createdBy: 'teacher', createdAt: 'now', updatedAt: 'now', updatedBy: 'teacher', status: 'active' };
  db.seed('practiceCategories', 'cat', {
    ...fields,
    lessonType: 'vocab',
    name: 'Authors',
    normalizedName: 'authors',
    tags: [],
    categoryOrder: 0,
  });
  db.seed('lessons', 'test', { kind: 'test', type: 'vocab' });
  await expect(run(db, 'add_lesson_to_category', { categoryId: 'cat', lessonId: 'test' })).rejects.toMatchObject({
    code: 'INELIGIBLE_LESSON',
  });
  for (const [name, args] of [
    ['update_category', { categoryId: 'cat', name: 'Changed' }],
    ['update_tag', { categoryId: 'cat', tagId: 'tag', name: 'Changed' }],
  ] as const) {
    await expect(run(db, name, { ...args, status: 'archived' })).rejects.toBeInstanceOf(z.ZodError);
  }
  expect(db.writeLog).toEqual([]);
});

it('retains existing membership tags omitted from a tag edit', async () => {
  const db = new FakeFirestore();
  const fields = { createdBy: 'teacher', createdAt: 'now', updatedAt: 'now', updatedBy: 'teacher', status: 'active' };
  const tags = ['one', 'two'].map((id, tagOrder) => ({ ...fields, id, name: id, normalizedName: id, tagOrder }));
  db.seed('practiceCategories', 'cat', {
    ...fields,
    lessonType: 'vocab',
    name: 'Authors',
    normalizedName: 'authors',
    tags,
    categoryOrder: 0,
  });
  db.seed('lessons', 'lesson', { kind: 'lesson', type: 'vocab' });
  const id = getPracticeCategoryMembershipId('cat', 'lesson');
  db.seed('practiceCategoryMemberships', id, {
    ...fields,
    categoryId: 'cat',
    lessonId: 'lesson',
    lessonOrder: 0,
    tagIds: ['one'],
  });
  await expect(
    run(db, 'set_lesson_tags', { categoryId: 'cat', lessonId: 'lesson', add: ['two'] })
  ).resolves.toMatchObject({ tagIds: ['one', 'two'] });
});

it('returns only authored lesson fields while preserving hidden fields during an unrelated edit', async () => {
  const db = new FakeFirestore();
  db.seed('lessons', 'lesson', {
    title: 'Listen',
    kind: 'lesson',
    type: 'listening',
    version: 7,
    pages: [
      {
        id: 'page',
        audioPath: 'private-path',
        items: [
          {
            id: 'item',
            type: 'listening-passage',
            audioPath: 'private-path',
            data: {
              latinText: 'amo',
              translation: 'I love',
              passageAudioPath: 'private-path',
              attempts: [{ email: 'private-email' }],
            },
          },
        ],
      },
    ],
  });
  const visible = await run(db, 'get_lesson', { lessonId: 'lesson' });
  expect(JSON.stringify(visible)).not.toContain('private');
  expect(visible).toMatchObject({ pages: [{ items: [{ data: { latinText: 'amo', translation: 'I love' } }] }] });
  await run(db, 'update_lesson', {
    lessonId: 'lesson',
    expectedVersion: 7,
    edits: [{ action: 'edit_item', pageId: 'page', itemId: 'item', changes: { title: 'Read aloud' } }],
  });
  expect(db.read('lessons', 'lesson')).toMatchObject({
    pages: [
      { audioPath: 'private-path', items: [{ title: 'Read aloud', data: { passageAudioPath: 'private-path' } }] },
    ],
  });
});

it('serializes competing lesson edits and rejects writes during content maintenance', async () => {
  const db = new FakeFirestore();
  db.seed('lessons', 'lesson', { type: 'normal', title: 'Original', pages: [], version: 4 });
  const attempts = await Promise.allSettled(
    ['First', 'Second'].map(title =>
      run(db, 'update_lesson', { lessonId: 'lesson', expectedVersion: 4, changes: { title } })
    )
  );
  expect(attempts.filter(result => result.status === 'fulfilled')).toHaveLength(1);
  expect(db.read('lessons', 'lesson')?.version).toBe(5);
  db.seed('content_sync_locks', 'prod-content-to-dev', { ownerId: 'another-operation' });
  await expect(
    run(db, 'update_lesson', { lessonId: 'lesson', expectedVersion: 5, changes: { title: 'Blocked' } })
  ).rejects.toMatchObject({ code: 'VOCABULARY_CONTENT_SYNC_IN_PROGRESS' });
  expect(db.read('lessons', 'lesson')?.version).toBe(5);
});

it('reorders more than 500 live lessons under the sync lock in bounded transactions', async () => {
  const db = new FakeFirestore();
  const ids = Array.from({ length: 503 }, (_, i) => 'lesson-' + i);
  ids.forEach((id, index) => db.seed('lessons', id, { type: 'vocab', isLive: true, liveOrder: index }));
  const reversed = ids.reverse();
  await expect(run(db, 'reorder_lessons', { orderedLessonIds: reversed.slice(1) })).rejects.toMatchObject({
    code: 'STALE_LESSON_ORDER',
  });
  expect(db.writeLog.filter(path => path.includes(':lessons/'))).toHaveLength(0);
  const transactions = db.transactionCallbackCount;
  await run(db, 'reorder_lessons', { orderedLessonIds: reversed });
  expect(db.transactionCallbackCount - transactions).toBe(5);
  expect(db.read('lessons', reversed[502])).toMatchObject({ liveOrder: 502, updatedBy: 'teacher' });
  expect(db.read('content_sync_locks', 'prod-content-to-dev')).toBeUndefined();
});

it('creates and edits categories, tags and memberships without replacing unrelated metadata', async () => {
  const db = new FakeFirestore();
  db.seed('lessons', 'lesson', { kind: 'lesson', type: 'vocab', title: 'Bellum' });
  const { id: categoryId } = (await run(db, 'create_category', {
    name: 'Authors',
    description: 'Original description',
    lessonType: 'vocab',
  })) as { id: string };
  const { id: tagId } = (await run(db, 'create_tag', { categoryId, name: 'Poets' })) as { id: string };
  await run(db, 'update_category', { categoryId, name: 'Writers' });
  await run(db, 'update_tag', { categoryId, tagId, name: 'Roman poets' });
  await run(db, 'add_lesson_to_category', { categoryId, lessonId: 'lesson' });
  await run(db, 'set_lesson_tags', { categoryId, lessonId: 'lesson', add: [tagId] });
  await expect(run(db, 'list_category_lessons', { categoryId })).resolves.toEqual([
    expect.objectContaining({ id: 'lesson', title: 'Bellum', tagIds: [tagId] }),
  ]);
  await run(db, 'remove_lesson_from_category', { categoryId, lessonId: 'lesson' });
  expect(db.read('practiceCategories', categoryId)).toMatchObject({
    name: 'Writers',
    description: 'Original description',
    tags: [{ id: tagId, name: 'Roman poets' }],
  });
  await expect(run(db, 'list_available_lessons_for_category', { categoryId })).resolves.toEqual([
    expect.objectContaining({ id: 'lesson' }),
  ]);
});

it('removes just the specified membership and compacts a large category across transactions', async () => {
  const db = new FakeFirestore();
  const audit = { createdAt: 'now', createdBy: 'teacher', updatedAt: 'now', updatedBy: 'teacher' };
  db.seed('practiceCategories', 'cat', {
    ...audit,
    name: 'Poets',
    normalizedName: 'poets',
    lessonType: 'vocab',
    status: 'active',
    tags: [],
    categoryOrder: 0,
  });
  const ids = Array.from({ length: 501 }, (_, i) => String(i).padStart(3, '0'));
  ids.forEach((id, index) =>
    db.seed('practiceCategoryMemberships', id, {
      ...audit,
      categoryId: 'cat',
      lessonId: id,
      lessonOrder: index,
      tagIds: [],
    })
  );
  await run(db, 'remove_lesson_from_category', { categoryId: 'cat', lessonId: ids[0] });
  expect(db.read('practiceCategoryMemberships', ids[0])).toBeUndefined();
  ids.slice(1).forEach((id, index) => expect(db.read('practiceCategoryMemberships', id)?.lessonOrder).toBe(index));
  expect(db.read('content_sync_locks', 'prod-content-to-dev')).toBeUndefined();
});

it('keeps private audio on retained vocabulary entries when editing their text', async () => {
  const db = new FakeFirestore();
  db.seed('lessons', 'lesson', {
    title: 'Nouns',
    type: 'vocab',
    version: 2,
    pages: [
      {
        id: 'p',
        items: [
          {
            id: 'item',
            type: 'vocabulary',
            vocabularyItems: [{ id: 'w', latin: 'bellum', english: 'war', audioPath: 'private-path' }],
          },
        ],
      },
    ],
  });
  await run(db, 'update_lesson', {
    lessonId: 'lesson',
    expectedVersion: 2,
    edits: [
      {
        action: 'edit_item',
        pageId: 'p',
        itemId: 'item',
        changes: { vocabularyItems: [{ id: 'w', latin: 'bellum', english: 'a war' }] },
      },
    ],
  });
  expect(db.read('lessons', 'lesson')).toMatchObject({
    pages: [{ items: [{ vocabularyItems: [{ id: 'w', english: 'a war', audioPath: 'private-path' }] }] }],
  });
});
