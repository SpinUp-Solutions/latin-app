import { routeErrorResponse } from '@/src/lib/route-error-response';
import { verifyAdminAccess } from '@/src/lib/verifyAdminAccess';
import {
  DELETED_VOCABULARY_POOL_COLLECTION,
  VOCABULARY_POOL_ARCHIVE_COLLECTION,
  VOCABULARY_POOL_COLLECTION,
  VOCABULARY_POOL_DELETION_CHALLENGE_COLLECTION,
  writeVocabularyPoolWordArchive,
} from '@/src/lib/vocabulary-pools/archive.server';
import {
  VOCABULARY_CONTENT_STATE_COLLECTION,
  VOCABULARY_CONTENT_STATE_ID,
  vocabularyContentRevision,
} from '@/src/lib/vocabulary-pools/content-revision.server';
import {
  deletionChallengeDocumentId,
  poolUsagesForScan,
  validateVocabularyPoolDeletionChallenge,
  vocabularyPoolContentFingerprint,
  VocabularyPoolDeletionError,
  vocabularyPoolUsageFingerprint,
} from '@/src/lib/vocabulary-pools/deletion.server';
import { getPool, updatePool, updatePoolSchema } from '@/src/lib/vocabulary-pools/detail.server';
import { assertPoolHasNoDependents, resolveVocabularyPool } from '@/src/lib/vocabulary-pools/linked-pools.server';
import {
  isVocabularyPoolCreationPending,
  VocabularyPoolStateError,
} from '@/src/lib/vocabulary-pools/pool-state.server';
import {
  runVocabularyContentExclusiveMutation,
  runVocabularyContentMutation,
} from '@/src/lib/vocabulary-pools/sync-lock.server';
import { scanVocabularyPoolUsages } from '@/src/lib/vocabulary-pools/usage.server';
import { adminDb } from '@/src/services/firebase-admin';
import { NextRequest, NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ poolId: string }> }
): Promise<NextResponse> {
  try {
    await verifyAdminAccess(request);
    const { poolId } = await params;

    return NextResponse.json({ success: true, data: await getPool(adminDb, poolId) });
  } catch (error) {
    return routeErrorResponse(error, 'fetch vocabulary pool');
  }
}

export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ poolId: string }> }
): Promise<NextResponse> {
  try {
    const actor = await verifyAdminAccess(request);
    const { poolId } = await params;
    const updates = updatePoolSchema.parse(await request.json());
    return NextResponse.json({ success: true, data: await updatePool(adminDb, actor.uid, poolId, updates) });
  } catch (error) {
    return routeErrorResponse(error, 'update vocabulary pool');
  }
}

export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ poolId: string }> }
): Promise<NextResponse> {
  try {
    const actor = await verifyAdminAccess(request);
    const { poolId } = await params;
    const body = await request.json().catch(() => ({}));
    const confirmationToken =
      body && typeof body === 'object' ? (body as Record<string, unknown>).confirmationToken : undefined;
    if (typeof confirmationToken !== 'string' || !confirmationToken) {
      throw new VocabularyPoolDeletionError(
        'Review the current assignments before deleting this pool.',
        400,
        'VOCABULARY_POOL_CONFIRMATION_REQUIRED'
      );
    }

    const usageScan = await scanVocabularyPoolUsages(adminDb);
    if (usageScan.status !== 'available') {
      throw new VocabularyPoolDeletionError(
        'Assignment checks are unavailable. The pool was not deleted.',
        409,
        'VOCABULARY_POOL_USAGE_UNAVAILABLE'
      );
    }
    const currentUsages = poolUsagesForScan(usageScan, poolId);
    if (currentUsages.length > 0) {
      throw new VocabularyPoolDeletionError(
        `Remove this pool from ${currentUsages.length} saved ${currentUsages.length === 1 ? 'assignment' : 'assignments'} before deleting it.`,
        409,
        'VOCABULARY_POOL_IN_USE'
      );
    }
    const usageFingerprint = vocabularyPoolUsageFingerprint(usageScan, poolId);
    const poolRef = adminDb.collection(VOCABULARY_POOL_COLLECTION).doc(poolId);
    const tombstoneRef = adminDb.collection(DELETED_VOCABULARY_POOL_COLLECTION).doc(poolId);
    const challengeRef = adminDb
      .collection(VOCABULARY_POOL_DELETION_CHALLENGE_COLLECTION)
      .doc(deletionChallengeDocumentId(poolId, actor.uid));
    const contentStateRef = adminDb.collection(VOCABULARY_CONTENT_STATE_COLLECTION).doc(VOCABULARY_CONTENT_STATE_ID);
    const [poolSnapshot, challengeSnapshot, contentStateSnapshot] = await Promise.all([
      poolRef.get(),
      challengeRef.get(),
      contentStateRef.get(),
    ]);
    if (!poolSnapshot.exists) {
      if (challengeSnapshot.exists) await challengeRef.delete();
      throw new VocabularyPoolDeletionError('Pool not found', 404, 'VOCABULARY_POOL_NOT_FOUND');
    }

    const poolData = poolSnapshot.data() ?? {};
    if (isVocabularyPoolCreationPending(poolData)) {
      throw new VocabularyPoolStateError(
        'Vocabulary pool creation is still in progress. Try again when it finishes.',
        'VOCABULARY_POOL_PENDING'
      );
    }
    const poolFingerprint = vocabularyPoolContentFingerprint(await resolveVocabularyPool(adminDb, poolId, poolData));
    const wordContentRevision = vocabularyContentRevision(contentStateSnapshot.data());
    const initialChallengeError = validateVocabularyPoolDeletionChallenge({
      stored: challengeSnapshot.data(),
      token: confirmationToken,
      actorUid: actor.uid,
      poolId,
      usageFingerprint,
      poolFingerprint,
      wordContentRevision,
    });
    if (initialChallengeError) {
      if (challengeSnapshot.exists) await challengeRef.delete();
      throw initialChallengeError;
    }

    const archiveId = challengeSnapshot.data()?.archiveId;
    if (typeof archiveId !== 'string' || !archiveId) {
      await challengeRef.delete();
      throw new VocabularyPoolDeletionError(
        'Deletion confirmation is invalid. Review the current assignments and try again.',
        409,
        'VOCABULARY_POOL_CONFIRMATION_STALE'
      );
    }
    let transactionError: VocabularyPoolDeletionError | null = null;
    await runVocabularyContentExclusiveMutation(adminDb, async lockOwnerId => {
      const archiveRef = adminDb.collection(VOCABULARY_POOL_ARCHIVE_COLLECTION).doc(archiveId);
      const [lockedPool, lockedChallenge, lockedTombstone, lockedArchive, lockedContentState] = await Promise.all([
        poolRef.get(),
        challengeRef.get(),
        tombstoneRef.get(),
        archiveRef.get(),
        contentStateRef.get(),
      ]);
      if (!lockedPool.exists) {
        throw new VocabularyPoolDeletionError('Pool not found', 404, 'VOCABULARY_POOL_NOT_FOUND');
      }
      if (isVocabularyPoolCreationPending(lockedPool.data())) {
        throw new VocabularyPoolStateError(
          'Vocabulary pool creation is still in progress. Try again when it finishes.',
          'VOCABULARY_POOL_PENDING'
        );
      }
      if (lockedTombstone.exists || lockedArchive.exists) {
        throw new VocabularyPoolDeletionError(
          'An immutable archive already exists for this pool.',
          409,
          'VOCABULARY_POOL_ARCHIVE_EXISTS'
        );
      }
      const lockedChallengeError = validateVocabularyPoolDeletionChallenge({
        stored: lockedChallenge.data(),
        token: confirmationToken,
        actorUid: actor.uid,
        poolId,
        usageFingerprint,
        poolFingerprint: vocabularyPoolContentFingerprint(
          await resolveVocabularyPool(adminDb, poolId, lockedPool.data() ?? {})
        ),
        wordContentRevision: vocabularyContentRevision(lockedContentState.data()),
      });
      if (lockedChallengeError) throw lockedChallengeError;
      const archivedPoolData = await resolveVocabularyPool(adminDb, poolId, lockedPool.data() ?? {});
      const archivedWordCount = await writeVocabularyPoolWordArchive(adminDb, archiveId, archivedPoolData);
      await runVocabularyContentMutation(
        adminDb,
        async transaction => {
          const [poolDoc, currentChallenge, tombstone, existingArchive, contentState] = await transaction.getAll(
            poolRef,
            challengeRef,
            tombstoneRef,
            archiveRef,
            contentStateRef
          );
          if (!poolDoc.exists) {
            transactionError = new VocabularyPoolDeletionError('Pool not found', 404, 'VOCABULARY_POOL_NOT_FOUND');
          } else if (tombstone.exists || existingArchive.exists) {
            transactionError = new VocabularyPoolDeletionError(
              'An immutable archive already exists for this pool.',
              409,
              'VOCABULARY_POOL_ARCHIVE_EXISTS'
            );
          } else {
            transactionError = validateVocabularyPoolDeletionChallenge({
              stored: currentChallenge.data(),
              token: confirmationToken,
              actorUid: actor.uid,
              poolId,
              usageFingerprint,
              poolFingerprint: vocabularyPoolContentFingerprint(
                await resolveVocabularyPool(adminDb, poolId, poolDoc.data() ?? {}, transaction)
              ),
              wordContentRevision: vocabularyContentRevision(contentState.data()),
            });
          }

          await assertPoolHasNoDependents(adminDb, transaction, poolId);
          if (transactionError) {
            if (currentChallenge.exists) transaction.delete(challengeRef);
            return;
          }

          transaction.create(archiveRef, {
            ...archivedPoolData,
            _archive: {
              poolId,
              deletedAt: new Date(),
              deletedBy: actor.uid,
              sourceCollection: VOCABULARY_POOL_COLLECTION,
              archivedWordCount,
            },
          });
          transaction.create(tombstoneRef, {
            archiveId,
            deletedAt: new Date(),
            deletedBy: actor.uid,
          });
          transaction.delete(poolRef);
          transaction.delete(challengeRef);
        },
        { lockOwnerId }
      );
    });
    if (transactionError) throw transactionError;

    console.log(`Vocabulary pool ${poolId} archived and deleted successfully by admin ${actor.uid}`);

    return NextResponse.json({
      success: true,
      message: 'Pool deleted successfully',
    });
  } catch (error) {
    return routeErrorResponse(error, 'delete vocabulary pool');
  }
}
