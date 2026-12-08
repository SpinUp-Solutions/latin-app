import { readCurriculumDocuments } from '@/src/lib/learning-units/curriculum-reads.server';
import type { Firestore } from 'firebase-admin/firestore';
import { LEARNING_UNITS_COLLECTION } from '@/shared/constants/firestore';
import { isLessonDocumentData } from '@/src/lib/learning-units/domain';
import { assertLegacyNormalPlacementAllowedInTransaction } from '@/src/lib/learning-units/learning-path-service';
import { RequestError } from '@/src/lib/domain-error';
import type { LessonUnitType } from '@/src/types/learning-unit';
import { writeCurriculumOrder } from '@/src/lib/learning-units/curriculum-order.server';
interface ReorderUpdate {
  lessonId: string;
  liveOrder: number;
}

export async function reorderLibraryLessons(
  db: Firestore,
  updates: ReorderUpdate[],
  actorId: string,
  requireCompleteLiveScope = false
) {
  await writeCurriculumOrder(db, updates, async (transaction, batch) => {
    const refs = updates.map(update => db.collection(LEARNING_UNITS_COLLECTION).doc(update.lessonId));
    const snapshots = await readCurriculumDocuments(
      transaction,
      refs,
      requireCompleteLiveScope ? ['kind', 'type', '_deletionPending'] : undefined
    );
    const lessonTypes = new Set<LessonUnitType>();

    snapshots.forEach((snapshot, index) => {
      const data = snapshot.data();
      if (!snapshot.exists || !isLessonDocumentData(data) || data._deletionPending) {
        throw new RequestError(404, 'LESSON_NOT_FOUND', `Lesson ${updates[index].lessonId} not found`);
      }
      lessonTypes.add((data.type ?? 'normal') as LessonUnitType);
    });
    if (lessonTypes.size !== 1) {
      throw new RequestError(409, 'LESSON_TYPE_MISMATCH', 'All reordered lessons must have the same lesson type');
    }
    if (lessonTypes.has('normal')) {
      await assertLegacyNormalPlacementAllowedInTransaction(transaction, db);
    }

    if (requireCompleteLiveScope) {
      const [type] = lessonTypes;
      const live = await transaction.get(
        db.collection(LEARNING_UNITS_COLLECTION).where('isLive', '==', true).select('kind', 'type')
      );
      const ids = new Set(
        live.docs
          .filter(doc => {
            const data = doc.data();
            return isLessonDocumentData(data) && (data.type ?? 'normal') === type;
          })
          .map(doc => doc.id)
      );
      if (ids.size !== updates.length || updates.some(update => !ids.has(update.lessonId))) {
        throw new RequestError(409, 'STALE_LESSON_ORDER', 'Include every live lesson of this type exactly once');
      }
    }
    const updatedAt = new Date().toISOString();
    batch.forEach(update => {
      transaction.update(db.collection(LEARNING_UNITS_COLLECTION).doc(update.lessonId), {
        liveOrder: update.liveOrder,
        updatedAt,
        updatedBy: actorId,
      });
    });
    return [];
  });
}
