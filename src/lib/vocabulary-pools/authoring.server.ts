import { VOCABULARY_POOL_COLLECTION, VOCABULARY_WORDS_COLLECTION } from '@/shared/constants/firestore';
import { POOL_TRANSACTION_CONTENT_WRITES } from '@/src/lib/vocabulary-pools/limits';
import {
  assertPoolDocumentSize,
  resolveVocabularyPool,
  storedPoolWordIds,
} from '@/src/lib/vocabulary-pools/linked-pools.server';
import {
  listVocabularyPoolsByWordCount,
  POOL_SUMMARY_FIELDS,
  summarizeVocabularyPool,
} from '@/src/lib/vocabulary-pools/list.server';
import {
  isVocabularyPoolCreationPending,
  VocabularyPoolStateError,
} from '@/src/lib/vocabulary-pools/pool-state.server';
import {
  runVocabularyContentExclusiveMutation,
  runVocabularyContentMutation,
} from '@/src/lib/vocabulary-pools/sync-lock.server';
import {
  prepareVocabularyPoolWordMembership,
  VocabularyPoolWordMembershipError,
} from '@/src/lib/vocabulary-pools/word-membership.server';
import { vocabularyDocumentId } from '@/src/lib/vocabulary/document.server';
import type { VocabularyPool, VocabularyPoolSummary } from '@/src/types/vocabulary-pool';
import { buildPoolSearchTokens, normalizePoolSearchText } from '@/src/utils/vocabularyPoolSummary';
import type { DocumentData, DocumentReference, Firestore } from 'firebase-admin/firestore';
import { Query } from 'firebase-admin/firestore';
import { z } from 'zod';

export async function listPools(db: Firestore, searchParams: URLSearchParams) {
  const limit = Math.max(1, Math.min(100, parseInt(searchParams.get('limit') || '20') || 20));
  const summarize = (doc: FirebaseFirestore.DocumentSnapshot) => summarizeVocabularyPool(db, doc);
  const lastPoolId = searchParams.get('lastPoolId');
  if (lastPoolId) vocabularyDocumentId.parse(lastPoolId);
  const search = searchParams.get('search');
  const difficulty = searchParams.get('difficulty');
  const tags = searchParams.get('tags')?.split(',').filter(Boolean);
  const isActiveParam = searchParams.get('isActive');
  const isActive = isActiveParam ? isActiveParam === 'true' : null;
  const sortBy = searchParams.get('sortBy') || 'createdAt';
  const sortOrder = (searchParams.get('sortOrder') || 'desc') as 'asc' | 'desc';

  const sortFieldMap: Record<string, string> = {
    name: 'name',
    wordCount: 'metadata.wordCount',
    createdAt: 'metadata.createdAt',
  };
  const firestoreSortField = sortFieldMap[sortBy] || 'metadata.createdAt';

  if (search) {
    const searchToken = normalizePoolSearchText(search).slice(0, 40);
    let query: Query = db
      .collection(VOCABULARY_POOL_COLLECTION)
      .where('searchTokens', 'array-contains', searchToken)
      .orderBy('name')
      .select(...POOL_SUMMARY_FIELDS);

    if (isActive !== null) {
      query = query.where('metadata.isActive', '==', isActive);
    }
    if (difficulty) {
      query = query.where('metadata.difficulty', '==', difficulty);
    }
    if (lastPoolId) {
      const lastDoc = await db.collection(VOCABULARY_POOL_COLLECTION).doc(lastPoolId).get();
      if (lastDoc.exists) {
        query = query.startAfter(lastDoc);
      }
    }

    const snapshot = await query.limit(limit).get();
    const pools = (await Promise.all(snapshot.docs.map(summarize))).filter(Boolean) as VocabularyPoolSummary[];
    const lastDoc = snapshot.docs[snapshot.docs.length - 1];

    return {
      pools,
      hasMore: snapshot.docs.length === limit,
      lastPoolId: lastDoc?.id || null,
    };
  }

  // Effective counts cannot be ordered by the persisted direct-word count.
  if (sortBy === 'wordCount') {
    const data = await listVocabularyPoolsByWordCount(db, {
      limit,
      sortOrder,
      lastPoolId,
      difficulty,
      isActive,
      tags,
    });
    return data;
  }

  const useFirestoreFilters = sortBy === 'createdAt';
  let query: Query = db.collection(VOCABULARY_POOL_COLLECTION).orderBy(firestoreSortField, sortOrder);

  if (useFirestoreFilters) {
    if (difficulty) {
      query = query.where('metadata.difficulty', '==', difficulty);
    }
    if (isActive !== null) {
      query = query.where('metadata.isActive', '==', isActive);
    }
    if (tags && tags.length > 0) {
      query = query.where('metadata.tags', 'array-contains-any', tags);
    }
  }

  if (lastPoolId) {
    const lastDoc = await db.collection(VOCABULARY_POOL_COLLECTION).doc(lastPoolId).get();
    if (lastDoc.exists) {
      query = query.startAfter(lastDoc);
    }
  }

  const fetchLimit = useFirestoreFilters ? limit : limit * 3;
  query = query.limit(fetchLimit).select(...POOL_SUMMARY_FIELDS);
  const snapshot = await query.get();

  let pools = (await Promise.all(snapshot.docs.map(summarize))).filter(Boolean) as VocabularyPoolSummary[];

  if (!useFirestoreFilters) {
    if (difficulty) {
      pools = pools.filter(p => p.metadata.difficulty === difficulty);
    }
    if (isActive !== null) {
      pools = pools.filter(p => p.metadata.isActive === isActive);
    }
    if (tags && tags.length > 0) {
      pools = pools.filter(p => p.metadata.tags.some(t => tags.includes(t)));
    }
  }

  const visibleOverflow = pools.length > limit;
  const hasMore = useFirestoreFilters
    ? snapshot.docs.length === limit
    : snapshot.docs.length === fetchLimit || visibleOverflow;
  pools = pools.slice(0, limit);
  // If filtering removed records from a scanned page, advance from the last
  // scanned document. Once enough visible records were returned, keep the
  // cursor at the last visible record so no filtered records are skipped.
  const lastDoc = visibleOverflow
    ? snapshot.docs.find(d => d.id === pools[pools.length - 1]?.id)
    : snapshot.docs[snapshot.docs.length - 1];

  return {
    pools,
    hasMore,
    lastPoolId: lastDoc?.id || null,
  };
}
const poolCreateInput = z.object({
  name: z.string().trim().min(1).max(100),
  description: z.string().trim().min(1).max(500),
  wordDocIds: z.array(vocabularyDocumentId).default([]),
  difficulty: z.enum(['beginner', 'intermediate', 'advanced']).default('beginner'),
  tags: z.array(z.string().max(100)).max(100).default([]),
});

/** Advance reference revisions before publication. A failed batch can only leave extra revision bumps. */
async function publishPoolInBatches(
  db: Firestore,
  lockOwnerId: string,
  ref: DocumentReference,
  data: DocumentData,
  ids: string[]
) {
  const batches: string[][] = [];
  for (let offset = 0; offset < ids.length; offset += POOL_TRANSACTION_CONTENT_WRITES)
    batches.push(ids.slice(offset, offset + POOL_TRANSACTION_CONTENT_WRITES));
  for (const batch of batches) {
    await runVocabularyContentMutation(
      db,
      async transaction => {
        const apply = await prepareVocabularyPoolWordMembership(transaction, db, [], batch);
        apply();
      },
      { lockOwnerId }
    );
  }
  await runVocabularyContentMutation(
    db,
    async transaction => {
      // Re-check all foreign documents in the transaction publishing the relationship.
      for (const batch of batches) await prepareVocabularyPoolWordMembership(transaction, db, [], batch);
      transaction.create(ref, data);
    },
    { lockOwnerId }
  );
}

export async function createPool(db: Firestore, actorUid: string, input: unknown, maxNewWords?: number) {
  const { name, description, wordDocIds, difficulty, tags } = poolCreateInput.parse(input);
  const uniqueIds = [...new Set(wordDocIds)];
  if (maxNewWords !== undefined && uniqueIds.length > maxNewWords)
    throw new VocabularyPoolWordMembershipError(`Add at most ${maxNewWords} new words to a pool at once`);
  const now = new Date();
  const poolData = {
    name: name.trim(),
    description: description.trim(),
    wordDocIds,
    searchTokens: buildPoolSearchTokens(name),
    metadata: {
      createdAt: now,
      createdBy: actorUid,
      updatedAt: now,
      updatedBy: actorUid,
      wordCount: wordDocIds.length,
      isActive: true,
      tags: tags.map(tag => tag.toLowerCase().trim()).filter(Boolean),
      difficulty: difficulty || 'beginner',
    },
  };

  assertPoolDocumentSize(poolData);
  const docRef = db.collection(VOCABULARY_POOL_COLLECTION).doc();
  if (uniqueIds.length + 1 > POOL_TRANSACTION_CONTENT_WRITES) {
    await runVocabularyContentExclusiveMutation(db, lockOwnerId =>
      publishPoolInBatches(db, lockOwnerId, docRef, poolData, uniqueIds)
    );
  } else {
    await runVocabularyContentMutation(db, async transaction => {
      const applyWordReferenceRevisions = await prepareVocabularyPoolWordMembership(transaction, db, [], wordDocIds);
      applyWordReferenceRevisions();
      transaction.create(docRef, poolData);
    });
  }
  return { id: docRef.id, ...poolData };
}
export async function duplicatePool(db: Firestore, actorUid: string, poolId: string, name?: string) {
  const sourcePoolRef = db.collection(VOCABULARY_POOL_COLLECTION).doc(vocabularyDocumentId.parse(poolId));
  const newPoolRef = db.collection(VOCABULARY_POOL_COLLECTION).doc();

  const result = await runVocabularyContentExclusiveMutation(db, async lockOwnerId => {
    const sourceSnapshot = await sourcePoolRef.get();
    if (!sourceSnapshot.exists) {
      throw new VocabularyPoolStateError('Pool not found', 'VOCABULARY_POOL_NOT_FOUND', 404);
    }

    const stored = sourceSnapshot.data()!;
    if (isVocabularyPoolCreationPending(stored)) {
      throw new VocabularyPoolStateError(
        'Vocabulary pool creation is still in progress. Try again when it finishes.',
        'VOCABULARY_POOL_PENDING'
      );
    }
    if (stored._deletionPending) {
      throw new VocabularyPoolStateError(
        'Vocabulary pool is pending deletion and cannot be duplicated.',
        'VOCABULARY_POOL_PENDING_DELETION'
      );
    }
    const sourceData = (await resolveVocabularyPool(db, poolId, stored)) as Partial<VocabularyPool>;
    const rawWordIds = storedPoolWordIds(sourceData.wordDocIds ?? []);
    const uniqueWordIds = [...new Set(rawWordIds)];
    const wordRefs = uniqueWordIds.map(id => db.collection(VOCABULARY_WORDS_COLLECTION).doc(id));
    const wordSnapshots: FirebaseFirestore.DocumentSnapshot[] = [];

    for (let i = 0; i < wordRefs.length; i += POOL_TRANSACTION_CONTENT_WRITES) {
      const batchRefs = wordRefs.slice(i, i + POOL_TRANSACTION_CONTENT_WRITES);
      const batchSnapshots = await db.getAll(...batchRefs);
      wordSnapshots.push(...batchSnapshots);
    }

    const validWordIds = new Set(
      uniqueWordIds.filter((_, index) => wordSnapshots[index]?.exists && !wordSnapshots[index].data()?._deletionPending)
    );
    const orderedWordIds = rawWordIds.filter(id => validWordIds.has(id));

    const requestedName = typeof name === 'string' && name.trim() ? name.trim() : null;
    const baseName = (sourceData.name || 'Untitled Pool').trim();
    const defaultName = baseName.length > 93 ? `${baseName.slice(0, 93)} (Copy)` : `${baseName} (Copy)`;
    const targetName = (requestedName || defaultName).slice(0, 100);

    const now = new Date();
    const newPoolData = {
      name: targetName,
      description: sourceData.description || '',
      wordDocIds: orderedWordIds,
      searchTokens: buildPoolSearchTokens(targetName),
      metadata: {
        createdAt: now,
        createdBy: actorUid,
        updatedAt: now,
        updatedBy: actorUid,
        wordCount: orderedWordIds.length,
        isActive: false,
        tags: Array.isArray(sourceData.metadata?.tags)
          ? sourceData.metadata.tags.map(tag => String(tag).toLowerCase().trim()).filter(Boolean)
          : [],
        difficulty: sourceData.metadata?.difficulty || 'beginner',
      },
    };

    assertPoolDocumentSize(newPoolData);
    await publishPoolInBatches(db, lockOwnerId, newPoolRef, newPoolData, [...validWordIds]);
    return {
      id: newPoolRef.id,
      ...newPoolData,
    };
  });

  return result;
}
