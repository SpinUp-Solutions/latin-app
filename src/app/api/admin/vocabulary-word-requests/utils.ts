import { adminDb } from '@/src/services/firebase-admin';
import { z } from 'zod';
import { VocabularyWordSchema } from '@/shared/types/vocabulary/schemas';
import { VOCABULARY_WORD_REQUESTS_COLLECTION, VOCABULARY_WORDS_COLLECTION } from '@/shared/constants/firestore';
import {
  VOCABULARY_WORD_REQUEST_PAGE_SIZE,
  type VocabularyWordRequest,
  type VocabularyWordRequestPage,
  type VocabularyWordRequestStatus,
} from '@/shared/types/vocabulary/requests';
import { canonicalHeadwordKey, HEADWORD_KEY_FIELD } from '@/src/utils/vocabulary/headword';
import { RequestError } from '@/src/lib/domain-error';

export const requestCollection = () => adminDb.collection(VOCABULARY_WORD_REQUESTS_COLLECTION);
export const wordCollection = () => adminDb.collection(VOCABULARY_WORDS_COLLECTION);

export function pendingRequestData(snapshot: FirebaseFirestore.DocumentSnapshot) {
  const data = snapshot.data();
  if (!data) throw new RequestError(404, 'VOCABULARY_REQUEST_NOT_FOUND', 'Request not found');
  if (data.status !== 'pending')
    throw new RequestError(409, 'VOCABULARY_REQUEST_NOT_PENDING', 'This request is no longer pending');
  return data;
}

type FirestoreTimestampLike = {
  toDate: () => Date;
};

type RequestSnapshotLike = {
  id: string;
  data: () => Record<string, unknown> | undefined;
  createTime?: FirestoreTimestampLike;
  updateTime?: FirestoreTimestampLike;
};

const isFirestoreTimestampLike = (value: unknown): value is FirestoreTimestampLike =>
  !!value && typeof value === 'object' && 'toDate' in value && typeof value.toDate === 'function';

const isValidDateString = (value: unknown): value is string =>
  typeof value === 'string' && value.trim().length > 0 && !Number.isNaN(Date.parse(value));

const timestampToIso = (value: FirestoreTimestampLike | undefined): string | undefined =>
  value ? value.toDate().toISOString() : undefined;

const serializeForJson = (value: unknown): unknown => {
  if (value === null || value === undefined) return value;
  if (value instanceof Date) {
    return value.toISOString();
  }
  if (isFirestoreTimestampLike(value)) {
    return value.toDate().toISOString();
  }
  if (Array.isArray(value)) {
    return value.map(item => serializeForJson(item));
  }
  if (typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>).map(([key, entry]) => [key, serializeForJson(entry)])
    );
  }
  return value;
};

export const serializeRequestSnapshot = (snapshot: RequestSnapshotLike): VocabularyWordRequest => {
  const request = {
    id: snapshot.id,
    ...(serializeForJson(snapshot.data() || {}) as Record<string, unknown>),
  } as VocabularyWordRequest & Record<string, unknown>;
  const createdAt = isValidDateString(request.createdAt) ? request.createdAt : timestampToIso(snapshot.createTime);
  const updatedAt = isValidDateString(request.updatedAt)
    ? request.updatedAt
    : timestampToIso(snapshot.updateTime) || createdAt;

  return {
    ...request,
    createdAt: createdAt || '',
    updatedAt: updatedAt || createdAt || '',
  };
};

/** A stored time in milliseconds, or the fallback when the field is missing or unreadable. */
const storedTime = (value: unknown, fallback: number): number => {
  if (value instanceof Date) return value.getTime();
  if (isFirestoreTimestampLike(value)) return value.toDate().getTime();
  if (isValidDateString(value)) return Date.parse(value);
  return fallback;
};

/** Ordered as `serializeRequestSnapshot` dates a request, so the list order matches the dates shown. */
const requestTimes = (snapshot: RequestSnapshotLike) => {
  const data = snapshot.data() ?? {};
  const createdAt = storedTime(data.createdAt, snapshot.createTime?.toDate().getTime() ?? 0);
  const updatedAt = storedTime(data.updatedAt, snapshot.updateTime?.toDate().getTime() ?? createdAt);
  return { createdAt, updatedAt };
};

/**
 * One page of the requests with a status, newest first. Pending drafts are ordered by when
 * they were drafted, so saving one does not move it to another page under its reviewer;
 * approved and dismissed requests by when they were decided.
 *
 * Every request with the status is read for its dates alone, then only the page is read in
 * full: whole drafts are large, and the dates may be legacy strings or missing, which a
 * Firestore `orderBy` would misorder or leave out.
 */
export async function listRequestPage(
  status: VocabularyWordRequestStatus,
  requestedPage: number
): Promise<VocabularyWordRequestPage> {
  // Refresh the count and clamp the requested page again after a concurrent decision.
  for (let attempt = 0; attempt < 3; attempt++) {
    const dates = await requestCollection().where('status', '==', status).select('createdAt', 'updatedAt').get();
    const sortField = status === 'pending' ? 'createdAt' : 'updatedAt';
    const ordered = dates.docs
      .map(doc => ({ ref: doc.ref, time: requestTimes(doc)[sortField] }))
      .sort((a, b) => b.time - a.time || (a.ref.id < b.ref.id ? -1 : a.ref.id > b.ref.id ? 1 : 0));

    const pageSize = VOCABULARY_WORD_REQUEST_PAGE_SIZE;
    const total = ordered.length;
    const page = Math.min(requestedPage, Math.max(0, Math.ceil(total / pageSize) - 1));
    const refs = ordered.slice(page * pageSize, (page + 1) * pageSize).map(entry => entry.ref);
    const snapshots = refs.length > 0 ? await adminDb.getAll(...refs) : [];
    // A request decided or removed since its dates were read is left out rather than shown under the wrong status.
    const requests = snapshots
      .filter(snapshot => snapshot.exists && snapshot.data()?.status === status)
      .map(snapshot => serializeRequestSnapshot(snapshot));

    if (requests.length === refs.length) return { requests, total, page, pageSize };
  }
  throw new RequestError(409, 'REQUEST_LIST_CHANGED', 'Requests changed while loading. Please refresh.');
}

export const cleanForFirestore = (value: unknown): unknown => {
  if (value instanceof Date || isFirestoreTimestampLike(value)) {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map(item => cleanForFirestore(item));
  }
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .filter(([, entry]) => entry !== undefined)
        .map(([key, entry]) => [key, cleanForFirestore(entry)])
    );
  }
  return value;
};

export const buildValidatedWordForApproval = (input: unknown) => {
  const draft = z.record(z.string(), z.unknown()).safeParse(input);
  if (!draft.success) return { success: false as const, error: 'Invalid word data: expected a saved draft' };
  const draftWord = draft.data;
  const now = new Date();
  const validationResult = VocabularyWordSchema.safeParse({
    ...draftWord,
    sort_key: canonicalHeadwordKey(draftWord.word),
    random_index: typeof draftWord.random_index === 'number' ? draftWord.random_index : Math.random(),
    createdAt: now.toISOString(),
    updatedAt: now.toISOString(),
  });

  if (!validationResult.success) {
    const errorMessage = validationResult.error.issues
      .map(issue => `${issue.path.join('.') || 'root'}: ${issue.message}`)
      .join('; ');
    return { success: false as const, error: `Invalid word data: ${errorMessage}` };
  }

  const { createdAt, updatedAt, ...validatedWord } = validationResult.data;
  void createdAt;
  void updatedAt;

  return {
    success: true as const,
    data: {
      validatedWord: validationResult.data,
      firestorePayload: cleanForFirestore({
        ...validatedWord,
        [HEADWORD_KEY_FIELD]: canonicalHeadwordKey(validatedWord.word),
        createdAt: now,
        updatedAt: now,
      }) as Record<string, unknown>,
    },
  };
};
