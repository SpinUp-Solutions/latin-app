import {
  VOCABULARY_WORD_REQUESTS_COLLECTION,
  VOCABULARY_WORD_UPDATE_REQUEST_NOTES_SUBCOLLECTION,
} from '@/shared/constants/firestore';
jest.mock('next/server', () => jest.requireActual('./helpers/routeMocks'));
jest.mock('@/src/lib/verifyAdminAccess', () => ({
  verifyAdminAccess: jest.fn(async () => ({ uid: 'admin-1' })),
}));
jest.mock('@/src/services/firebase-admin', () => ({
  get adminDb() {
    return mockDb;
  },
}));

import { vocabularyTools } from '@/src/lib/mcp/vocabulary-tools.server';
import { verifyAdminAccess } from '@/src/lib/verifyAdminAccess';
import { AdminAccessError } from '@/src/lib/admin-access-error';
import { GET as listRequests, POST as stageRequest } from '@/src/app/api/admin/vocabulary-word-update-requests/route';
import {
  GET as getRequest,
  PATCH as saveProposal,
} from '@/src/app/api/admin/vocabulary-word-update-requests/[id]/route';
import { POST as approveRequest } from '@/src/app/api/admin/vocabulary-word-update-requests/[id]/approve/route';
import { POST as dismissRequest } from '@/src/app/api/admin/vocabulary-word-update-requests/[id]/dismiss/route';
import {
  GET as listNotes,
  POST as addNoteRequest,
} from '@/src/app/api/admin/vocabulary-word-update-requests/[id]/notes/route';
import { DELETE as deleteNoteRequest } from '@/src/app/api/admin/vocabulary-word-update-requests/[id]/notes/[noteId]/route';
import type {
  VocabularyWordUpdateNote,
  VocabularyWordUpdateNoteList,
  VocabularyWordUpdateRequestDetail,
} from '@/shared/types/vocabulary/update-requests';

type Data = Record<string, unknown>;
type Filter = [field: string, value: unknown];
type Order = [field: string, direction: 'asc' | 'desc'];
type FakeRef = {
  kind: 'doc';
  /** Path of the collection the document is in, such as `updates/1/notes`. */
  parent: string;
  id: string;
  get: () => Promise<FakeSnapshot>;
  collection: (name: string) => ReturnType<FakeFirestore['collection']>;
};
type FakeQuery = {
  kind: 'query';
  collection: string;
  filters: Filter[];
  limitValue: number;
  order: Order | null;
  where: (field: string, operator: string, value: unknown) => FakeQuery;
  select: (...fields: string[]) => FakeQuery;
  limit: (value: number) => FakeQuery;
  orderBy: (field: string, direction?: 'asc' | 'desc') => FakeQuery;
  get: () => Promise<{ docs: FakeSnapshot[]; empty: boolean }>;
};
type FakeSnapshot = {
  id: string;
  exists: boolean;
  updateTime?: { seconds: number; nanoseconds: number };
  data: () => Data | undefined;
};

const WORDS = 'vocabulary_words_v5';

/** A deep copy that keeps dates, so stored data cannot be changed through a snapshot. */
const clone = <T>(value: T): T => {
  if (value instanceof Date) return new Date(value) as T;
  if (Array.isArray(value)) return value.map(clone) as T;
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, clone(entry)])) as T;
  }
  return value;
};
const UPDATES = 'vocabulary_word_update_requests';

/** In-memory Firestore whose update times move on every write, like the real one. */
class FakeFirestore {
  docs = new Map<string, Map<string, { data: Data; version: number }>>();
  private clock = 1;
  private autoId = 0;

  seed(collection: string, id: string, data: Data) {
    if (!this.docs.has(collection)) this.docs.set(collection, new Map());
    this.docs.get(collection)!.set(id, { data: clone(data), version: this.clock++ });
  }

  read(collection: string, id: string) {
    return this.docs.get(collection)?.get(id)?.data;
  }

  private snapshot(collection: string, id: string): FakeSnapshot {
    const stored = this.docs.get(collection)?.get(id);
    return {
      id,
      exists: stored !== undefined,
      updateTime: stored ? { seconds: stored.version, nanoseconds: 0 } : undefined,
      data: () => (stored ? clone(stored.data) : undefined),
    };
  }

  private ref(collection: string, id: string): FakeRef {
    return {
      kind: 'doc',
      parent: collection,
      id,
      get: async () => this.snapshot(collection, id),
      collection: name => this.collection(`${collection}/${id}/${name}`),
    };
  }

  private query(collection: string, filters: Filter[] = [], limitValue = Infinity, order: Order | null = null) {
    const query: FakeQuery = {
      kind: 'query',
      collection,
      filters,
      limitValue,
      order,
      where: (field, _operator, value) => this.query(collection, [...filters, [field, value]], limitValue, order),
      select: () => query,
      limit: value => this.query(collection, filters, value, order),
      orderBy: (field, direction = 'asc') => this.query(collection, filters, limitValue, [field, direction]),
      get: async () => this.run(query),
    };
    return query;
  }

  private run(query: FakeQuery) {
    const sortValue = (data: Data) => {
      const value = data[query.order![0]];
      return value instanceof Date ? value.getTime() : (value as number);
    };
    const docs = [...(this.docs.get(query.collection)?.entries() ?? [])]
      .filter(([, stored]) => query.filters.every(([field, value]) => stored.data[field] === value))
      .sort(([, left], [, right]) =>
        query.order ? (sortValue(left.data) - sortValue(right.data)) * (query.order[1] === 'desc' ? -1 : 1) : 0
      )
      .slice(0, query.limitValue)
      .map(([id]) => this.snapshot(query.collection, id));
    return { docs, empty: docs.length === 0 };
  }

  collection(collection: string) {
    return {
      doc: (id?: string) => this.ref(collection, id ?? `auto-${++this.autoId}`),
      where: (field: string, operator: string, value: unknown) => this.query(collection).where(field, operator, value),
      orderBy: (field: string, direction?: 'asc' | 'desc') => this.query(collection).orderBy(field, direction),
    };
  }

  async runTransaction<T>(callback: (transaction: unknown) => Promise<T>): Promise<T> {
    const writes: Array<() => void> = [];
    const result = await callback({
      get: async (target: FakeRef | FakeQuery) =>
        target.kind === 'query' ? this.run(target) : this.snapshot(target.parent, target.id),
      create: (ref: FakeRef, data: Data) =>
        writes.push(() => {
          if (this.read(ref.parent, ref.id)) throw new Error('already exists');
          this.seed(ref.parent, ref.id, data);
        }),
      set: (ref: FakeRef, data: Data, options?: { merge?: boolean }) =>
        writes.push(() =>
          this.seed(ref.parent, ref.id, { ...(options?.merge ? this.read(ref.parent, ref.id) : {}), ...data })
        ),
      update: (ref: FakeRef, data: Data) =>
        writes.push(() => this.seed(ref.parent, ref.id, { ...this.read(ref.parent, ref.id), ...data })),
      delete: (ref: FakeRef) => writes.push(() => this.docs.get(ref.parent)?.delete(ref.id)),
    });
    writes.forEach(write => write());
    return result;
  }
}

let mockDb: FakeFirestore;

/** A full third-declension table built from a stem, so a test can change every form's macrons at once. */
const declension = (nominative: string, stem: string) => ({
  nominative: { singular: [nominative], plural: [`${stem}ēs`] },
  genitive: { singular: [`${stem}is`], plural: [`${stem}um`] },
  dative: { singular: [`${stem}ī`], plural: [`${stem}ibus`] },
  accusative: { singular: [`${stem}em`], plural: [`${stem}ēs`] },
  ablative: { singular: [`${stem}e`], plural: [`${stem}ibus`] },
  vocative: { singular: [nominative], plural: [`${stem}ēs`] },
  locative: { singular: null, plural: null },
});

const liveWord = {
  word: 'ardor',
  part_of_speech: 'noun',
  translation: 'fire, heat',
  definitions: ['passion'],
  etymology: 'From ardeō',
  pronunciation: '/ˈar.dor/',
  type: 'core',
  alternate_form: null,
  dictionary_entry: 'ardor, ardōris',
  sort_key: 'ardor',
  random_index: 0.42,
  gender: 'masculine',
  declension: '3',
  nominative_singular: { full_form: 'ardor', shortened_form: 'ardor' },
  genitive_singular: { full_form: 'ardōris', shortened_form: '-ōris' },
  declension_table: declension('ardor', 'ardōr'),
  createdAt: new Date('2026-05-12T00:00:00.000Z'),
  updatedAt: new Date('2026-05-12T00:00:00.000Z'),
  _poolReferenceRevision: 3,
};

const { createdAt: _createdAt, updatedAt: _updatedAt, _poolReferenceRevision: _revision, ...authored } = liveWord;
const proposal = {
  ...authored,
  word: 'ārdor',
  pronunciation: '/ˈaːr.dor/',
  dictionary_entry: 'ārdor, ārdōris',
  declension_table: declension('ārdor', 'ārdōr'),
};

const request = (url: string, body: unknown = {}) => ({ url, json: async () => body }) as never;
const params = (id: string) => ({ params: Promise.resolve({ id }) });
const noteParams = (id: string, noteId: string) => ({ params: Promise.resolve({ id, noteId }) });
type Response<T = Record<string, unknown>> = { status: number; body: T };

async function stage(body: Data = {}) {
  return (await stageRequest(
    request('http://localhost/api/admin/vocabulary-word-update-requests', {
      wordId: 'ardor',
      proposedWord: proposal,
      reason: 'Wiktionary marks the a long',
      source: 'vocab audit',
      ...body,
    })
  )) as unknown as Response<{ id: string; created: boolean; code?: string }>;
}

async function detail(id: string) {
  return (await getRequest(request(`http://localhost/x/${id}`), params(id))) as unknown as Response<
    VocabularyWordUpdateRequestDetail & { code?: string }
  >;
}

async function approve(id: string, body?: Data) {
  const current = (await detail(id)).body;
  return (await approveRequest(
    request(`http://localhost/x/${id}/approve`, {
      version: current.request.version,
      wordFingerprint: current.liveFingerprint,
      ...body,
    }),
    params(id)
  )) as unknown as Response<VocabularyWordUpdateRequestDetail & { code?: string }>;
}

async function notes(id: string) {
  return (await listNotes(request(`http://localhost/x/${id}/notes`), params(id))) as unknown as Response<
    VocabularyWordUpdateNoteList & { code?: string }
  >;
}

async function addNote(id: string, text: unknown) {
  return (await addNoteRequest(request(`http://localhost/x/${id}/notes`, { text }), params(id))) as unknown as Response<
    VocabularyWordUpdateNote & { code?: string }
  >;
}

async function deleteNote(id: string, noteId: string) {
  return (await deleteNoteRequest(
    request(`http://localhost/x/${id}/notes/${noteId}`),
    noteParams(id, noteId)
  )) as unknown as Response<{ id?: string; code?: string }>;
}

const asAdmin = (uid: string) => jest.mocked(verifyAdminAccess).mockResolvedValue({ uid } as never);

beforeEach(() => {
  mockDb = new FakeFirestore();
  mockDb.seed(WORDS, 'ardor', liveWord);
  jest.mocked(verifyAdminAccess).mockResolvedValue({ uid: 'admin-1' } as never);
});

describe('staging a word update', () => {
  it('stores the proposal with the live word as its base and summarizes what changes', async () => {
    const response = await stage();

    expect(response.status).toBe(201);
    const { body } = await detail(response.body.id);
    expect(body.request).toMatchObject({
      status: 'pending',
      wordId: 'ardor',
      word: 'ārdor',
      reason: 'Wiktionary marks the a long',
      source: 'vocab audit',
      changes: { fields: ['dictionary_entry', 'pronunciation', 'word'], tableCells: 12 },
      baseFingerprint: body.liveFingerprint,
    });
    expect(body.request.proposedWord).toMatchObject({ sort_key: 'ardor', random_index: 0.42 });
    expect(body.request.baseWord).not.toHaveProperty('_poolReferenceRevision');
    expect(mockDb.read(WORDS, 'ardor')).toMatchObject({ word: 'ardor' });
  });

  it('returns the first request when the same idempotency key is staged again', async () => {
    const first = await stage({ idempotencyKey: 'audit-2026-11:ardor' });
    const again = await stage({ idempotencyKey: 'audit-2026-11:ardor' });
    const different = await stage({
      idempotencyKey: 'audit-2026-11:ardor',
      proposedWord: { ...proposal, translation: 'zeal' },
    });

    expect(first.status).toBe(201);
    expect(again).toMatchObject({ status: 200, body: { id: first.body.id, created: false } });
    expect(different).toMatchObject({ status: 409, body: { code: 'IDEMPOTENCY_KEY_REUSED' } });
    expect(mockDb.docs.get(UPDATES)!.size).toBe(1);
  });

  it.each([
    ['a word that does not exist', { wordId: 'missing' }, 404, 'WORD_NOT_FOUND'],
    [
      'a change of part of speech',
      { proposedWord: { ...proposal, part_of_speech: 'verb' } },
      400,
      'VOCABULARY_UPDATE_PART_OF_SPEECH',
    ],
    ['a proposal identical to the word', { proposedWord: authored }, 400, 'VOCABULARY_UPDATE_NO_CHANGES'],
    ['an invalid word', { proposedWord: { ...proposal, translation: '' } }, 400, 'INVALID_WORD_DATA'],
    ['a proposal made from an older version', { baseFingerprint: '0:0' }, 409, 'WORD_CHANGED_SINCE_PROPOSAL'],
  ])('rejects %s', async (_case, body, status, code) => {
    const response = await stage(body);

    expect(response).toMatchObject({ status, body: { code } });
    expect(mockDb.docs.get(UPDATES)?.size ?? 0).toBe(0);
  });

  it('rejects a word that is being deleted', async () => {
    mockDb.seed(WORDS, 'ardor', { ...liveWord, _deletionPending: { actorUid: 'admin-2' } });

    expect(await stage()).toMatchObject({ status: 409, body: { code: 'WORD_DELETE_IN_PROGRESS' } });
  });

  it('allows one pending update per word', async () => {
    const first = await stage();
    const second = await stage({ proposedWord: { ...proposal, translation: 'zeal' } });

    expect(second).toMatchObject({
      status: 409,
      body: { code: 'VOCABULARY_UPDATE_ALREADY_PENDING', requestId: first.body.id },
    });
  });
});

describe('listing word updates', () => {
  it('lists summaries for one status', async () => {
    const { body } = await stage();

    const response = (await listRequests(
      request('http://localhost/api/admin/vocabulary-word-update-requests?status=pending')
    )) as unknown as Response<{ requests: Data[]; truncated: boolean }>;

    expect(response.status).toBe(200);
    expect(response.body.truncated).toBe(false);
    expect(response.body.requests).toEqual([
      expect.objectContaining({ id: body.id, word: 'ārdor', translation: 'fire, heat', part_of_speech: 'noun' }),
    ]);
    expect(response.body.requests[0]).not.toHaveProperty('proposedWord');
  });
});

it('keeps valid updates available when another stored summary is malformed', async () => {
  const { body } = await stage();
  mockDb.seed(UPDATES, 'broken', { status: 'pending', summary: { word: 'broken' } });
  const response = (await listRequests(request('http://localhost/x?status=pending'))) as unknown as Response<{
    requests: Data[];
    invalidCount: number;
  }>;

  expect(response.status).toBe(200);
  expect(response.body.invalidCount).toBe(1);
  expect(response.body.requests).toEqual([expect.objectContaining({ id: body.id })]);
  expect(await detail('broken')).toMatchObject({ status: 409, body: { code: 'INVALID_VOCABULARY_UPDATE_REQUEST' } });
});

describe('approving a word update', () => {
  const review = {
    uncertainties: [{ field: 'translation', explanation: 'Check the contextual sense.' }],
    guidance: [{ id: 'sense', instruction: 'Keep the figurative sense.' }],
  };

  it('preserves saved review metadata omitted by a legacy proposal and shows it before approval', async () => {
    const { body } = await stage();
    // A proposal staged before AI review existed lacks the field entirely.
    mockDb.seed(WORDS, 'ardor', { ...liveWord, ai_review: review, legacy_note: 'kept' });
    const loaded = (await detail(body.id)).body;
    expect(loaded.request.proposedWord).toMatchObject({ ai_review: review });
    expect(loaded.liveWord).toMatchObject({ ai_review: review });

    expect((await approve(body.id)).status).toBe(200);
    expect(mockDb.read(WORDS, 'ardor')).toMatchObject({ ai_review: review, legacy_note: 'kept' });
  });

  it('round-trips new review metadata through proposal staging and approval without generation envelope fields', async () => {
    const { body, status } = await stage({
      proposedWord: { ...proposal, ai_review: review, review_answer: 'Transient', uncertainties: review.uncertainties },
    });
    expect(status).toBe(201);
    const loaded = (await detail(body.id)).body.request.proposedWord;
    expect(loaded).toMatchObject({ ai_review: review });
    expect(loaded).not.toHaveProperty('review_answer');
    expect(loaded).not.toHaveProperty('uncertainties');
    expect((await approve(body.id)).status).toBe(200);
    expect(mockDb.read(WORDS, 'ardor')).toMatchObject({ ai_review: review });
    expect(mockDb.read(WORDS, 'ardor')).not.toHaveProperty('review_answer');
  });

  it('preserves pending review metadata when an older proposal editor omits it', async () => {
    const { body } = await stage({ proposedWord: { ...proposal, ai_review: review } });
    const current = (await detail(body.id)).body.request;
    const response = (await saveProposal(
      request(`http://localhost/x/${body.id}`, {
        proposedWord: { ...proposal, translation: 'heat' },
        version: current.version,
      }),
      params(body.id)
    )) as unknown as Response<VocabularyWordUpdateRequestDetail>;
    expect(response.status).toBe(200);
    expect(response.body.request.proposedWord).toMatchObject({ ai_review: review });
  });

  it('honors explicit review clearing in a proposal', async () => {
    mockDb.seed(WORDS, 'ardor', { ...liveWord, ai_review: review });
    const empty = { uncertainties: [], guidance: [] };
    const { body } = await stage({ proposedWord: { ...proposal, ai_review: empty } });
    expect((await detail(body.id)).body.request.proposedWord).toMatchObject({ ai_review: empty });
    expect((await approve(body.id)).status).toBe(200);
    expect(mockDb.read(WORDS, 'ardor')).toMatchObject({ ai_review: empty });
  });

  it.each([null, 'invalid', { uncertainties: [], guidance: [], review_answer: 'not review metadata' }])(
    'rejects invalid proposal review metadata without staging: %p',
    async ai_review => {
      expect((await stage({ proposedWord: { ...proposal, ai_review } })).status).toBe(400);
      expect(mockDb.read(WORDS, 'ardor')).toEqual(liveWord);
    }
  );

  it('writes the proposal and keeps the creation time, random index and pool bookkeeping', async () => {
    const { body } = await stage({ proposedWord: { ...proposal, etymology: null } });

    const response = await approve(body.id);

    expect(response.status).toBe(200);
    const word = mockDb.read(WORDS, 'ardor')!;
    expect(word).toMatchObject({
      word: 'ārdor',
      sort_key: 'ardor',
      etymology: null,
      random_index: 0.42,
      createdAt: liveWord.createdAt,
      _poolReferenceRevision: 3,
      declension_table: declension('ārdor', 'ārdōr'),
    });
    expect((word.updatedAt as Date).getTime()).toBeGreaterThan(liveWord.updatedAt.getTime());
    expect(mockDb.read('vocabulary_content_state', 'global')).toMatchObject({ revision: 1 });
    expect(response.body.request).toMatchObject({
      status: 'approved',
      approvedBy: 'admin-1',
      baseWord: expect.objectContaining({ word: 'ardor' }),
    });
  });

  it('keeps only the proposal and the actual replaced word, including when the live word changed after staging', async () => {
    const { body } = await stage();
    mockDb.seed(WORDS, 'ardor', { ...liveWord, translation: 'warmth' });
    const response = await approve(body.id);

    expect(response.status).toBe(200);
    expect(response.body.request.baseWord.translation).toBe('warmth');
    expect(response.body.request.proposedWord.word).toBe('ārdor');
    expect(mockDb.read(UPDATES, body.id)).not.toHaveProperty('appliedFromWord');
  });

  it('reads the replaced-word snapshot from legacy approved requests', async () => {
    const { body } = await stage();
    mockDb.seed(UPDATES, body.id, {
      ...mockDb.read(UPDATES, body.id),
      status: 'approved',
      appliedFromWord: { ...liveWord, translation: 'legacy replacement' },
    });

    const response = await detail(body.id);
    expect(response.status).toBe(200);
    expect(response.body.request.baseWord.translation).toBe('legacy replacement');
  });

  it('rejects approval without writing if the new before snapshot would make the request too large', async () => {
    const { body } = await stage();
    mockDb.seed(WORDS, 'ardor', { ...liveWord, etymology: 'x'.repeat(920 * 1024) });

    expect(await approve(body.id)).toMatchObject({ status: 413, body: { code: 'VOCABULARY_UPDATE_TOO_LARGE' } });
    expect(mockDb.read(WORDS, 'ardor')?.word).toBe('ardor');
    expect(mockDb.read(UPDATES, body.id)?.status).toBe('pending');
  });

  it('removes an optional field the proposal leaves out and keeps fields the schema does not know', async () => {
    const preposition = {
      word: 'ad',
      part_of_speech: 'preposition',
      translation: 'to',
      definitions: [],
      etymology: null,
      pronunciation: null,
      type: 'core',
      alternate_form: null,
      dictionary_entry: null,
      sort_key: 'ad',
      random_index: 0.1,
      case: 'accusative',
      createdAt: new Date('2026-05-12T00:00:00.000Z'),
      updatedAt: new Date('2026-05-12T00:00:00.000Z'),
    };
    mockDb.seed(WORDS, 'ad', { ...preposition, legacy_note: 'kept' });
    const { case: _case, createdAt: _created, updatedAt: _updated, ...rest } = preposition;
    const { body } = await stage({ wordId: 'ad', proposedWord: { ...rest, translation: 'towards' } });

    expect((await approve(body.id)).status).toBe(200);
    const word = mockDb.read(WORDS, 'ad')!;
    expect(word).toMatchObject({ translation: 'towards', legacy_note: 'kept' });
    expect(word).not.toHaveProperty('case');
  });

  it('refuses when the word changed after the reviewer opened the update', async () => {
    const { body } = await stage();
    const opened = (await detail(body.id)).body;
    mockDb.seed(WORDS, 'ardor', { ...liveWord, translation: 'zeal' });

    const response = await approve(body.id, { wordFingerprint: opened.liveFingerprint });

    expect(response).toMatchObject({ status: 409, body: { code: 'WORD_CHANGED_SINCE_REVIEW' } });
    expect(mockDb.read(WORDS, 'ardor')).toMatchObject({ word: 'ardor', translation: 'zeal' });
  });

  it('refuses when the proposal changed after the reviewer opened it', async () => {
    const { body } = await stage();
    const opened = (await detail(body.id)).body;
    await saveProposal(
      request(`http://localhost/x/${body.id}`, {
        proposedWord: { ...proposal, translation: 'zeal' },
        version: opened.request.version,
      }),
      params(body.id)
    );

    const response = await approve(body.id, { version: opened.request.version });

    expect(response).toMatchObject({ status: 409, body: { code: 'VOCABULARY_UPDATE_CHANGED' } });
    expect(mockDb.read(WORDS, 'ardor')).toMatchObject({ word: 'ardor' });
  });

  it('refuses during production content sync without writing', async () => {
    const { body } = await stage();
    mockDb.seed('content_sync_locks', 'prod-content-to-dev', { ownerId: 'sync-1' });

    const response = await approve(body.id);

    expect(response).toMatchObject({ status: 409, body: { code: 'VOCABULARY_CONTENT_SYNC_IN_PROGRESS' } });
    expect(mockDb.read(WORDS, 'ardor')).toMatchObject({ word: 'ardor' });
  });

  it('refuses a request that is no longer pending', async () => {
    const { body } = await stage();
    await approve(body.id);

    expect(await approve(body.id)).toMatchObject({ status: 409, body: { code: 'VOCABULARY_UPDATE_NOT_PENDING' } });
  });
});

describe('editing and dismissing a word update', () => {
  it('saves the reviewer edit and recomputes the summary', async () => {
    const { body } = await stage();
    const opened = (await detail(body.id)).body;

    const response = (await saveProposal(
      request(`http://localhost/x/${body.id}`, {
        proposedWord: { ...authored, translation: 'zeal' },
        version: opened.request.version,
      }),
      params(body.id)
    )) as unknown as Response<VocabularyWordUpdateRequestDetail>;

    expect(response.status).toBe(200);
    expect(response.body.request).toMatchObject({
      translation: 'zeal',
      changes: { fields: ['translation'], tableCells: 0 },
    });
    expect(response.body.request.version).not.toBe(opened.request.version);
  });

  it('checks the size of both the saved proposal and its list summary', async () => {
    const { body } = await stage();
    const opened = (await detail(body.id)).body;
    const response = (await saveProposal(
      request(`http://localhost/x/${body.id}`, {
        proposedWord: { ...proposal, translation: 'x'.repeat(460 * 1024) },
        version: opened.request.version,
      }),
      params(body.id)
    )) as unknown as Response;

    expect(response).toMatchObject({ status: 413, body: { code: 'VOCABULARY_UPDATE_TOO_LARGE' } });
    expect((await detail(body.id)).body.request.proposedWord.translation).toBe('fire, heat');
  });

  it('dismisses without touching the word', async () => {
    const { body } = await stage();

    const response = (await dismissRequest(
      request(`http://localhost/x/${body.id}/dismiss`, { reason: 'Not needed' }),
      params(body.id)
    )) as unknown as Response<VocabularyWordUpdateRequestDetail>;

    expect(response.body.request).toMatchObject({
      status: 'dismissed',
      dismissedBy: 'admin-1',
      dismissedReason: 'Not needed',
    });
    expect(mockDb.read(WORDS, 'ardor')).toMatchObject({ word: 'ardor' });
  });
});

describe('notes on a word update', () => {
  afterEach(() => jest.useRealTimers());

  beforeEach(() => {
    mockDb.seed('users', 'admin-1', { role: 'admin', firstName: 'Ada', lastName: 'Lovelace', email: 'ada@x.invalid' });
    mockDb.seed('users', 'admin-2', { role: 'admin', email: 'bo@x.invalid' });
  });

  it('signs each note with its author and lists them oldest first', async () => {
    const { body } = await stage();
    jest.useFakeTimers({ now: new Date('2026-11-14T10:00:00.000Z'), doNotFake: ['nextTick', 'setImmediate'] });

    const added = await addNote(body.id, '  ārdor has a long a in Wiktionary.  ');
    jest.setSystemTime(new Date('2026-11-14T10:05:00.000Z'));
    asAdmin('admin-2');
    await addNote(body.id, 'I think the genitive is wrong too.');
    jest.useRealTimers();

    expect(added).toMatchObject({ status: 201, body: { text: 'ārdor has a long a in Wiktionary.', mine: true } });
    const listed = await notes(body.id);
    expect(listed.body).toMatchObject({
      truncated: false,
      notes: [
        { text: 'ārdor has a long a in Wiktionary.', authorName: 'Ada Lovelace', mine: false },
        { text: 'I think the genitive is wrong too.', authorName: 'bo@x.invalid', mine: true },
      ],
    });
  });

  it('leaves an open proposal approvable, since a note does not change the update', async () => {
    const { body } = await stage();
    const opened = (await detail(body.id)).body;

    await addNote(body.id, 'Looks right to me.');
    const response = await approve(body.id, { version: opened.request.version });

    expect(response.status).toBe(200);
    expect(mockDb.read(WORDS, 'ardor')).toMatchObject({ word: 'ārdor' });
  });

  it('takes notes on updates that are no longer pending', async () => {
    const { body } = await stage();
    await approve(body.id);

    expect((await addNote(body.id, 'Approved after checking Lewis & Short.')).status).toBe(201);
  });

  it('rejects an empty note and an update that does not exist', async () => {
    const { body } = await stage();

    expect(await addNote(body.id, '   ')).toMatchObject({ status: 400, body: { code: 'VALIDATION_ERROR' } });
    expect(await addNote('missing', 'Wrong')).toMatchObject({
      status: 404,
      body: { code: 'VOCABULARY_UPDATE_REQUEST_NOT_FOUND' },
    });
    expect(await notes('missing')).toMatchObject({ status: 404 });
    expect((await notes(body.id)).body.notes).toEqual([]);
  });

  it("deletes an admin's own note but not someone else's", async () => {
    const { body } = await stage();
    const mine = (await addNote(body.id, 'Typo in my note')).body;
    asAdmin('admin-2');
    const theirs = (await addNote(body.id, 'The plural is wrong')).body;
    asAdmin('admin-1');

    expect(await deleteNote(body.id, theirs.id)).toMatchObject({
      status: 403,
      body: { code: 'VOCABULARY_UPDATE_NOTE_NOT_YOURS' },
    });
    expect(await deleteNote(body.id, mine.id)).toMatchObject({ status: 200, body: { id: mine.id } });
    expect(await deleteNote(body.id, mine.id)).toMatchObject({
      status: 404,
      body: { code: 'VOCABULARY_UPDATE_NOTE_NOT_FOUND' },
    });
    expect((await notes(body.id)).body.notes.map(note => note.text)).toEqual(['The plural is wrong']);
  });

  it('fails closed on a note stored in an invalid format', async () => {
    const { body } = await stage();
    mockDb.seed(`${UPDATES}/${body.id}/notes`, 'bad', { text: 42 });

    expect(await notes(body.id)).toMatchObject({ status: 409, body: { code: 'INVALID_VOCABULARY_UPDATE_NOTE' } });
  });
});

it('requires an admin for every route', async () => {
  jest.mocked(verifyAdminAccess).mockRejectedValue(new AdminAccessError('Admin access required', 403));
  const responses = (await Promise.all([
    listRequests(request('http://localhost/x?status=pending')),
    stageRequest(request('http://localhost/x', { wordId: 'ardor', proposedWord: proposal })),
    getRequest(request('http://localhost/x/1'), params('1')),
    saveProposal(request('http://localhost/x/1', { proposedWord: proposal, version: '1:0' }), params('1')),
    approveRequest(request('http://localhost/x/1', { version: '1:0', wordFingerprint: '1:0' }), params('1')),
    dismissRequest(request('http://localhost/x/1'), params('1')),
    listNotes(request('http://localhost/x/1/notes'), params('1')),
    addNoteRequest(request('http://localhost/x/1/notes', { text: 'Wrong' }), params('1')),
    deleteNoteRequest(request('http://localhost/x/1/notes/2'), noteParams('1', '2')),
  ])) as unknown as Response[];

  expect(responses.map(response => response.status)).toEqual([403, 403, 403, 403, 403, 403, 403, 403, 403]);
  expect(mockDb.docs.get(UPDATES)).toBeUndefined();
});

describe('teacher vocabulary tools', () => {
  const run = (name: string, input: unknown) =>
    vocabularyTools
      .find(tool => tool.name === name)!
      .run(input, { db: mockDb as never, uid: 'teacher', grantId: 'g', client: 'chatgpt' });

  test('edits a live word without changing server fields or disclosing unrelated stored data', async () => {
    mockDb.seed(WORDS, 'ardor', { ...liveWord, studentId: 'private', attachments: ['private'] });
    const result = await run('update_word', {
      wordId: 'ardor',
      changes: { translation: 'warmth', createdAt: 'fake', random_index: 0, _deletionPending: true },
    });
    expect(result).toMatchObject({
      translation: 'warmth',
      definitions: liveWord.definitions,
      createdAt: liveWord.createdAt.toISOString(),
      random_index: 0.42,
    });
    expect(JSON.stringify(result)).not.toContain('private');
    expect(mockDb.read(WORDS, 'ardor')).toMatchObject({
      translation: 'warmth',
      studentId: 'private',
      random_index: 0.42,
    });
    expect(mockDb.read(WORDS, 'ardor')).not.toHaveProperty('_deletionPending');
  });

  test('adds and reads notes on an update without exposing the profile or its identifier', async () => {
    const { id } = (await stage()).body;
    const note = await run('add_update_request_note', { requestId: id, text: 'Check this form.', createdBy: 'forged' });
    expect(note).toMatchObject({ text: 'Check this form.' });
    expect(note).not.toHaveProperty('authorName');
    const page = await run('list_update_request_notes', { requestId: id });
    expect(page).toEqual({ notes: [note], truncated: false });
    expect(
      mockDb.read(
        UPDATES + '/' + id + '/' + VOCABULARY_WORD_UPDATE_REQUEST_NOTES_SUBCOLLECTION,
        (note as { id: string }).id
      )
    ).toMatchObject({
      createdBy: 'teacher',
    });
  });
  test('stages and edits selected fields, rejects stale approval and applies the reviewed proposal', async () => {
    mockDb.seed(WORDS, 'ardor', { ...liveWord, studentId: 'private', attachments: ['private'] });
    const { id } = (await run('create_word_update_request', {
      wordId: 'ardor',
      changes: { translation: 'warmth', random_index: 0, createdBy: 'forged' },
    })) as { id: string };
    const detail = (await run('get_word_update_request', { requestId: id })) as {
      version: string;
      liveFingerprint: string;
    };
    expect(detail).toMatchObject({
      proposedWord: { translation: 'warmth', etymology: liveWord.etymology, random_index: 0.42 },
    });
    expect(JSON.stringify(detail)).not.toContain('private');
    expect(mockDb.read(UPDATES, id)?.createdBy).toBe('teacher');
    const saved = (await run('update_word_update_request', {
      requestId: id,
      version: detail.version,
      changes: { definitions: ['heat'] },
    })) as { version: string; liveFingerprint: string };
    await expect(
      run('approve_word_update_request', {
        requestId: id,
        version: detail.version,
        wordFingerprint: detail.liveFingerprint,
      })
    ).rejects.toMatchObject({ code: 'VOCABULARY_UPDATE_CHANGED' });
    await run('approve_word_update_request', {
      requestId: id,
      version: saved.version,
      wordFingerprint: saved.liveFingerprint,
    });
    expect(mockDb.read(WORDS, 'ardor')).toMatchObject({
      translation: 'warmth',
      definitions: ['heat'],
      etymology: liveWord.etymology,
      random_index: 0.42,
    });
  });

  test('rejects a persisted word path when opening, saving or approving a request', async () => {
    const { id } = (await stage()).body;
    const original = mockDb.read(UPDATES, id)!;
    mockDb.seed(UPDATES, id, { ...original, wordId: 'x/notes/y' });
    await expect(run('get_word_update_request', { requestId: id })).rejects.toMatchObject({
      code: 'INVALID_VOCABULARY_UPDATE_REQUEST',
    });
    await expect(
      run('approve_word_update_request', { requestId: id, version: 'v', wordFingerprint: 'f' })
    ).rejects.toMatchObject({ code: 'INVALID_VOCABULARY_UPDATE_REQUEST' });
    expect(mockDb.read(UPDATES, id)?.status).toBe('pending');
  });

  test('creates, edits and approves an incoming draft with the authenticated actor', async () => {
    const draft = (await run('create_word_request', {
      sourceText: 'et',
      candidate: { word: 'et', part_of_speech: 'conjunction', confidence: 'high', translation_hint: 'and' },
      status: 'approved',
      createdBy: 'other',
    })) as { id: string };
    await run('update_word_request', {
      requestId: draft.id,
      changes: { translation: 'and also', status: 'approved', random_index: -1 },
    });
    const result = (await run('approve_word_request', { requestId: draft.id, confirmedHeadword: 'et' })) as {
      wordId: string;
    };
    expect(mockDb.read(WORDS, result.wordId)).toMatchObject({
      word: 'et',
      translation: 'and also',
      part_of_speech: 'conjunction',
    });
    expect(mockDb.read(VOCABULARY_WORD_REQUESTS_COLLECTION, draft.id)).toMatchObject({
      createdBy: 'teacher',
      status: 'approved',
    });
    await expect(
      run('update_word_request', { requestId: draft.id, changes: { translation: 'stale' } })
    ).rejects.toMatchObject({ code: 'VOCABULARY_REQUEST_NOT_PENDING' });
  });
});
