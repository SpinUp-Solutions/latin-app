import { vocabularyDocumentId } from '@/src/lib/vocabulary/document.server';
import { VOCABULARY_POOL_COLLECTION, VOCABULARY_WORDS_COLLECTION } from '@/shared/constants/firestore';
import { PartOfSpeechSchema, type PartOfSpeech } from '@/shared/types/vocabulary/schemas/enums';
import {
  resolveVocabularyPool,
  sourcePoolIdsSchema,
  storedPoolWordIds,
  updateLinkedPoolMembership,
} from '@/src/lib/vocabulary-pools/linked-pools.server';
import {
  isVocabularyPoolCreationPending,
  VocabularyPoolStateError,
} from '@/src/lib/vocabulary-pools/pool-state.server';
import type { Word } from '@/src/types/admin-vocabulary';
import type { FormParadigm } from '@/src/types/exercises/paradigm';
import type { VocabularyPool } from '@/src/types/vocabulary-pool';
import { deriveParadigm } from '@/src/utils/paradigm';
import { buildPoolSearchTokens, toVocabularyPoolSummary } from '@/src/utils/vocabularyPoolSummary';
import type { Firestore } from 'firebase-admin/firestore';
import { FieldPath } from 'firebase-admin/firestore';
import { z } from 'zod';

const serializePoolMetadata = (metadata: FirebaseFirestore.DocumentData) => ({
  ...metadata,
  createdAt: metadata.createdAt?.toDate ? metadata.createdAt.toDate() : metadata.createdAt,
  updatedAt: metadata.updatedAt?.toDate ? metadata.updatedAt.toDate() : metadata.updatedAt,
});

export async function getPool(db: Firestore, poolId: string) {
  const poolDoc = await db.collection(VOCABULARY_POOL_COLLECTION).doc(vocabularyDocumentId.parse(poolId)).get();
  const stored = poolDoc.data();
  if (!stored || stored._deletionPending || isVocabularyPoolCreationPending(stored)) {
    throw new VocabularyPoolStateError('Pool not found', 'VOCABULARY_POOL_NOT_FOUND', 404);
  }
  const poolData = await resolveVocabularyPool(db, poolId, stored);

  const { _copyRequest: _privateCopyRequest, _creationPending: _pendingCreation, ...publicPoolData } = poolData;

  const pool = {
    ...publicPoolData,
    id: poolDoc.id,
    metadata: {
      ...serializePoolMetadata(poolData.metadata),
    },
  };

  const wordIds = storedPoolWordIds(poolData.wordDocIds ?? []);
  const words: Word[] = [];

  if (wordIds.length > 0) {
    const batches = [];
    for (let i = 0; i < wordIds.length; i += 10) {
      const batch = wordIds.slice(i, i + 10);
      batches.push(
        db
          .collection(VOCABULARY_WORDS_COLLECTION)
          .where(FieldPath.documentId(), 'in', batch)
          .select(
            'word',
            'dictionary_entry',
            'translation',
            'part_of_speech',
            'definitions',
            'pronunciation',
            'gender',
            'declension',
            'conjugation',
            'is_deponent',
            '_deletionPending',
            'section',
            'createdAt',
            'updatedAt'
          )
          .get()
      );
    }

    const batchResults = await Promise.all(batches);
    batchResults.forEach(snapshot => {
      snapshot.docs.forEach(doc => {
        const data = doc.data();
        if (data._deletionPending) return;
        words.push({
          ...data,
          id: doc.id,
          wordType: data.part_of_speech,
          createdAt: data.createdAt?.toDate ? data.createdAt.toDate() : data.createdAt,
          updatedAt: data.updatedAt?.toDate ? data.updatedAt.toDate() : data.updatedAt,
        } as Word);
      });
    });

    const wordMap = new Map(words.map(word => [word.id, word]));
    const orderedWords: Word[] = [];
    const missingWordIds: string[] = [];

    wordIds.forEach((id: string) => {
      const word = wordMap.get(id);
      if (word) {
        orderedWords.push(word);
      } else {
        missingWordIds.push(id);
      }
    });

    return {
      pool: { ...pool, words: orderedWords },
      missingWordIds: missingWordIds.length > 0 ? missingWordIds : undefined,
      actualWordCount: orderedWords.length,
    };
  }

  return {
    pool: { ...pool, words: [] },
    actualWordCount: 0,
  };
}
export const updatePoolSchema = z
  .object({
    name: z.string().trim().min(1).max(100).optional(),
    description: z.string().trim().min(1).max(500).optional(),
    wordDocIds: z.array(vocabularyDocumentId).optional(),
    directWordDocIds: z.array(vocabularyDocumentId).optional(),
    sourcePoolIds: sourcePoolIdsSchema.optional(),
    tags: z.array(z.string().max(100)).max(100).optional(),
    difficulty: z.enum(['beginner', 'intermediate', 'advanced']).optional(),
    isActive: z.boolean().optional(),
    metadata: z
      .object({
        difficulty: z.enum(['beginner', 'intermediate', 'advanced']).optional(),
        isActive: z.boolean().optional(),
      })
      .optional(),
  })
  .strict();
export async function updatePool(
  db: Firestore,
  actorUid: string,
  poolId: string,
  updates: z.infer<typeof updatePoolSchema> & { wordDelta?: { add: string[]; remove: string[] } }
) {
  const updateData: Record<string, unknown> = {
    'metadata.updatedAt': new Date(),
    'metadata.updatedBy': actorUid,
  };

  if (updates.name !== undefined) {
    updateData.name = updates.name;
    updateData.searchTokens = buildPoolSearchTokens(updates.name);
  }
  if (updates.description !== undefined) updateData.description = updates.description;
  if (updates.wordDocIds !== undefined) {
    updateData.wordDocIds = updates.wordDocIds;
    updateData['metadata.wordCount'] = updates.wordDocIds.length;
  }
  if (updates.tags !== undefined) {
    updateData['metadata.tags'] = updates.tags.map((tag: string) => tag.toLowerCase().trim()).filter(Boolean);
  }
  if (updates.difficulty !== undefined) {
    updateData['metadata.difficulty'] = updates.difficulty;
  }
  if (updates.metadata?.difficulty !== undefined) {
    updateData['metadata.difficulty'] = updates.metadata.difficulty;
  }
  const isActive = updates.isActive ?? updates.metadata?.isActive;
  if (isActive !== undefined) {
    updateData['metadata.isActive'] = isActive;
  }

  const poolRef = db.collection(VOCABULARY_POOL_COLLECTION).doc(vocabularyDocumentId.parse(poolId));
  await updateLinkedPoolMembership(db, poolId, updateData, updates);

  const updatedDoc = await poolRef.get();
  const poolData = await resolveVocabularyPool(db, poolId, updatedDoc.data()!);

  return {
    pool: {
      id: poolId,
      name: poolData.name,
      description: poolData.description,
      wordDocIds: poolData.wordDocIds || [],
      sourcePoolIds: poolData.sourcePoolIds,
      directWordDocIds: poolData.directWordDocIds,
      inheritedWordDocIds: poolData.inheritedWordDocIds,
      sources: poolData.sources,
      searchTokens: poolData.searchTokens || buildPoolSearchTokens(poolData.name || ''),
      metadata: {
        ...serializePoolMetadata(poolData.metadata),
      },
    },
  };
}

const toDateValue = (value: unknown) =>
  value && typeof value === 'object' && 'toDate' in value && typeof value.toDate === 'function'
    ? value.toDate()
    : value;

export async function getPoolSummary(db: Firestore, poolId: string) {
  const snapshot = await db
    .collection(VOCABULARY_POOL_COLLECTION)
    .where(FieldPath.documentId(), '==', vocabularyDocumentId.parse(poolId))
    .select('name', 'description', 'metadata', '_creationPending', '_deletionPending', 'sourcePoolIds', 'wordDocIds')
    .get();

  if (snapshot.empty) {
    throw new VocabularyPoolStateError('Pool not found', 'VOCABULARY_POOL_NOT_FOUND', 404);
  }

  const poolDoc = snapshot.docs[0];
  if (poolDoc.data()._deletionPending || isVocabularyPoolCreationPending(poolDoc.data())) {
    throw new VocabularyPoolStateError('Pool not found', 'VOCABULARY_POOL_NOT_FOUND', 404);
  }
  const data = (await resolveVocabularyPool(db, poolId, poolDoc.data())) as Partial<VocabularyPool>;
  const {
    _copyRequest: _privateCopyRequest,
    _creationPending: _pendingCreation,
    ...publicData
  } = data as Record<string, unknown>;
  const pool = toVocabularyPoolSummary(poolDoc.id, {
    ...(publicData as Partial<VocabularyPool>),
    metadata: data.metadata
      ? {
          ...data.metadata,
          createdAt: toDateValue(data.metadata.createdAt),
          updatedAt: toDateValue(data.metadata.updatedAt),
        }
      : undefined,
  });

  return { pool };
}
export async function getPoolParadigmSummary(db: Firestore, poolId: string) {
  const poolDoc = await db.collection(VOCABULARY_POOL_COLLECTION).doc(vocabularyDocumentId.parse(poolId)).get();

  if (!poolDoc.exists) {
    return null;
  }

  const stored = poolDoc.data()!;
  if (stored._deletionPending || isVocabularyPoolCreationPending(stored)) {
    throw new VocabularyPoolStateError('Pool not found', 'VOCABULARY_POOL_NOT_FOUND', 404);
  }
  const poolData = await resolveVocabularyPool(db, poolId, stored);
  const wordDocIds = storedPoolWordIds(poolData.wordDocIds ?? []);

  if (wordDocIds.length === 0) {
    return {
      paradigmSummary: {},
      posSummary: {},
      totalWords: 0,
      poolId,
    };
  }

  const batches = [];
  for (let i = 0; i < wordDocIds.length; i += 30) {
    const chunk = wordDocIds.slice(i, i + 30);
    const batchQuery = db
      .collection(VOCABULARY_WORDS_COLLECTION)
      .where(FieldPath.documentId(), 'in', chunk)
      .select('part_of_speech', 'pronoun_type', 'person', '_deletionPending');
    batches.push(batchQuery.get());
  }

  const batchResults = await Promise.all(batches);
  const allDocs = batchResults.flatMap(result => result.docs);

  const paradigmSummary: Partial<Record<FormParadigm, number>> = {};
  const posSummary: Partial<Record<PartOfSpeech, number>> = {};
  let totalWords = 0;

  allDocs.forEach(doc => {
    const data = doc.data();
    if (data._deletionPending) return;
    const parsed = PartOfSpeechSchema.safeParse(data.part_of_speech);
    if (parsed.success) {
      const pos = parsed.data;
      posSummary[pos] = (posSummary[pos] || 0) + 1;

      const paradigm = deriveParadigm(pos, data.pronoun_type, data.person);
      if (paradigm) {
        paradigmSummary[paradigm] = (paradigmSummary[paradigm] || 0) + 1;
      }

      totalWords++;
    }
  });

  return {
    paradigmSummary,
    posSummary,
    totalWords,
    poolId,
  };
}
