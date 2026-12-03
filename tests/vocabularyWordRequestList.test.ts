jest.mock('next/server', () => jest.requireActual('./helpers/routeMocks'));
jest.mock('@/src/lib/verifyAdminAccess', () => ({ verifyAdminAccess: jest.fn(async () => ({ uid: 'admin-1' })) }));
jest.mock('@/src/services/firebase-admin', () => ({
  get adminDb() {
    return mockDb;
  },
}));

import { GET } from '@/src/app/api/admin/vocabulary-word-requests/route';
import { VOCABULARY_WORD_REQUESTS_COLLECTION } from '@/shared/constants/firestore';
import { VOCABULARY_WORD_REQUEST_PAGE_SIZE } from '@/shared/types/vocabulary/requests';
import { verifyAdminAccess } from '@/src/lib/verifyAdminAccess';
import { AdminAccessError } from '@/src/lib/admin-access-error';

type Data = Record<string, unknown>;
type StoredRequest = { id: string; data: Data; createTime: Date; updateTime: Date };

const timestamp = (date: Date) => ({ toDate: () => date });
const day = (n: number) => new Date(Date.UTC(2026, 10, 1) + n * 86_400_000);

let stored: StoredRequest[];
/** Applied between the date scan and the full read, as another admin's decision would be. */
let betweenReads: (() => void) | undefined;
let fullReads: number;

const snapshotOf = (request: StoredRequest | undefined, id: string, fields?: string[]) => ({
  id,
  ref: { id },
  exists: request !== undefined,
  data: () =>
    request && (fields ? Object.fromEntries(fields.map(field => [field, request.data[field]])) : request.data),
  createTime: request && timestamp(request.createTime),
  updateTime: request && timestamp(request.updateTime),
});

const mockDb = {
  collection: (collection: string) => {
    expect(collection).toBe(VOCABULARY_WORD_REQUESTS_COLLECTION);
    return {
      where: (field: string, op: string, value: unknown) => ({
        select: (...fields: string[]) => ({
          get: async () => {
            const docs = stored
              .filter(request => request.data[field] === value && op === '==')
              .map(request => snapshotOf(request, request.id, fields));
            betweenReads?.();
            return { docs };
          },
        }),
      }),
    };
  },
  getAll: async (...refs: { id: string }[]) => {
    fullReads += refs.length;
    return refs.map(ref =>
      snapshotOf(
        stored.find(request => request.id === ref.id),
        ref.id
      )
    );
  },
};

const pendingRequest = (n: number, data: Data = {}): StoredRequest => ({
  id: `request-${String(n).padStart(3, '0')}`,
  data: { status: 'pending', draftWord: { word: `verbum${n}` }, createdAt: day(n), updatedAt: day(n), ...data },
  createTime: day(n),
  updateTime: day(n),
});

type ListBody = {
  success: boolean;
  data: { requests: { id: string; createdAt: string }[]; total: number; page: number; pageSize: number };
  code?: string;
};

const list = async (query: string) =>
  (await GET({ url: `http://localhost/api/admin/vocabulary-word-requests?${query}` } as never)) as unknown as {
    status: number;
    body: ListBody;
  };

const ids = (body: ListBody) => body.data.requests.map(request => request.id);

beforeEach(() => {
  stored = [];
  betweenReads = undefined;
  fullReads = 0;
  jest.mocked(verifyAdminAccess).mockResolvedValue({ uid: 'admin-1' } as never);
});

it('serves every pending request across pages, newest first, with the full count', async () => {
  stored = Array.from({ length: 512 }, (_, n) => pendingRequest(n));
  const pageCount = Math.ceil(512 / VOCABULARY_WORD_REQUEST_PAGE_SIZE);

  const pages = await Promise.all(Array.from({ length: pageCount }, (_, page) => list(`status=pending&page=${page}`)));

  expect(pages.map(page => page.status)).toEqual(Array(pageCount).fill(200));
  expect(pages.map(page => page.body.data.total)).toEqual(Array(pageCount).fill(512));
  expect(pages[0].body.data).toMatchObject({ page: 0, pageSize: VOCABULARY_WORD_REQUEST_PAGE_SIZE });
  expect(ids(pages[0].body)[0]).toBe('request-511');
  const served = pages.flatMap(page => ids(page.body));
  expect(served).toEqual(Array.from({ length: 512 }, (_, n) => `request-${String(511 - n).padStart(3, '0')}`));
  expect(ids(pages[pageCount - 1].body)).toHaveLength(512 % VOCABULARY_WORD_REQUEST_PAGE_SIZE);
});

it('reads only the page in full', async () => {
  stored = Array.from({ length: 200 }, (_, n) => pendingRequest(n));

  await list('status=pending&page=1');

  expect(fullReads).toBe(VOCABULARY_WORD_REQUEST_PAGE_SIZE);
});

it('keeps a saved pending draft in its place instead of moving it to the first page', async () => {
  stored = Array.from({ length: 60 }, (_, n) => pendingRequest(n));
  stored[0] = pendingRequest(0, { updatedAt: day(100) });

  const lastPage = await list('status=pending&page=1');

  expect(ids(lastPage.body)).toContain('request-000');
});

it('orders approved and dismissed requests by when they were decided', async () => {
  stored = [
    pendingRequest(1, { status: 'approved', updatedAt: day(30) }),
    pendingRequest(2, { status: 'approved', updatedAt: day(10) }),
    pendingRequest(3, { status: 'approved', updatedAt: day(20) }),
    pendingRequest(4),
  ];

  const approved = await list('status=approved');

  expect(ids(approved.body)).toEqual(['request-001', 'request-003', 'request-002']);
  expect(approved.body.data.total).toBe(3);
});

it('orders legacy requests by string dates or, without a readable one, by when the document was created', async () => {
  stored = [
    pendingRequest(1, { createdAt: day(5).toISOString() }),
    pendingRequest(2, { createdAt: timestamp(day(3)) }),
    { ...pendingRequest(3, { createdAt: undefined, updatedAt: undefined }), createTime: day(4) },
    { ...pendingRequest(4, { createdAt: 'not a date' }), createTime: day(4) },
    { ...pendingRequest(5, { createdAt: 'not a date' }), createTime: day(1) },
  ];

  const pending = await list('status=pending');

  expect(ids(pending.body)).toEqual(['request-001', 'request-003', 'request-004', 'request-002', 'request-005']);
});

it('serves the last page when the one asked for has emptied, and an empty first page when there are none', async () => {
  stored = Array.from({ length: 70 }, (_, n) => pendingRequest(n));

  const pastTheEnd = await list('status=pending&page=9');

  expect(pastTheEnd.body.data).toMatchObject({ page: 1, total: 70 });
  expect(ids(pastTheEnd.body)).toHaveLength(20);

  stored = [];
  fullReads = 0;
  expect((await list('status=pending&page=3')).body.data).toEqual({
    requests: [],
    total: 0,
    page: 0,
    pageSize: VOCABULARY_WORD_REQUEST_PAGE_SIZE,
  });
  expect(fullReads).toBe(0);
});

it('recounts and returns the full first page when the last pending request on page two is approved', async () => {
  stored = Array.from({ length: 51 }, (_, n) => pendingRequest(n));
  betweenReads = () => { stored[0].data.status = 'approved'; };
  const pending = await list('status=pending&page=1');
  expect(pending.body.data).toMatchObject({ page: 0, total: 50 });
  expect(ids(pending.body)).toEqual(stored.slice(1).reverse().map(request => request.id));
});

it('leaves out a request decided between the date scan and the full read', async () => {
  stored = [pendingRequest(1), pendingRequest(2)];
  betweenReads = () => {
    stored[0] = { ...stored[0], data: { ...stored[0].data, status: 'approved' } };
    stored.pop();
    betweenReads = undefined;
  };

  const pending = await list('status=pending');

  expect(ids(pending.body)).toEqual([]);
  expect(pending.body.data).toMatchObject({ page: 0, total: 0 });
});

it('returns a conflict when the pending list changes on all three read attempts', async () => {
  stored = Array.from({ length: 4 }, (_, n) => pendingRequest(n));
  const removeRequest = jest.fn(() => { stored.pop(); });
  betweenReads = removeRequest;

  const response = await list('status=pending');

  expect(response.status).toBe(409);
  expect(response.body.code).toBe('REQUEST_LIST_CHANGED');
  expect(removeRequest).toHaveBeenCalledTimes(3);
});

it.each(['-1', '1.5', 'two'])('rejects page %s', async page => {
  const response = await list(`status=pending&page=${page}`);

  expect(response.status).toBe(400);
  expect(response.body.code).toBe('VALIDATION_ERROR');
});

it('refuses a request without admin access before reading', async () => {
  jest.mocked(verifyAdminAccess).mockRejectedValue(new AdminAccessError('Admin access required', 403));
  stored = [pendingRequest(1)];

  expect((await list('status=pending')).status).toBe(403);
  expect(fullReads).toBe(0);
});
