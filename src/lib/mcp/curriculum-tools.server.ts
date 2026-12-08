import { z } from 'zod';
import { defineTool, docId } from '@/src/lib/mcp/tool.server';
import {
  createCurriculumLesson,
  createLessonSchema,
  editCurriculumLesson,
  lessonView,
  updateLessonSchema,
} from '@/src/lib/mcp/lesson-authoring.server';
import { getLibraryLesson, listLibraryLessons } from '@/src/lib/learning-units/lesson-library.server';
import { reorderLibraryLessons } from '@/src/lib/learning-units/lesson-reorder.server';
import { LearningPathService, LearningPathServiceError } from '@/src/lib/learning-units/learning-path-service';
import { PracticeCategoryService } from '@/src/lib/practice-categories/service';
import {
  practiceLessonTypeSchema,
  listPracticeCategoriesQuerySchema,
  createPracticeCategorySchema,
  updatePracticeCategorySchema,
} from '@/src/lib/practice-categories/schemas';

import type { PracticeCategory, PracticeTag, PracticeCategoryMembership } from '@/src/types/practice-category';

function tagView({ id, name, status, tagOrder }: PracticeTag) {
  return { id, name, status, tagOrder };
}
function categoryView({ id, name, description, status, lessonType, categoryOrder, tags }: PracticeCategory) {
  return { id, name, description, status, lessonType, categoryOrder, tags: tags.map(tagView) };
}
function membershipView({ categoryId, lessonId, lessonOrder, tagIds }: PracticeCategoryMembership) {
  return { categoryId, lessonId, lessonOrder, tagIds };
}

const empty = z.object({}).strict();
const category = z.object({ categoryId: docId }).strict();
const membership = category.extend({ lessonId: docId });
const name = z.string().trim().min(1);
const ids = z.array(docId).refine(values => new Set(values).size === values.length, 'IDs must be unique');
const placement = z.discriminatedUnion('action', [
  z.object({ action: z.literal('add'), unitId: docId, beforeUnitId: docId.optional() }).strict(),
  z.object({ action: z.literal('move'), unitId: docId, beforeUnitId: docId.optional() }).strict(),
  z.object({ action: z.literal('remove'), unitId: docId }).strict(),
]);
function stalePath(message: string): never {
  throw new LearningPathServiceError('STALE_LEARNING_PATH_REVISION', message, 409);
}

export const curriculumTools = [
  defineTool(
    'list_lessons',
    'List lesson titles, types, publication and content counts.',
    true,
    empty,
    async (_, { db }) => (await listLibraryLessons(db)).map(lessonView)
  ),
  defineTool(
    'get_lesson',
    'Read a lesson with its version, pages, exercises and category assignments.',
    true,
    z.object({ lessonId: docId }).strict(),
    async ({ lessonId }, { db }) => lessonView(await getLibraryLesson(db, lessonId))
  ),
  defineTool(
    'create_lesson',
    'Create an unpublished lesson, optionally with pages and exercises. Give each page and item its own ID.',
    false,
    createLessonSchema,
    (input, { db, uid }) => createCurriculumLesson(db, uid, input)
  ),
  defineTool(
    'update_lesson',
    'Edit lesson fields and add, edit or explicitly remove pages and items by ID. Use the version from get_lesson. Item edits merge object fields and replace explicitly supplied arrays.',
    false,
    updateLessonSchema,
    (input, { db, uid }) => editCurriculumLesson(db, uid, input)
  ),
  defineTool(
    'reorder_lessons',
    'Order every live lesson of one type. Use update_learning_path for the canonical path.',
    false,
    z.object({ orderedLessonIds: ids.min(1) }).strict(),
    async ({ orderedLessonIds }, { db, uid }) => {
      await reorderLibraryLessons(
        db,
        orderedLessonIds.map((lessonId, liveOrder) => ({ lessonId, liveOrder })),
        uid,
        true
      );
      return { orderedLessonIds };
    }
  ),
  defineTool(
    'get_learning_path',
    'Read the ordered lesson and test IDs and revision of the learning path.',
    true,
    empty,
    async (_, { db }) => {
      const path = await new LearningPathService(db).getPath();
      return path && { unitIds: path.unitIds, revision: path.revision };
    }
  ),
  defineTool(
    'update_learning_path',
    'Add published lessons or eligible tests, move entries, or explicitly remove entries. Supply beforeUnitId to insert before another entry, or omit it to append.',
    false,
    z.object({ edits: z.array(placement).min(1) }).strict(),
    async ({ edits }, { db, uid }) => {
      const service = new LearningPathService(db);
      const path = await service.getPath();
      if (!path) throw new LearningPathServiceError('LEARNING_PATH_NOT_FOUND', 'The learning path is unavailable', 409);
      const unitIds = [...path.unitIds];
      for (const edit of edits) {
        const index = unitIds.indexOf(edit.unitId);
        if (edit.action === 'add') {
          if (index >= 0) stalePath('This entry is already on the path');
        } else {
          if (index < 0) stalePath('This entry is missing from the path');
          unitIds.splice(index, 1);
        }
        if (edit.action === 'remove') continue;
        const before = edit.beforeUnitId === undefined ? unitIds.length : unitIds.indexOf(edit.beforeUnitId);
        if (before < 0) stalePath('The requested destination entry is missing');
        unitIds.splice(before, 0, edit.unitId);
      }
      const updated = await service.save({ unitIds, expectedRevision: path.revision }, uid, {
        requirePublishedAdditions: true,
      });
      return { unitIds: updated.unitIds, revision: updated.revision };
    }
  ),
  defineTool(
    'list_categories',
    'List practice categories and their tags, optionally filtered by lesson type or status.',
    true,
    listPracticeCategoriesQuerySchema,
    async (input, { db }) => (await new PracticeCategoryService(db).listCategories(input)).map(categoryView)
  ),
  defineTool(
    'list_category_lessons',
    'List lessons, order and assigned tags for one practice category.',
    true,
    category,
    async ({ categoryId }, { db }) =>
      (await new PracticeCategoryService(db).getCategoryLessons(categoryId)).lessons.map(lessonView)
  ),
  defineTool(
    'list_available_lessons_for_category',
    'Find eligible lessons that can be added to a practice category.',
    true,
    category,
    async ({ categoryId }, { db }) =>
      (await new PracticeCategoryService(db).getAvailableCategoryLessons(categoryId)).map(lessonView)
  ),
  defineTool(
    'create_category',
    'Create a named practice category for a lesson type.',
    false,
    createPracticeCategorySchema,
    async (input, { db, uid }) => categoryView(await new PracticeCategoryService(db).createCategory(input, uid))
  ),
  defineTool(
    'update_category',
    'Rename a practice category or edit its description.',
    false,
    category
      .extend({ name: name.optional(), description: z.string().optional() })
      .refine(value => value.name !== undefined || value.description !== undefined, 'Supply a name or description'),
    async ({ categoryId, ...changes }, { db, uid }) =>
      categoryView(
        await new PracticeCategoryService(db).updateCategory(
          categoryId,
          updatePracticeCategorySchema.parse(changes),
          uid
        )
      )
  ),
  defineTool(
    'reorder_categories',
    'Set the order of every active category for one practice lesson type.',
    false,
    z.object({ lessonType: practiceLessonTypeSchema, orderedCategoryIds: ids }).strict(),
    async ({ lessonType, orderedCategoryIds }, { db, uid }) =>
      (await new PracticeCategoryService(db).reorderCategories(lessonType, orderedCategoryIds, uid)).map(categoryView)
  ),
  defineTool(
    'add_lesson_to_category',
    'Assign one eligible lesson to a practice category.',
    false,
    membership,
    async ({ categoryId, lessonId }, { db, uid }) =>
      (await new PracticeCategoryService(db).addLessons(categoryId, [lessonId], uid)).map(membershipView)
  ),
  defineTool(
    'remove_lesson_from_category',
    'Remove a lesson’s membership in one practice category.',
    false,
    membership,
    async ({ categoryId, lessonId }, { db, uid }) => ({
      removed: await new PracticeCategoryService(db).removeLesson(categoryId, lessonId, uid),
    })
  ),
  defineTool(
    'set_lesson_tags',
    'Add or remove specific tags from a lesson in one category. Other assigned tags are preserved.',
    false,
    membership
      .extend({ add: ids.optional(), remove: ids.optional() })
      .refine(
        input =>
          Boolean(input.add?.length || input.remove?.length) && !input.add?.some(id => input.remove?.includes(id)),
        'Supply distinct tags to add or remove'
      ),
    async ({ categoryId, lessonId, add, remove }, { db, uid }) =>
      membershipView(
        await new PracticeCategoryService(db).replaceMembershipTags(
          categoryId,
          lessonId,
          { add: add ?? [], remove: remove ?? [] },
          uid
        )
      )
  ),
  defineTool(
    'reorder_category_lessons',
    'Set the order of all lessons assigned to a category.',
    false,
    category.extend({ orderedLessonIds: ids }),
    async ({ categoryId, orderedLessonIds }, { db, uid }) =>
      (await new PracticeCategoryService(db).reorderLessons(categoryId, orderedLessonIds, uid)).map(membershipView)
  ),
  defineTool(
    'create_tag',
    'Create a named tag in a practice category.',
    false,
    category.extend({ name }),
    async ({ categoryId, name }, { db, uid }) =>
      tagView(await new PracticeCategoryService(db).createTag(categoryId, { name }, uid))
  ),
  defineTool(
    'update_tag',
    'Rename a tag in a practice category.',
    false,
    category.extend({ tagId: docId, name }),
    async ({ categoryId, tagId, name }, { db, uid }) =>
      tagView(await new PracticeCategoryService(db).updateTag(categoryId, tagId, { name }, uid))
  ),
  defineTool(
    'reorder_tags',
    'Set the order of every active tag in a category.',
    false,
    category.extend({ orderedTagIds: ids }),
    async ({ categoryId, orderedTagIds }, { db, uid }) =>
      (await new PracticeCategoryService(db).reorderTags(categoryId, orderedTagIds, uid)).map(tagView)
  ),
];
