import { assertVocabularyDocumentSize, vocabularyDocumentId } from '@/src/lib/vocabulary/document.server';
import { VOCABULARY_WORD_REQUESTS_COLLECTION, VOCABULARY_WORDS_COLLECTION } from '@/shared/constants/firestore';
import { VocabularyAIReviewSchema } from '@/shared/types/vocabulary/ai-review';
import {
  VOCABULARY_WORD_REQUEST_PAGE_SIZE,
  type VocabularyWordRequest,
  type VocabularyWordRequestPage,
  type VocabularyWordRequestStatus,
} from '@/shared/types/vocabulary/requests';
import { PartOfSpeechSchema, VocabularyWordSchema } from '@/shared/types/vocabulary/schemas';
import { RequestError } from '@/src/lib/domain-error';
import { prepareVocabularyContentRevisionBump } from '@/src/lib/vocabulary-pools/content-revision.server';
import { runVocabularyContentMutation } from '@/src/lib/vocabulary-pools/sync-lock.server';
import { assertHeadwordAvailable } from '@/src/lib/vocabulary/duplicate-words.server';
import { buildDraftVocabularyWord } from '@/src/utils/vocabulary-request-drafts';
import { canonicalHeadwordKey, HEADWORD_KEY_FIELD } from '@/src/utils/vocabulary/headword';
import type { Firestore } from 'firebase-admin/firestore';
import { z } from 'zod';

export const requestCollection = (db: Firestore) => db.collection(VOCABULARY_WORD_REQUESTS_COLLECTION);
export const wordCollection = (db: Firestore) => db.collection(VOCABULARY_WORDS_COLLECTION);

export function pendingRequestData(snapshot: FirebaseFirestore.DocumentSnapshot) {
  const data = snapshot.data();
  if (!data) throw new RequestError(404, 'VOCABULARY_REQUEST_NOT_FOUND', 'Request not found');
  if (data._deletionPending)
    throw new RequestError(409, 'VOCABULARY_REQUEST_UNAVAILABLE', 'This request is pending deletion');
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
    ...(serializeForJson(snapshot.data() || {}) as Record<string, unknown>),
    id: snapshot.id,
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
  db: Firestore,
  status: VocabularyWordRequestStatus,
  requestedPage: number
): Promise<VocabularyWordRequestPage> {
  // Refresh the count and clamp the requested page again after a concurrent decision.
  for (let attempt = 0; attempt < 3; attempt++) {
    const dates = await requestCollection(db)
      .where('status', '==', status)
      .select('createdAt', 'updatedAt', '_deletionPending')
      .get();
    const sortField = status === 'pending' ? 'createdAt' : 'updatedAt';
    const ordered = dates.docs
      .filter(doc => !doc.data()._deletionPending)
      .map(doc => ({ ref: doc.ref, time: requestTimes(doc)[sortField] }))
      .sort((a, b) => b.time - a.time || (a.ref.id < b.ref.id ? -1 : a.ref.id > b.ref.id ? 1 : 0));

    const pageSize = VOCABULARY_WORD_REQUEST_PAGE_SIZE;
    const total = ordered.length;
    const page = Math.min(requestedPage, Math.max(0, Math.ceil(total / pageSize) - 1));
    const refs = ordered.slice(page * pageSize, (page + 1) * pageSize).map(entry => entry.ref);
    const snapshots = refs.length > 0 ? await db.getAll(...refs) : [];
    // A request decided or removed since its dates were read is left out rather than shown under the wrong status.
    const requests = snapshots
      .filter(snapshot => snapshot.exists && !snapshot.data()?._deletionPending && snapshot.data()?.status === status)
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
export const CandidateSchema = z.object({
  word: z.string().min(1),
  part_of_speech: PartOfSpeechSchema,
  dictionary_entry: z.string().nullable().optional(),
  translation_hint: z.string().nullable().optional(),
  confidence: z.enum(['high', 'medium', 'low']),
  reason: z.string().nullable().optional(),
});

export const createWordRequestSchema = z.object({
  sourceText: z.string().trim().min(1),
  selectedCandidate: CandidateSchema,
  candidates: z.array(CandidateSchema).min(1).max(5),
  autocompleteData: z.record(z.string(), z.unknown()).optional(),
  aiMeta: z.record(z.string(), z.unknown()).optional(),
});
export async function createWordRequest(db: Firestore, actorUid: string, input: unknown) {
  const body = createWordRequestSchema.parse(input);
  const draftWord = buildDraftVocabularyWord(body.selectedCandidate, body.autocompleteData);
  const validationResult = VocabularyWordSchema.safeParse(draftWord);
  if (!validationResult.success)
    throw new RequestError(
      400,
      'INVALID_DRAFT_WORD',
      'Invalid draft word: ' + validationResult.error.issues.map(i => i.path.join('.') + ': ' + i.message).join('; ')
    );
  const now = new Date();
  const payload = cleanForFirestore({
    status: 'pending',
    sourceText: body.sourceText,
    selectedCandidate: body.selectedCandidate,
    candidates: body.candidates,
    draftWord: validationResult.data,
    aiMeta: body.aiMeta,
    createdBy: actorUid,
    updatedBy: actorUid,
    createdAt: now,
    updatedAt: now,
    approvedWordId: null,
    dismissedReason: null,
  }) as Record<string, unknown>;

  assertVocabularyDocumentSize(payload);
  const ref = requestCollection(db).doc();
  await db.runTransaction(async tx => {
    tx.create(ref, payload);
  });
  return serializeRequestSnapshot(await ref.get());
}
export async function saveWordRequest(db: Firestore, actorUid: string, id: string, input: unknown, mergeDraft = false) {
  const ref = requestCollection(db).doc(vocabularyDocumentId.parse(id));
  await db.runTransaction(async transaction => {
    const current = pendingRequestData(await transaction.get(ref));
    const candidate = mergeDraft ? { ...current.draftWord, ...z.record(z.string(), z.unknown()).parse(input) } : input;
    const draftWordResult = VocabularyWordSchema.safeParse(candidate);
    if (!draftWordResult.success)
      throw new RequestError(
        400,
        'INVALID_DRAFT_WORD',
        'Invalid draft word: ' + draftWordResult.error.issues.map(i => i.path.join('.') + ': ' + i.message).join('; ')
      );
    const draftWord = { ...draftWordResult.data };
    const previousReview = current.draftWord?.ai_review;
    if (draftWord.ai_review === undefined && previousReview !== undefined) {
      const review = VocabularyAIReviewSchema.safeParse(previousReview);
      if (!review.success) {
        throw new RequestError(409, 'INVALID_STORED_AI_REVIEW', 'The saved AI review is invalid');
      }
      draftWord.ai_review = review.data;
    }
    assertVocabularyDocumentSize({ ...current, draftWord });
    transaction.update(
      ref,
      cleanForFirestore({
        draftWord,
        updatedBy: actorUid,
        updatedAt: new Date(),
      }) as FirebaseFirestore.UpdateData<FirebaseFirestore.DocumentData>
    );
  });

  return serializeRequestSnapshot(await ref.get());
}
export async function approveWordRequest(db: Firestore, actorUid: string, id: string, confirmedHeadword?: string) {
  const docRef = requestCollection(db).doc(vocabularyDocumentId.parse(id));
  const wordRef = wordCollection(db).doc();
  await runVocabularyContentMutation(db, async transaction => {
    const current = pendingRequestData(await transaction.get(docRef));
    const validated = buildValidatedWordForApproval(current.draftWord);
    if (!validated.success) throw new RequestError(400, 'INVALID_WORD_DATA', validated.error);
    const wordDocument = { ...validated.data.firestorePayload, createdBy: actorUid, updatedBy: actorUid };
    assertVocabularyDocumentSize(wordDocument);
    assertVocabularyDocumentSize({ ...current, approvedWordId: wordRef.id, draftWord: validated.data.validatedWord });
    const { word } = validated.data.validatedWord;
    if (confirmedHeadword !== word) await assertHeadwordAvailable(db, word, transaction);
    const bumpRevision = await prepareVocabularyContentRevisionBump(transaction, db);
    bumpRevision();
    transaction.create(wordRef, wordDocument);
    transaction.update(docRef, {
      status: 'approved',
      approvedBy: actorUid,
      updatedBy: actorUid,
      approvedWordId: wordRef.id,
      draftWord: validated.data.validatedWord,
      updatedAt: new Date(),
    });
  });

  const updated = await docRef.get();
  return { request: serializeRequestSnapshot(updated), wordId: wordRef.id };
}
