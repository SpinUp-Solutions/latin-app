import { lessonItemFields } from '@/src/lib/mcp/lesson-fields.server';
import { z } from 'zod';
import type { Firestore } from 'firebase-admin/firestore';
import { LEARNING_UNITS_COLLECTION } from '@/shared/constants/firestore';
import { CONTENT_TYPE_METADATA, isExerciseType } from '@/src/lib/content/registry';
import { RequestError } from '@/src/lib/domain-error';
import { isLessonDocumentData, withLegacyLearningUnitDefaults } from '@/src/lib/learning-units/domain';
import { lessonUnitDocumentSchema } from '@/src/lib/learning-units/schemas';
import { parseLessonSaveInput, saveLessonInTransaction } from '@/src/lib/learning-units/lesson-save.server';
import { runVocabularyContentMutation } from '@/src/lib/vocabulary-pools/sync-lock.server';
import { LESSON_UNIT_TYPES } from '@/src/types/learning-unit';
import { validateActiveTestExerciseConfiguration } from '@/src/lib/tests/active-exercise-validation';
import { docId } from '@/src/lib/mcp/tool.server';

const object = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const itemFields = lessonItemFields.strict();
const item = itemFields.extend({ id: docId, type: z.enum(CONTENT_TYPE_METADATA.map(row => row.type)) });
const pageFields = z
  .object({
    title: z.string().optional(),
    autoAdvance: z.object({ enabled: z.boolean(), delay: z.number().nonnegative() }).strict().optional(),
  })
  .strict();
const page = pageFields.extend({ id: docId, items: z.array(item) });
const fields = z
  .object({
    title: z.string().trim().min(1),
    description: z.string().optional(),
    vocabulary_pool: docId.nullable().optional(),
    showWordSearch: z.boolean().optional(),
  })
  .strict();

export const createLessonSchema = fields.extend({ type: z.enum(LESSON_UNIT_TYPES), pages: z.array(page).optional() });
const edit = z.discriminatedUnion('action', [
  z.object({ action: z.literal('add_page'), page }).strict(),
  z.object({ action: z.literal('edit_page'), pageId: docId, changes: pageFields }).strict(),
  z.object({ action: z.literal('remove_page'), pageId: docId }).strict(),
  z.object({ action: z.literal('add_item'), pageId: docId, item }).strict(),
  z.object({ action: z.literal('edit_item'), pageId: docId, itemId: docId, changes: itemFields }).strict(),
  z.object({ action: z.literal('remove_item'), pageId: docId, itemId: docId }).strict(),
]);
export const updateLessonSchema = z
  .object({
    lessonId: docId,
    expectedVersion: z.number().int().nonnegative(),
    changes: fields
      .partial()
      .extend({ type: z.enum(LESSON_UNIT_TYPES).optional() })
      .optional(),
    edits: z.array(edit).min(1).optional(),
  })
  .strict()
  .refine(input => Boolean(input.edits || Object.keys(input.changes ?? {}).length), 'Supply at least one edit');

function validateItem(value: Record<string, unknown>) {
  const issues = validateActiveTestExerciseConfiguration(value);
  if (issues.length) throw new RequestError(400, 'LESSON_INVALID', issues[0].message);
  if ((value.type === 'text' || value.type === 'emphasis') && typeof value.content !== 'string')
    throw new RequestError(400, 'LESSON_INVALID', 'A text block requires content');
  if (
    value.type === 'table' &&
    (!object(value.tableData) || !Array.isArray(value.tableData.columns) || !Array.isArray(value.tableData.rows))
  )
    throw new RequestError(400, 'LESSON_INVALID', 'A table requires columns and rows');
  if (
    value.type === 'listening-passage' &&
    (!object(value.data) || typeof value.data.latinText !== 'string' || typeof value.data.translation !== 'string')
  )
    throw new RequestError(400, 'LESSON_INVALID', 'A listening passage requires Latin text and a translation');
  if (value.type === 'vocabulary' && !Array.isArray(value.vocabularyItems))
    throw new RequestError(400, 'LESSON_INVALID', 'A vocabulary block requires vocabulary items');
}
function newItem(value: z.infer<typeof item>) {
  const result = isExerciseType(value.type)
    ? { instructions: '', ...value, feedbackConfig: { escalationLevels: [], ...value.feedbackConfig } }
    : value;
  validateItem(result);
  return result;
}
function newPage(value: z.infer<typeof page>) {
  return { ...value, items: value.items.map(newItem) };
}

function mergeFields(current: Record<string, unknown>, changes: Record<string, unknown>): Record<string, unknown> {
  const merged = { ...current };
  for (const [key, value] of Object.entries(changes)) {
    const previous = current[key];
    if (Array.isArray(previous) && Array.isArray(value)) {
      // Retained entries may have audio or legacy renderer fields that are
      // deliberately omitted from the tool's view.
      const byId = new Map(
        previous
          .filter(object)
          .filter(entry => typeof entry.id === 'string')
          .map(entry => [entry.id, entry])
      );
      merged[key] = value.map(entry => {
        const original = object(entry) ? byId.get(entry.id) : undefined;
        return original && object(entry) ? mergeFields(original, entry) : entry;
      });
    } else merged[key] = object(previous) && object(value) ? mergeFields(previous, value) : value;
  }
  return merged;
}
function missingTarget(): never {
  throw new RequestError(409, 'LESSON_EDIT_TARGET_MISSING', 'Page or item has changed. Read the lesson again.');
}

export async function createCurriculumLesson(db: Firestore, uid: string, input: z.infer<typeof createLessonSchema>) {
  const id = db.collection(LEARNING_UNITS_COLLECTION).doc().id;
  const parsed = parseLessonSaveInput({ ...input, id, pages: input.pages?.map(newPage) ?? [] });
  return runVocabularyContentMutation(db, async tx => {
    const { lesson } = await saveLessonInTransaction(tx, db, parsed, uid, 'create');
    return { id: lesson.id, version: lesson.version, isLive: lesson.isLive };
  });
}

export async function editCurriculumLesson(db: Firestore, uid: string, input: z.infer<typeof updateLessonSchema>) {
  return runVocabularyContentMutation(db, async tx => {
    const snapshot = await tx.get(db.collection(LEARNING_UNITS_COLLECTION).doc(input.lessonId));
    const data = snapshot.data();
    if (!isLessonDocumentData(data) || data._deletionPending)
      throw new RequestError(404, 'LESSON_NOT_FOUND', 'Lesson not found');
    const stored = lessonUnitDocumentSchema.safeParse(withLegacyLearningUnitDefaults(data, snapshot.id));
    if (!stored.success || stored.data.id !== snapshot.id)
      throw new RequestError(409, 'INVALID_LESSON_DATA', 'The stored lesson needs repair');
    if ((stored.data.version ?? 0) !== input.expectedVersion)
      throw new RequestError(409, 'STALE_LESSON_VERSION', 'Read the lesson again before editing');
    const newType = input.changes?.type;
    if (
      stored.data.isLive &&
      newType &&
      newType !== stored.data.type &&
      (newType === 'normal' || stored.data.type === 'normal')
    ) {
      throw new RequestError(
        409,
        'LESSON_PLACEMENT_CHANGE',
        'Change the delivery type of a published lesson in the admin UI'
      );
    }
    const pages = stored.data.pages;
    for (const op of input.edits ?? []) {
      if (op.action === 'add_page') {
        pages.push(newPage(op.page));
        continue;
      }
      const index = pages.findIndex(page => page.id === op.pageId);
      if (index < 0) missingTarget();
      const page = pages[index];
      switch (op.action) {
        case 'edit_page':
          Object.assign(page, op.changes);
          break;
        case 'remove_page':
          pages.splice(index, 1);
          break;
        case 'add_item':
          page.items.push(newItem(op.item));
          break;
        default: {
          const index = page.items.findIndex(item => item.id === op.itemId);
          if (index < 0) missingTarget();
          if (op.action === 'remove_item') page.items.splice(index, 1);
          else {
            const previous = page.items[index];
            const next = { ...previous, ...mergeFields(previous, op.changes) };
            validateItem(next);
            page.items[index] = next;
          }
        }
      }
    }
    const parsed = parseLessonSaveInput({ ...stored.data, ...input.changes, pages });
    const { lesson } = await saveLessonInTransaction(tx, db, parsed, uid, 'update');
    return { id: lesson.id, version: lesson.version };
  });
}

const lessonSummaryView = z.object({
  id: docId,
  title: z.string(),
  description: z.string().optional(),
  type: z.enum(LESSON_UNIT_TYPES).optional(),
  isLive: z.boolean().optional(),
  liveOrder: z.number().nullable().optional(),
  vocabulary_pool: docId.nullable().optional(),
  version: z.number().int().nonnegative().default(0),
  showWordSearch: z.boolean().optional(),
  totalPages: z.number().optional(),
  totalExercises: z.number().optional(),
  totalItems: z.number().optional(),
  practiceCategorySelections: z.array(z.object({ categoryId: docId, tagIds: z.array(docId) })).optional(),
  lessonOrder: z.number().optional(),
  tagIds: z.array(docId).optional(),
  pages: z
    .array(
      pageFields.strip().extend({ id: docId, items: z.array(lessonItemFields.extend({ id: docId, type: z.string() })) })
    )
    .optional(),
});
export function lessonView(raw: Record<string, unknown>) {
  const view = lessonSummaryView.safeParse(raw);
  if (!view.success) throw new RequestError(409, 'INVALID_LESSON_DATA', 'The stored lesson needs repair');
  return view.data;
}
