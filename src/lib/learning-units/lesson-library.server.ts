import type { Firestore } from 'firebase-admin/firestore';
import { LEARNING_UNITS_COLLECTION } from '@/shared/constants/firestore';
import type { Lesson } from '@/src/types/lesson';
import { isLessonDocumentData } from '@/src/lib/learning-units/domain';
import { LESSON_SUMMARY_FIELDS, toLessonSummary } from '@/src/utils/lessonSummary';
import { PracticeCategoryService } from '@/src/lib/practice-categories/service';
import { firestoreDocumentIdSchema } from '@/src/lib/learning-units/schemas';
import { RequestError } from '@/src/lib/domain-error';

export async function getLibraryLesson(db: Firestore, id: string) {
  const lessonId = firestoreDocumentIdSchema.parse(id);
  const snapshot = await db.collection(LEARNING_UNITS_COLLECTION).doc(lessonId).get();
  const data = snapshot.data();
  if (!isLessonDocumentData(data) || data._deletionPending)
    throw new RequestError(404, 'LESSON_NOT_FOUND', 'Lesson not found');
  const assignments = (await new PracticeCategoryService(db).getAssignmentsForLessonIds([lessonId])).get(lessonId)!;
  return {
    ...data,
    id: snapshot.id,
    practiceCategorySelections: assignments.practiceCategorySelections,
    practiceCategoryIds: assignments.practiceCategoryIds,
    practiceCategories: assignments.practiceCategories,
  };
}

export async function listLibraryLessons(db: Firestore) {
  const snapshot = await db
    .collection(LEARNING_UNITS_COLLECTION)
    .orderBy('updatedAt', 'desc')
    .select(...LESSON_SUMMARY_FIELDS, '_deletionPending')
    .get();

  const lessonDocs = snapshot.docs.filter(doc => isLessonDocumentData(doc.data()) && !doc.data()._deletionPending);
  const lessons = await Promise.all(
    lessonDocs.map(async doc => {
      const data = doc.data() as Partial<Lesson>;

      if (data.totalPages === undefined || data.totalItems === undefined || data.totalExercises === undefined) {
        const fullDoc = await doc.ref.get();
        const fullData = fullDoc.data();
        return isLessonDocumentData(fullData) && !fullData._deletionPending
          ? toLessonSummary(doc.id, fullData as Partial<Lesson>)
          : null;
      }

      return toLessonSummary(doc.id, data);
    })
  );
  const lessonSummaries = lessons.filter((lesson): lesson is NonNullable<typeof lesson> => lesson !== null);

  const assignments = await new PracticeCategoryService(db).getAssignmentsForLessonIds(
    lessonSummaries.map(lesson => lesson.id)
  );
  return lessonSummaries.map(lesson => {
    const assignment = assignments.get(lesson.id)!;
    return {
      ...lesson,
      practiceCategorySelections: assignment.practiceCategorySelections,
      practiceCategoryIds: assignment.practiceCategoryIds,
      practiceCategories: assignment.practiceCategories,
    };
  });
}
