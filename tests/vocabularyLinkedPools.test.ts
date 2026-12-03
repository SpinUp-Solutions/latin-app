/* eslint-disable @typescript-eslint/no-explicit-any -- In-memory Firestore test adapter. */
jest.mock('firebase-admin/firestore', () => ({
  Timestamp: class Timestamp {},
  FieldPath: { documentId: () => '__name__' },
  FieldValue: { serverTimestamp: () => new Date() },
}));
import { executeTeacherTool } from '@/src/lib/mcp/audit.server';
import { MCP_AUDIT_LOG_COLLECTION } from '@/shared/constants/firestore';
import { vocabularyTools } from '@/src/lib/mcp/vocabulary-tools.server';
const structuredClone = <T>(value: T): T => {
  if (value instanceof Date) return new Date(value.getTime()) as T;
  if (Array.isArray(value)) return value.map(structuredClone) as T;
  if (value && typeof value === 'object')
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, structuredClone(v)])) as T;
  return value;
};
import type { NextRequest } from 'next/server';
jest.mock('next/server', () => ({
  NextResponse: {
    json: (body: unknown, init?: { status?: number }) => ({ status: init?.status ?? 200, json: async () => body }),
  },
}));
import { VOCABULARY_POOL_COLLECTION, VOCABULARY_WORDS_COLLECTION } from '@/shared/constants/firestore';
import { createVocabularyPoolFromPoolsRequestSchema } from '@/shared/types/vocabulary/pool-requests';
import {
  createLinkedVocabularyPool,
  resolveVocabularyPool,
  updateLinkedPoolMembership,
} from '@/src/lib/vocabulary-pools/linked-pools.server';
import { vocabularyPoolContentFingerprint } from '@/src/lib/vocabulary-pools/deletion.server';
import { CONTENT_SYNC_LOCK_COLLECTION, CONTENT_SYNC_LOCK_ID } from '@/src/lib/vocabulary-pools/sync-lock.server';
import { getReadableVocabularyPool } from '@/src/lib/vocabulary-pools/archive.server';
import { projectVocabularyPoolUsages } from '@/src/lib/vocabulary-pools/usage.server';

type Data = Record<string, any>;
class MemoryDb {
  docs = new Map<string, Data>();
  writes: number[] = [];
  queryReads: Array<{ collection: string; limit: number; count: number }> = [];
  failAfterPublication = false;
  private autoId = 0;
  collection(name: string) {
    const query = (
      filters: Array<[string, string, unknown]> = [],
      maximum = Infinity,
      orderField = '__name__',
      direction = 'asc',
      cursor?: { id: string; data: () => Data },
      fields?: string[]
    ): any => ({
      doc: (id = 'auto-' + ++this.autoId) => this.ref(`${name}/${id}`),
      where: (field: string, op: string, value: unknown) =>
        query([...filters, [field, op, value]], maximum, orderField, direction, cursor, fields),
      orderBy: (field: string, order = 'asc') => query(filters, maximum, field, order, cursor, fields),
      startAfter: (snapshot: { id: string; data: () => Data }) =>
        query(filters, maximum, orderField, direction, snapshot, fields),
      select: (...selected: string[]) => query(filters, maximum, orderField, direction, cursor, selected),
      limit: (n: number) => query(filters, n, orderField, direction, cursor, fields),
      get: async () => {
        const orderValue = (snapshot: { id: string; data: () => Data }) =>
          orderField === '__name__'
            ? snapshot.id
            : orderField.split('.').reduce((value, key) => value?.[key], snapshot.data());
        const compare = (left: { id: string; data: () => Data }, right: { id: string; data: () => Data }) => {
          const a = orderValue(left);
          const b = orderValue(right);
          return (direction === 'asc' ? 1 : -1) * (a < b ? -1 : a > b ? 1 : 0);
        };
        const docs = [...this.docs.keys()]
          .filter(path => path.startsWith(`${name}/`) && path.split('/').length === name.split('/').length + 1)
          .map(path => this.snapshot(path))
          .filter(snapshot =>
            filters.every(([field, op, value]) => {
              const actual =
                field === '__name__'
                  ? snapshot.id
                  : field.split('.').reduce((value, key) => value?.[key], snapshot.data());
              if (op === 'array-contains') return actual?.includes(value);
              if (op === 'in') return Array.isArray(value) && value.includes(actual);
              return actual === value;
            })
          )
          .sort(compare)
          .filter(snapshot => !cursor || compare(snapshot, cursor) > 0)
          .slice(0, maximum)
          .map(snapshot => ({
            ...snapshot,
            data: () =>
              fields
                ? Object.fromEntries(Object.entries(snapshot.data()).filter(([field]) => fields.includes(field)))
                : snapshot.data(),
          }));
        this.queryReads.push({ collection: name, limit: maximum, count: docs.length });
        return { docs, empty: docs.length === 0, size: docs.length };
      },
      count: () => ({
        get: async () => {
          const snapshot = await query(filters).get();
          return { data: () => ({ count: snapshot.size }) };
        },
      }),
    });
    return query();
  }
  ref(path: string): any {
    const parent = path.split('/').slice(0, -1);
    return {
      path,
      id: path.split('/').at(-1),
      parent: { path: parent.join('/'), id: parent.at(-1) },
      get: async () => this.snapshot(path),
      collection: (name: string) => this.collection(path + '/' + name),
      create: async (data: Data) => {
        if (this.docs.has(path)) throw new Error('Already exists');
        this.docs.set(path, data);
      },
      update: async (data: Data) => {
        this.docs.set(path, { ...this.docs.get(path), ...data });
      },
    };
  }
  snapshot(path: string): any {
    const data = this.docs.get(path);
    return {
      id: path.split('/').at(-1),
      ref: this.ref(path),
      exists: data !== undefined,
      data: () => (data === undefined ? undefined : structuredClone(data)),
    };
  }
  async getAll(...refs: any[]) {
    return refs.map(ref => this.snapshot(ref.path));
  }
  async runTransaction(callback: (transaction: any) => Promise<any>) {
    const pending: Array<() => void> = [];
    const read = () => {
      if (pending.length) throw new Error('Read after write');
    };
    const transaction = {
      get: async (ref: any) => {
        read();
        return ref.path ? this.snapshot(ref.path) : ref.get();
      },
      getAll: async (...refs: any[]) => {
        read();
        return this.getAll(...refs);
      },
      create: (ref: any, data: Data) =>
        pending.push(() => {
          if (this.docs.has(ref.path)) throw new Error('Already exists');
          this.docs.set(ref.path, structuredClone(data));
        }),
      set: (ref: any, data: Data) => pending.push(() => this.docs.set(ref.path, structuredClone(data))),
      delete: (ref: any) => pending.push(() => this.docs.delete(ref.path)),
      update: (ref: any, data: Data) =>
        pending.push(() => {
          const current = structuredClone(this.docs.get(ref.path)!);
          for (const [key, value] of Object.entries(data)) {
            const parts = key.split('.');
            let target = current;
            for (const part of parts.slice(0, -1)) target = target[part] ??= {};
            target[parts.at(-1)!] = value;
          }
          this.docs.set(ref.path, current);
        }),
    };
    const result = await callback(transaction);
    expect(pending.length).toBeLessThanOrEqual(200);
    this.writes.push(pending.length);
    pending.forEach(write => write());
    if (this.failAfterPublication && [...this.docs.keys()].some(path => path.startsWith('vocabulary_pools/linked-'))) {
      this.failAfterPublication = false;
      throw new Error('Response lost');
    }
    return result;
  }
}
let mockDb: MemoryDb;
let mockAuthorized = true;
jest.mock('@/src/services/firebase-admin', () => ({
  get adminDb() {
    return mockDb;
  },
}));
jest.mock('@/src/lib/verifyAdminAccess', () => {
  const { AdminAccessError } = jest.requireActual('@/src/lib/admin-access-error');
  return {
    AdminAccessError,
    verifyAdminAccess: async () => {
      if (!mockAuthorized) throw new AdminAccessError('Unauthorized', 401, 'UNAUTHORIZED');
      return { uid: 'admin' };
    },
  };
});
import { POST as createRoute } from '@/src/app/api/admin/vocabulary-pools/from-pools/route';
import { GET as getPool, PUT as updateRoute } from '@/src/app/api/admin/vocabulary-pools/[poolId]/route';
import { POST as prepareDeletion } from '@/src/app/api/admin/vocabulary-pools/[poolId]/deletion-challenge/route';
import { GET as listPools } from '@/src/app/api/admin/vocabulary-pools/route';
const request = (method: string, body: unknown) => ({ method, json: async () => body }) as NextRequest;
const params = (poolId: string) => ({ params: Promise.resolve({ poolId }) });
const poolPath = (id: string) => `${VOCABULARY_POOL_COLLECTION}/${id}`;
function seed(id: string, words: string[], sources?: string[]) {
  mockDb.docs.set(poolPath(id), {
    name: id,
    description: id,
    wordDocIds: words,
    ...(sources ? { sourcePoolIds: sources } : {}),
    metadata: {
      wordCount: words.length,
      createdAt: new Date(),
      updatedAt: new Date(),
      createdBy: 'admin',
      updatedBy: 'admin',
      difficulty: 'beginner',
      tags: [],
      isActive: true,
    },
  });
  words.forEach(id => mockDb.docs.set(`${VOCABULARY_WORDS_COLLECTION}/${id}`, { word: id }));
}
const input = (extra: Data = {}) =>
  createVocabularyPoolFromPoolsRequestSchema.parse({
    name: 'Lesson 5',
    description: 'Review',
    sourcePoolIds: ['lesson-3'],
    wordDocIds: ['own'],
    requestId: 'request',
    ...extra,
  });
const create = (extra: Data = {}) => createLinkedVocabularyPool(mockDb as never, 'admin', input(extra));
const read = (id: string) => resolveVocabularyPool(mockDb as never, id, mockDb.docs.get(poolPath(id))!);
beforeEach(() => {
  mockDb = new MemoryDb();
  mockAuthorized = true;
  seed('lesson-3', ['a', 'b']);
  mockDb.docs.set(`${VOCABULARY_WORDS_COLLECTION}/own`, { word: 'own' });
});

test('create endpoint defaults to live links; source edits update nested pools, preserving overlap and direct words', async () => {
  const response = await createRoute(request('POST', input()));
  expect(response.status).toBe(201);
  const {
    data: { pool },
  } = await response.json();
  expect(pool._copyRequest).toBeUndefined();
  expect(pool.wordDocIds).toEqual(['a', 'b', 'own']);
  expect(mockDb.docs.get(poolPath(pool.id))?.wordDocIds).toEqual(['own']);
  seed('overlap', ['b']);
  const nested = await create({ sourcePoolIds: [pool.id, 'overlap'], wordDocIds: [], requestId: 'nested' });
  mockDb.docs.set(`${VOCABULARY_WORDS_COLLECTION}/c`, { word: 'c' });
  const updated = await updateRoute(request('PUT', { wordDocIds: ['c'] }), params('lesson-3'));
  expect(updated.status).toBe(200);
  expect((await read(pool.id)).wordDocIds).toEqual(['c', 'own']);
  expect((await read(nested.id)).wordDocIds).toEqual(['c', 'own', 'b']);
  expect((await getReadableVocabularyPool(mockDb as never, nested.id))?.data.metadata.wordCount).toBe(3);
});

test('update endpoint persists metadata.isActive changes', async () => {
  seed('inactive-copy', ['a']);
  mockDb.docs.get(poolPath('inactive-copy'))!.metadata.isActive = false;

  const activate = await updateRoute(request('PUT', { isActive: true }), params('inactive-copy'));
  expect(activate.status).toBe(200);
  expect((await activate.json()).data.pool.metadata.isActive).toBe(true);
  expect(mockDb.docs.get(poolPath('inactive-copy'))?.metadata.isActive).toBe(true);

  const deactivate = await updateRoute(request('PUT', { isActive: false }), params('inactive-copy'));
  expect(deactivate.status).toBe(200);
  expect((await deactivate.json()).data.pool.metadata.isActive).toBe(false);
  expect(mockDb.docs.get(poolPath('inactive-copy'))?.metadata.isActive).toBe(false);
});

test('individual inherited removals are rejected', async () => {
  const pool = await create();
  const replacement = await updateRoute(request('PUT', { wordDocIds: ['own'] }), params(pool.id));
  expect(replacement.status).toBe(409);
  expect((await replacement.json()).code).toBe('VOCABULARY_POOL_INHERITED_WORD');
  expect((await read(pool.id)).wordDocIds).toEqual(['a', 'b', 'own']);
});

test('editing direct words and unlinking a whole source preserves explicit overlapping words', async () => {
  const pool = await create({ wordDocIds: ['a', 'own'] });
  await updateLinkedPoolMembership(mockDb as never, pool.id, {}, { directWordDocIds: ['a'], sourcePoolIds: [] });
  expect((await read(pool.id)).wordDocIds).toEqual(['a']);
});

test.each([false, true])(
  'unlink survives a fresh GET and releases the source for deletion (keep another source: %s)',
  async keepAnotherSource => {
    seed('other-source', ['other']);
    const remainingSources = keepAnotherSource ? ['other-source'] : [];
    const pool = await create({ sourcePoolIds: ['lesson-3', ...remainingSources], wordDocIds: ['a', 'own'] });
    expect((await prepareDeletion(request('POST', {}), params('lesson-3'))).status).toBe(409);

    const response = await updateRoute(
      request('PUT', { directWordDocIds: ['a', 'own'], sourcePoolIds: remainingSources }),
      params(pool.id)
    );
    expect(response.status).toBe(200);
    expect((await response.json()).data.pool.sourcePoolIds).toEqual(remainingSources);
    expect(mockDb.docs.get(poolPath(pool.id))?.sourcePoolIds).toEqual(remainingSources);

    const reloaded = await getPool(request('GET', undefined), params(pool.id));
    expect(reloaded.status).toBe(200);
    const body = await reloaded.json();
    expect(body.data.pool.sourcePoolIds).toEqual(remainingSources);
    const expectedWords = keepAnotherSource ? ['other', 'a', 'own'] : ['a', 'own'];
    expect(body.data.pool.wordDocIds).toEqual(expectedWords);
    expect(body.data.pool.words.map((word: { id: string }) => word.id)).toEqual(expectedWords);
    expect(body.data.actualWordCount).toBe(expectedWords.length);

    const deletion = await prepareDeletion(request('POST', {}), params('lesson-3'));
    expect(deletion.status).toBe(200);
    expect((await deletion.json()).data.usages).toEqual([]);
    if (keepAnotherSource)
      expect((await prepareDeletion(request('POST', {}), params('other-source'))).status).toBe(409);
  }
);

test('GET reports dangling word IDs without repairing membership from a stale read', async () => {
  seed('dangling', ['a', 'gone', 'b']);
  mockDb.docs.delete(`${VOCABULARY_WORDS_COLLECTION}/gone`);

  const response = await getPool(request('GET', undefined), params('dangling'));

  expect(response.status).toBe(200);
  const { data } = await response.json();
  expect(data.missingWordIds).toEqual(['gone']);
  expect(data.pool.words.map((word: { id: string }) => word.id)).toEqual(['a', 'b']);
  expect(data.actualWordCount).toBe(2);
  expect(mockDb.docs.get(poolPath('dangling'))?.wordDocIds).toEqual(['a', 'gone', 'b']);
  expect(mockDb.writes).toEqual([]);
});

test('source changes cannot introduce indirect cycles', async () => {
  const pool = await create();
  const response = await updateRoute(request('PUT', { sourcePoolIds: [pool.id] }), params('lesson-3'));
  expect(response.status).toBe(409);
  expect((await response.json()).code).toBe('VOCABULARY_POOL_LINK_CYCLE');
  expect(mockDb.docs.get(poolPath('lesson-3'))?.sourcePoolIds).toBeUndefined();
});

test.each(['missing', 'deleting', 'staging', 'archived', 'malformed'])(
  'rejects %s source without publishing a pool',
  async state => {
    if (state === 'missing') mockDb.docs.delete(poolPath('lesson-3'));
    if (state === 'deleting') mockDb.docs.get(poolPath('lesson-3'))!._deletionPending = true;
    if (state === 'staging') mockDb.docs.get(poolPath('lesson-3'))!._creationPending = {};
    if (state === 'archived') mockDb.docs.set('deleted_vocabulary_pools/lesson-3', { archiveId: 'archive' });
    if (state === 'malformed') mockDb.docs.get(poolPath('lesson-3'))!.wordDocIds = 'bad';
    const response = await createRoute(request('POST', input()));
    expect(response.status).toBe(409);
    expect([...mockDb.docs.keys()].filter(key => key.includes('/linked-'))).toEqual([]);
  }
);

test('fails closed on a corrupt persisted cycle', async () => {
  seed('x', [], ['y']);
  seed('y', [], ['x']);
  await expect(read('x')).rejects.toMatchObject({ code: 'VOCABULARY_POOL_LINK_CYCLE' });
});

test('large creation and membership updates use batches of at most 200 writes and all reads precede writes', async () => {
  const words = Array.from({ length: 650 }, (_, i) => `w${i}`);
  seed('large', words);
  const pool = await create({ wordDocIds: words, sourcePoolIds: ['large'] });
  expect(mockDb.writes).toContain(199);
  expect((await read(pool.id)).wordDocIds).toHaveLength(650);
  const extra = Array.from({ length: 650 }, (_, i) => `e${i}`);
  seed('extra', extra);
  await updateLinkedPoolMembership(mockDb as never, pool.id, {}, { directWordDocIds: extra });
  expect((await read(pool.id)).wordDocIds).toHaveLength(1300);
});

test('retry after a lost publication response returns the same pool without repeating source revisions', async () => {
  mockDb.failAfterPublication = true;
  await expect(create()).rejects.toThrow('Response lost');
  const revision = mockDb.docs.get(poolPath('lesson-3'))!._assignmentRevision;
  const pool = await create();
  expect(pool.id).toMatch(/^linked-/);
  expect(mockDb.docs.get(poolPath('lesson-3'))!._assignmentRevision).toBe(revision);
  expect([...mockDb.docs.keys()].filter(key => key.includes('/linked-'))).toHaveLength(1);
});

test('revisions stale a source deletion challenge and usage projection exposes the dependent pool', async () => {
  const before = vocabularyPoolContentFingerprint(mockDb.docs.get(poolPath('lesson-3'))!);
  const pool = await create();
  expect(vocabularyPoolContentFingerprint(mockDb.docs.get(poolPath('lesson-3'))!)).not.toBe(before);
  const usages = projectVocabularyPoolUsages({
    learningUnits: [],
    versions: [],
    drafts: [],
    mocks: [],
    pools: [{ id: pool.id, data: mockDb.docs.get(poolPath(pool.id))! }],
  });
  expect(usages).toEqual([
    expect.objectContaining({ poolId: 'lesson-3', kind: 'pool', editorUrl: `/admin/vocabulary-pools/${pool.id}/edit` }),
  ]);
});

test('existing lock blocks changes and is never removed or replaced', async () => {
  const path = `${CONTENT_SYNC_LOCK_COLLECTION}/${CONTENT_SYNC_LOCK_ID}`;
  mockDb.docs.set(path, { ownerId: 'another-operation' });
  await expect(create()).rejects.toMatchObject({ status: 409 });
  expect(mockDb.docs.get(path)).toEqual({ ownerId: 'another-operation' });
});

test('unauthorized create/update fail before touching the database', async () => {
  mockAuthorized = false;
  expect((await createRoute(request('POST', input()))).status).toBe(401);
  expect((await updateRoute(request('PUT', { sourcePoolIds: [] }), params('lesson-3'))).status).toBe(401);
  expect(mockDb.writes).toEqual([]);
});

test.each([false, true])('missing/deleting direct words cannot be added (deleting: %s)', async deleting => {
  if (deleting) mockDb.docs.get(`${VOCABULARY_WORDS_COLLECTION}/own`)!._deletionPending = true;
  else mockDb.docs.delete(`${VOCABULARY_WORDS_COLLECTION}/own`);
  await expect(create()).rejects.toMatchObject({ code: 'VOCABULARY_POOL_WORDS_MISSING' });
  expect([...mockDb.docs.keys()].filter(key => key.includes('/linked-'))).toEqual([]);
});

test('word-count list ordering and pages use current effective counts', async () => {
  const pool = await create();
  seed('four', ['a', 'b', 'own', 'fourth']);
  const list = (cursor = '') =>
    listPools({
      url: `http://localhost/api/admin/vocabulary-pools?sortBy=wordCount&sortOrder=desc&limit=1${cursor ? `&lastPoolId=${cursor}` : ''}`,
    } as NextRequest);
  expect((await (await list()).json()).data.pools[0].id).toBe('four');
  const page2 = (await (await list('four')).json()).data;
  expect(page2.pools[0].id).toBe(pool.id);
  expect(page2.pools[0].metadata.wordCount).toBe(3);
  const words = ['a', 'b', 'c', 'd', 'e'];
  words.forEach(id => mockDb.docs.set(`${VOCABULARY_WORDS_COLLECTION}/${id}`, { word: id }));
  await updateLinkedPoolMembership(mockDb as never, 'lesson-3', {}, { wordDocIds: words });
  const refreshed = (await (await list()).json()).data;
  expect(refreshed.pools[0].id).toBe(pool.id);
  expect(refreshed.pools[0].metadata.wordCount).toBe(6);
});

test('deletion preparation blocks referenced sources and fingerprints inherited words', async () => {
  const pool = await create();
  expect((await prepareDeletion(request('POST', {}), params('lesson-3'))).status).toBe(409);
  const challenge = await prepareDeletion(request('POST', {}), params(pool.id));
  expect(challenge.status).toBe(200);
  expect((await challenge.json()).data.wordCount).toBe(3);
  const before = vocabularyPoolContentFingerprint(await read(pool.id));
  await updateLinkedPoolMembership(mockDb as never, 'lesson-3', {}, { wordDocIds: ['b'] });
  expect(vocabularyPoolContentFingerprint(await read(pool.id))).not.toBe(before);
});

const listByCount = (query: Record<string, string> = {}) =>
  listPools({
    url: `http://localhost/api/admin/vocabulary-pools?${new URLSearchParams({ sortBy: 'wordCount', ...query })}`,
  } as NextRequest);

test.each(['asc', 'desc'])('paginates every pool in a 505-pool catalog by live count (%s)', async sortOrder => {
  mockDb.docs.clear();
  const expected: Array<{ id: string; count: number }> = [];
  for (let index = 0; index < 505; index++) {
    const id = `pool-${String(index).padStart(3, '0')}`;
    const count = index % 5;
    // Edited ordinary pools persist sourcePoolIds: []; these are not one graph.
    seed(
      id,
      Array.from({ length: count }, (_, word) => `word-${word}`),
      []
    );
    expected.push({ id, count });
  }
  expected.sort((a, b) => a.count - b.count || a.id.localeCompare(b.id));
  if (sortOrder === 'desc') expected.reverse();

  const ids: string[] = [];
  let cursor = '';
  for (let page = 0; page < 26; page++) {
    const response = await listByCount({ sortOrder, limit: '20', ...(cursor ? { lastPoolId: cursor } : {}) });
    expect(response.status).toBe(200);
    const { data } = await response.json();
    expect(data.pools.map((pool: { id: string }) => pool.id)).toEqual(
      expected.slice(page * 20, page * 20 + 20).map(pool => pool.id)
    );
    expect(data.hasMore).toBe(page < 25);
    cursor = data.lastPoolId;
    ids.push(...data.pools.map((pool: { id: string }) => pool.id));
  }
  expect(new Set(ids).size).toBe(505);
  const last = await listByCount({ sortOrder, lastPoolId: cursor });
  expect((await last.json()).data).toEqual({ pools: [], hasMore: false, lastPoolId: null });
  expect(mockDb.queryReads.every(read => read.limit <= 200 && read.count <= 200)).toBe(true);
  expect(mockDb.writes).toEqual([]);
});

test('filters a catalog above 500 before resolving unrelated links and hides pending pools', async () => {
  for (let index = 0; index < 501; index++) seed(`unrelated-${index}`, [], ['missing-source']);
  seed('matching', ['a', 'b']);
  seed('wrong-tag', ['a']);
  seed('wrong-active', ['a']);
  seed('pending', ['a']);
  seed('deleting', ['a']);
  for (const id of ['matching', 'wrong-tag', 'wrong-active', 'pending', 'deleting']) {
    Object.assign(mockDb.docs.get(poolPath(id))!.metadata, {
      difficulty: 'advanced',
      isActive: false,
      tags: ['review'],
    });
  }
  mockDb.docs.get(poolPath('wrong-tag'))!.metadata.tags = ['other'];
  mockDb.docs.get(poolPath('wrong-active'))!.metadata.isActive = true;
  mockDb.docs.get(poolPath('pending'))!._creationPending = {};
  mockDb.docs.get(poolPath('deleting'))!._deletionPending = true;
  const response = await listByCount({ difficulty: 'advanced', isActive: 'false', tags: 'review,alternate' });
  expect(response.status).toBe(200);
  expect((await response.json()).data).toMatchObject({
    pools: [{ id: 'matching' }],
    hasMore: false,
    lastPoolId: 'matching',
  });
  const empty = await listByCount({ difficulty: 'intermediate' });
  expect(empty.status).toBe(200);
  expect((await empty.json()).data).toEqual({ pools: [], hasMore: false, lastPoolId: null });
});

test('more than 500 independent linked pools retain live nested counts after source edits', async () => {
  for (let index = 0; index < 501; index++) seed(`linked-${index}`, [], ['lesson-3']);
  seed('nested', ['own', 'a'], ['linked-0']);
  let response = await listByCount({ limit: '1' });
  expect(response.status).toBe(200);
  expect((await response.json()).data.pools[0]).toMatchObject({ id: 'nested', metadata: { wordCount: 3 } });
  seed('lesson-3', ['b', 'c', 'd']);
  response = await listByCount({ limit: '1' });
  expect(response.status).toBe(200);
  expect((await response.json()).data.pools[0]).toMatchObject({ id: 'nested', metadata: { wordCount: 5 } });
});

test('name-sorted pages can include unrelated graphs whose combined size exceeds 500', async () => {
  for (let index = 0; index < 100; index++) {
    const sources = Array.from({ length: 5 }, (_, source) => `z-source-${index}-${source}`);
    sources.forEach(id => seed(id, ['a']));
    seed(`a-linked-${index}`, [], sources);
  }
  const response = await listPools({
    url: 'http://localhost/api/admin/vocabulary-pools?sortBy=name&sortOrder=asc&limit=100',
  } as NextRequest);
  expect(response.status).toBe(200);
  const { data } = await response.json();
  expect(data.pools).toHaveLength(100);
  expect(data.pools.every((pool: Data) => pool.id.startsWith('a-linked-') && pool.metadata.wordCount === 1)).toBe(true);
});

test.each([0, 200])('finishes a catalog scan at an exact read-batch boundary (%i pools)', async count => {
  mockDb.docs.clear();
  for (let index = 0; index < count; index++) seed(`pool-${index}`, []);
  const response = await listByCount({ limit: '100' });
  expect(response.status).toBe(200);
  const { data } = await response.json();
  expect(data.pools).toHaveLength(Math.min(count, 100));
  expect(data.hasMore).toBe(count > 100);
  expect(mockDb.queryReads.at(-1)?.count).toBe(0);
});

test('still rejects a single linked dependency graph above 500 pools', async () => {
  for (let index = 0; index < 501; index++) seed(`graph-${index}`, [], index < 500 ? [`graph-${index + 1}`] : []);
  const response = await listByCount();
  expect(response.status).toBe(409);
  expect((await response.json()).code).toBe('VOCABULARY_POOL_GRAPH_TOO_LARGE');
});

test.each(['missing', 'filtered', 'pending', 'deleting'])(
  'rejects a %s word-count cursor with the existing stale-cursor response',
  async state => {
    seed('cursor', []);
    if (state === 'missing') mockDb.docs.delete(poolPath('cursor'));
    if (state === 'filtered') mockDb.docs.get(poolPath('cursor'))!.metadata.difficulty = 'advanced';
    if (state === 'pending') mockDb.docs.get(poolPath('cursor'))!._creationPending = {};
    if (state === 'deleting') mockDb.docs.get(poolPath('cursor'))!._deletionPending = true;
    const response = await listByCount({ lastPoolId: 'cursor', difficulty: 'beginner' });
    expect(response.status).toBe(409);
    expect((await response.json()).code).toBe('VOCABULARY_POOL_CURSOR_STALE');
  }
);

test('rejects unauthorized catalog reads before querying any pool', async () => {
  mockAuthorized = false;
  const collection = jest.spyOn(mockDb, 'collection');
  const response = await listByCount();
  expect(response.status).toBe(401);
  expect(collection).not.toHaveBeenCalled();
});

describe('teacher pool tools', () => {
  const run = (name: string, input: unknown) => {
    const tool = vocabularyTools.find(tool => tool.name === name)!;
    return tool.run(input, { db: mockDb as never, uid: 'teacher', grantId: 'g', client: 'claude' });
  };

  test('returns authored word and pool details, aggregate counts and summaries without private fields', async () => {
    const listed = await run('list_pools', {});
    expect(listed).toMatchObject({ pools: [{ id: 'lesson-3', metadata: { wordCount: 2 } }] });
    for (const id of ['a', 'b'])
      mockDb.docs.set(VOCABULARY_WORDS_COLLECTION + '/' + id, {
        word: id,
        part_of_speech: 'adverb',
        translation: id,
        createdAt: new Date(),
        sort_key: id,
        studentId: 'private',
        attachments: 'private',
      });
    const result = await run('get_pool', { poolId: 'lesson-3' });
    expect(result).toMatchObject({
      actualWordCount: 2,
      pool: {
        wordDocIds: ['a', 'b'],
        words: [
          { id: 'a', word: 'a' },
          { id: 'b', word: 'b' },
        ],
      },
    });
    expect(JSON.stringify(result)).not.toContain('private');
    expect(await run('search_words', { countsOnly: true })).toMatchObject({ wordTypeCounts: { adverb: 2 } });
    expect(await run('get_pool_paradigm_summary', { poolId: 'lesson-3' })).toMatchObject({
      totalWords: 2,
      posSummary: { adverb: 2 },
    });
    expect(await run('get_pool_summary', { poolId: 'lesson-3' })).toMatchObject({
      id: 'lesson-3',
      metadata: { wordCount: 2 },
    });
  });

  test('applies a delta to the latest direct words while preserving links and metadata', async () => {
    const combined = await create({ wordDocIds: ['own'] });
    seed('extra', ['late', 'new']);
    await updateLinkedPoolMembership(mockDb as never, combined.id, {}, { addWordDocIds: ['late'] });
    const result = await run('update_pool', {
      poolId: combined.id,
      addWordIds: ['new'],
      removeWordIds: ['own'],
      wordDocIds: [],
      sourcePoolIds: [],
      isActive: false,
      updatedBy: 'forged',
    });
    expect(result).toMatchObject({
      directWordDocIds: ['late', 'new'],
      wordDocIds: ['a', 'b', 'late', 'new'],
      sourcePoolIds: ['lesson-3'],
      metadata: { wordCount: 4, isActive: true },
    });
    expect(mockDb.docs.get(poolPath(combined.id))?.metadata.updatedBy).toBe('teacher');
    await expect(run('update_pool', { poolId: combined.id, removeWordIds: ['a'] })).rejects.toMatchObject({
      code: 'VOCABULARY_POOL_INHERITED_WORD',
    });
  });

  test('rejects unsafe path segments in input and persisted memberships before following them', async () => {
    const before = mockDb.writes.length;
    expect(() => run('update_pool', { poolId: 'lesson-3', addWordIds: ['child/sub/id'] })).toThrow();
    expect(() =>
      run('create_pool_from_pools', {
        name: 'Pool',
        description: 'Words',
        sourcePoolIds: ['__private__'],
        requestId: 'retry-key',
      })
    ).toThrow();
    seed('bad', ['a'], ['child/sub/id']);
    await expect(run('get_pool', { poolId: 'bad' })).rejects.toMatchObject({ code: 'VOCABULARY_POOL_LINK_INVALID' });
    await expect(run('update_pool', { poolId: 'lesson-3', addWordIds: ['missing'] })).rejects.toMatchObject({
      code: 'VOCABULARY_POOL_WORDS_MISSING',
    });
    expect(mockDb.writes).toHaveLength(before);
  });

  test('publishes a large ordinary pool from bounded revision batches through the supplied database', async () => {
    const words = Array.from({ length: 310 }, (_, i) => 'word-' + i);
    for (const id of words) mockDb.docs.set(VOCABULARY_WORDS_COLLECTION + '/' + id, { word: id });
    const result = await executeTeacherTool(
      vocabularyTools.find(t => t.name === 'create_pool')!,
      { name: 'Large', description: 'Reader', wordDocIds: words },
      { db: mockDb as never, uid: 'teacher', grantId: 'g', client: 'claude' }
    );
    expect(result).toMatchObject({ metadata: { wordCount: 310 }, wordDocIds: words });
    expect(Math.max(...mockDb.writes)).toBeLessThanOrEqual(200);
    const auditDocs = [...mockDb.docs]
      .filter(([path]) => path.startsWith(MCP_AUDIT_LOG_COLLECTION + '/'))
      .map(([, doc]) => doc);
    expect(auditDocs).toEqual(
      expect.arrayContaining([expect.objectContaining({ tool: 'create_pool', outcome: 'ok', actorUid: 'teacher' })])
    );
    const targets = auditDocs.flatMap(doc => doc.targets);
    expect(targets.filter(target => target.collection === VOCABULARY_WORDS_COLLECTION)).toHaveLength(310);
    expect(targets).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          docId: words[0],
          before: { word: words[0] },
          after: { word: words[0], _poolReferenceRevision: 1 },
        }),
        expect.objectContaining({
          collection: VOCABULARY_POOL_COLLECTION,
          before: null,
          after: expect.objectContaining({ name: 'Large' }),
        }),
      ])
    );
  });
});
