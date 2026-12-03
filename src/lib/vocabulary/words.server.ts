import { assertVocabularyDocumentSize, vocabularyDocumentId } from '@/src/lib/vocabulary/document.server';
import { VOCABULARY_WORDS_COLLECTION } from '@/shared/constants/firestore';
import { HeadwordMatchSchema, VocabularyWordSchema } from '@/shared/types/vocabulary/schemas';
import { WordTypeSchema } from '@/shared/types/vocabulary/schemas/enums';
import { RequestError } from '@/src/lib/domain-error';
import { prepareVocabularyContentRevisionBump } from '@/src/lib/vocabulary-pools/content-revision.server';
import { runVocabularyContentMutation } from '@/src/lib/vocabulary-pools/sync-lock.server';
import { assertHeadwordAvailable, findWordsWithHeadword } from '@/src/lib/vocabulary/duplicate-words.server';
import { wordNotFound } from '@/src/lib/vocabulary/word-deletion-cleanup.server';
import { serializeVocabularyWord } from '@/src/lib/vocabulary/word-serialization.server';
import { stripMacrons } from '@/src/utils/exercises/helpers';
import { canonicalHeadwordKey, HEADWORD_KEY_FIELD } from '@/src/utils/vocabulary/headword';
import type { Firestore, Query } from 'firebase-admin/firestore';

const COUNTED_PARTS_OF_SPEECH = [
  'noun',
  'verb',
  'adjective',
  'adverb',
  'preposition',
  'pronoun',
  'conjunction',
  'interjection',
] as const;

const parseCsv = (value: string | null): string[] =>
  value
    ? value
        .split(',')
        .map(entry => entry.trim())
        .filter(Boolean)
    : [];

const applyMultiValueFilter = (query: Query, field: string, paramValue: string | null): Query => {
  const values = parseCsv(paramValue);
  if (values.length === 0) return query;
  return values.length === 1 ? query.where(field, '==', values[0]) : query.where(field, 'in', values);
};

export async function searchVocabularyWords(db: Firestore, searchParams: URLSearchParams) {
  if (searchParams.get('countsOnly') === 'true') {
    return { wordTypeCounts: await getWordTypeCounts(db) };
  }

  // The words a new headword would duplicate, matched without macrons or capitals.
  const headword = searchParams.get('headword');
  if (headword !== null) {
    return { words: await findWordsWithHeadword(db, headword) };
  }

  const wordType = searchParams.get('wordType');
  const coreType = WordTypeSchema.safeParse(searchParams.get('coreType'));
  const limit = parseInt(searchParams.get('limit') || '20');
  const lastWordId = searchParams.get('lastWordId');
  // A prefix match on "amo " would find nothing, and every caller means "amo".
  const search = searchParams.get('search')?.trim() || null;
  const selectValues = parseCsv(searchParams.get('select'));
  const words = db.collection(VOCABULARY_WORDS_COLLECTION);

  let query: Query = selectValues.length > 0 ? words.select(...selectValues) : words;
  query = query.orderBy('sort_key');
  if (wordType) query = query.where('part_of_speech', '==', wordType);
  if (coreType.success) query = query.where('type', '==', coreType.data);
  if (search) {
    const searchKey = stripMacrons(search);
    query = query.where('sort_key', '>=', searchKey).where('sort_key', '<=', searchKey + '\uf8ff');
  }
  if (wordType === 'verb') {
    query = applyMultiValueFilter(query, 'conjugation', searchParams.get('verbConjugation'));
    const isDeponent = searchParams.get('isDeponent');
    if (isDeponent === 'true' || isDeponent === 'false') {
      query = query.where('is_deponent', '==', isDeponent === 'true');
    }
  } else if (wordType === 'noun') {
    query = applyMultiValueFilter(query, 'declension', searchParams.get('nounDeclension'));
  } else if (wordType === 'adjective') {
    query = applyMultiValueFilter(query, 'declension', searchParams.get('adjectiveDeclension'));
  } else if (wordType === 'pronoun') {
    query = applyMultiValueFilter(query, 'pronoun_type', searchParams.get('pronounType'));
    query = applyMultiValueFilter(query, 'person', searchParams.get('pronounPerson'));
  }

  if (lastWordId) {
    const lastDocSnapshot = await words.doc(vocabularyDocumentId.parse(lastWordId)).get();
    if (lastDocSnapshot.exists) {
      query = query.startAfter(lastDocSnapshot);
    }
  }

  const { docs } = await query.limit(limit).get();

  return {
    words: docs.map(doc => ({ ...serializeVocabularyWord(doc.data()), id: doc.id })),
    hasMore: docs.length === limit,
    lastWordId: docs[docs.length - 1]?.id ?? null,
    limit,
    filters: { wordType, search },
  };
}
async function getWordTypeCounts(db: Firestore) {
  const counts: Record<string, number> = Object.fromEntries(
    [...COUNTED_PARTS_OF_SPEECH, 'other'].map(partOfSpeech => [partOfSpeech, 0])
  );

  const results = await Promise.all(
    COUNTED_PARTS_OF_SPEECH.map(async partOfSpeech => {
      const snapshot = await db
        .collection(VOCABULARY_WORDS_COLLECTION)
        .where('part_of_speech', '==', partOfSpeech)
        .count()
        .get();
      return [partOfSpeech, snapshot.data().count] as const;
    })
  );
  for (const [partOfSpeech, count] of results) {
    counts[partOfSpeech] = count;
  }
  return counts;
}

export async function getVocabularyWord(db: Firestore, id: string) {
  const snapshot = await db.collection(VOCABULARY_WORDS_COLLECTION).doc(vocabularyDocumentId.parse(id)).get();
  const data = snapshot.data();
  if (!data || data._deletionPending) throw wordNotFound();
  const word = serializeVocabularyWord(data);
  // Just like a selection from the list, a linked legacy word may still need fields filled in.
  // Validate the fields that are present; don't invent defaults or strip legacy table cells.
  const schema = VocabularyWordSchema.options.find(option => option.shape.part_of_speech.value === word.part_of_speech);
  const values = { ...word, id: snapshot.id, definitions: Array.isArray(word.definitions) ? word.definitions : [] };
  if (!HeadwordMatchSchema.safeParse(values).success || !schema?.partial().safeParse(values).success) {
    throw new RequestError(409, 'INVALID_STORED_WORD', 'The saved vocabulary word is invalid');
  }
  return values;
}

export async function createVocabularyWord(
  db: Firestore,
  actorUid: string,
  wordPayload: Record<string, unknown>,
  allowDuplicate = false
) {
  const now = new Date();
  const validationResult = VocabularyWordSchema.safeParse({
    ...wordPayload,
    sort_key: stripMacrons(typeof wordPayload.word === 'string' ? wordPayload.word.trim() : ''),
    random_index: Math.random(),
    createdAt: now.toISOString(),
    updatedAt: now.toISOString(),
  });

  if (!validationResult.success) {
    const errorMessage = validationResult.error.issues
      .map(issue => `${issue.path.join('.') || 'root'}: ${issue.message}`)
      .join('; ');
    throw new RequestError(400, 'INVALID_WORD_DATA', `Invalid word data: ${errorMessage}`);
  }

  const firestorePayload = {
    ...validationResult.data,
    [HEADWORD_KEY_FIELD]: canonicalHeadwordKey(validationResult.data.word),
    createdAt: now,
    updatedAt: now,
    createdBy: actorUid,
    updatedBy: actorUid,
  };

  assertVocabularyDocumentSize(firestorePayload);
  const docRef = db.collection(VOCABULARY_WORDS_COLLECTION).doc();
  await runVocabularyContentMutation(db, async transaction => {
    // The admin confirms a homograph by sending the word again with `allowDuplicate`.
    if (allowDuplicate !== true) await assertHeadwordAvailable(db, firestorePayload.word, transaction);
    const applyContentRevision = await prepareVocabularyContentRevisionBump(transaction, db);
    applyContentRevision();
    transaction.create(docRef, firestorePayload);
  });
  const createdSnapshot = await docRef.get();
  const createdWord = {
    ...serializeVocabularyWord(createdSnapshot.data() as Record<string, unknown>),
    id: createdSnapshot.id,
  };

  return createdWord;
}

export async function updateVocabularyWord(
  db: Firestore,
  actorUid: string,
  wordId: string,
  updates: Record<string, unknown>
) {
  const updatedAt = new Date();

  const existingRef = db.collection(VOCABULARY_WORDS_COLLECTION).doc(vocabularyDocumentId.parse(wordId));
  const updateResult = await runVocabularyContentMutation(db, async transaction => {
    const existingSnapshot = await transaction.get(existingRef);
    if (!existingSnapshot.exists) return { status: 'not-found' as const };
    if (existingSnapshot.data()?._deletionPending) return { status: 'deleting' as const };

    const existingSerialized = serializeVocabularyWord(existingSnapshot.data() as Record<string, unknown>);
    const validationCandidate: Record<string, unknown> = {
      ...existingSerialized,
      ...updates,
      sort_key: typeof updates.word === 'string' ? stripMacrons(updates.word.trim()) : existingSerialized.sort_key,
      updatedAt: updatedAt.toISOString(),
    };
    const validationResult = VocabularyWordSchema.safeParse(validationCandidate);
    if (!validationResult.success) {
      return { status: 'invalid' as const, issues: validationResult.error.issues };
    }

    // Write only requested schema fields, using their parsed values. This keeps
    // generation response envelopes out of words without removing legacy data.
    const validatedData = validationResult.data as Record<string, unknown>;
    const persistedUpdates = {
      ...Object.fromEntries(
        Object.keys(updates)
          .filter(key => Object.hasOwn(validatedData, key) && validatedData[key] !== undefined)
          .map(key => [key, validatedData[key]])
      ),
      sort_key: validationResult.data.sort_key,
      [HEADWORD_KEY_FIELD]: canonicalHeadwordKey(validationResult.data.word),
      updatedAt,
      updatedBy: actorUid,
    };
    assertVocabularyDocumentSize({ ...existingSnapshot.data(), ...persistedUpdates });
    const applyContentRevision = await prepareVocabularyContentRevisionBump(transaction, db);
    transaction.update(existingRef, persistedUpdates as FirebaseFirestore.UpdateData<FirebaseFirestore.DocumentData>);
    applyContentRevision();
    return {
      status: 'updated' as const,
      data: {
        ...serializeVocabularyWord({ ...existingSnapshot.data(), ...persistedUpdates }),
        id: existingSnapshot.id,
      },
    };
  });

  if (updateResult.status === 'not-found') throw wordNotFound();
  if (updateResult.status === 'deleting')
    throw new RequestError(409, 'WORD_DELETE_IN_PROGRESS', 'Word deletion is already in progress');
  if (updateResult.status === 'invalid')
    throw new RequestError(
      400,
      'INVALID_WORD_DATA',
      'Invalid word data: ' + updateResult.issues.map(i => i.path.join('.') + ': ' + i.message).join('; ')
    );
  return updateResult.data;
}
