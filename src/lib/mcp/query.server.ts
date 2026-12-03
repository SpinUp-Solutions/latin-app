import { createHash } from 'node:crypto';
import {
  FieldPath,
  Timestamp,
  type DocumentSnapshot,
  type Query,
  type QueryDocumentSnapshot,
} from 'firebase-admin/firestore';
import { z } from 'zod';
import * as C from '@/shared/constants/firestore';
import { MAX_GENERATED_FILTER_OPERANDS } from '@/src/config/generatedExerciseLimits';
import { RequestError } from '@/src/lib/domain-error';
import { defineTool, docId } from '@/src/lib/mcp/tool.server';

// Only scalar content fields and arrays of scalars. No document paths, actor identities,
// nested authoring maps, feedback diagnostics or attachment metadata can be selected or tested.
const fieldsByCollection = {
  [C.VOCABULARY_WORDS_COLLECTION]: [
    'word',
    'part_of_speech',
    'translation',
    'definitions',
    'type',
    'sort_key',
    'declension',
    'conjugation',
    'createdAt',
    'updatedAt',
  ],
  [C.VOCABULARY_POOL_COLLECTION]: [
    'name',
    'description',
    'wordDocIds',
    'sourcePoolIds',
    'metadata.wordCount',
    'metadata.tags',
    'metadata.difficulty',
    'metadata.isActive',
  ],
  [C.LEARNING_UNITS_COLLECTION]: [
    'kind',
    'type',
    'title',
    'description',
    'vocabulary_pool',
    'version',
    'isLive',
    'liveOrder',
    'totalPages',
    'totalExercises',
    'updatedAt',
  ],
  [C.LEARNING_PATHS_COLLECTION]: ['unitIds', 'revision', 'updatedAt'],
  [C.PRACTICE_CATEGORIES_COLLECTION]: ['name', 'description', 'lessonType', 'status', 'categoryOrder'],
  [C.PRACTICE_CATEGORY_MEMBERSHIPS_COLLECTION]: ['categoryId', 'lessonId', 'lessonOrder', 'tagIds'],
  [C.TEST_VERSIONS_COLLECTION]: [
    'name',
    'vocabularyPoolId',
    'totalPages',
    'totalExercises',
    'totalPoints',
    'updatedAt',
  ],
  [C.TEST_VERSION_DRAFTS_COLLECTION]: ['testId', 'name', 'vocabularyPoolId', 'updatedAt'],
  [C.MOCK_TESTS_COLLECTION]: [
    'versionId',
    'title',
    'description',
    'status',
    'isLive',
    'mockOrder',
    'passingPercentage',
  ],
  [C.MOCK_TEST_ORDERING_COLLECTION]: ['revision', 'updatedAt'],
  [C.VOCABULARY_WORD_REQUESTS_COLLECTION]: ['sourceText', 'status', 'approvedWordId', 'createdAt', 'updatedAt'],
  [C.VOCABULARY_WORD_UPDATE_REQUESTS_COLLECTION]: [
    'status',
    'wordId',
    'reason',
    'summary.word',
    'summary.part_of_speech',
    'summary.translation',
    'createdAt',
    'updatedAt',
  ],
  [C.STUDENT_FEEDBACK_COLLECTION]: [
    'type',
    'severity',
    'areas',
    'description',
    'comments',
    'rating',
    'status',
    'archived',
    'createdAt',
    'updatedAt',
    'lesson.id',
  ],
};
type Collection = keyof typeof fieldsByCollection;
const collectionNames = Object.keys(fieldsByCollection) as [Collection, ...Collection[]];
const arrayFields = new Set([
  'definitions',
  'wordDocIds',
  'sourcePoolIds',
  'metadata.tags',
  'unitIds',
  'tagIds',
  'areas',
]);
const scalar = z.union([z.string().max(4096), z.number().finite(), z.boolean(), z.null()]);
const fieldName = z.string().min(1).max(64);
const inputSchema = z.strictObject({
  collection: z.enum(collectionNames),
  fields: z
    .array(fieldName)
    .min(1)
    .max(20)
    .optional()
    .describe('Field names to return. Omit for all allowed fields. Every row includes id.'),
  where: z
    .array(
      z.strictObject({
        field: fieldName,
        op: z.enum(['==', '>', '>=', '<', '<=', 'in', 'array-contains']),
        value: z.union([scalar, z.array(scalar).min(1).max(300)]),
      })
    )
    .max(6)
    .default([]),
  orderBy: z.strictObject({ field: fieldName, direction: z.enum(['asc', 'desc']).default('asc') }).optional(),
  limit: z.number().int().min(1).max(100).default(25),
  cursor: z.string().max(12000).optional(),
});
type Input = z.output<typeof inputSchema>;
const invalid = (message: string) => new RequestError(400, 'MCP_QUERY_INVALID', message);

type OrderValue = null | boolean | number | Timestamp | string;
function orderValue(value: unknown): OrderValue {
  if (
    value === null ||
    typeof value === 'string' ||
    typeof value === 'boolean' ||
    (typeof value === 'number' && Number.isFinite(value)) ||
    value instanceof Timestamp
  )
    return value;
  throw new RequestError(409, 'MCP_QUERY_FIELD_INVALID', 'A content field has an unexpected stored value.');
}
function outputValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(item => outputScalar(item));
  return outputScalar(value);
}
function outputScalar(value: unknown) {
  const valid = orderValue(value);
  return valid instanceof Timestamp ? valid.toDate().toISOString() : valid;
}
function compare(a: OrderValue, b: OrderValue) {
  const rank = (v: OrderValue) =>
    v === null ? 0 : typeof v === 'boolean' ? 1 : typeof v === 'number' ? 2 : v instanceof Timestamp ? 3 : 4;
  if (rank(a) !== rank(b)) return rank(a) - rank(b);
  if (typeof a === 'string' && typeof b === 'string') return Buffer.compare(Buffer.from(a), Buffer.from(b));
  if (a instanceof Timestamp && b instanceof Timestamp) return a.seconds - b.seconds || a.nanoseconds - b.nanoseconds;
  return Number(a) - Number(b);
}

function plan(input: Input) {
  const allowed = ['id', ...fieldsByCollection[input.collection]];
  const fields = input.fields ?? allowed;
  const range = input.where.find(f => ['<', '<=', '>', '>='].includes(f.op));
  const order = input.orderBy?.field ?? range?.field ?? 'id';
  for (const field of [...fields, ...input.where.map(filter => filter.field), order]) {
    if (!allowed.includes(field)) throw invalid(`Fields available for ${input.collection}: ${allowed.join(', ')}.`);
  }
  if (arrayFields.has(order)) throw invalid('Sort on a scalar field.');
  const inFilters = input.where.filter(f => f.op === 'in');
  if (inFilters.length > 1 || input.where.filter(f => f.op === 'array-contains').length > 1)
    throw invalid('Use at most one in filter and one array-contains filter.');
  for (const filter of input.where) {
    if ((filter.op === 'in') !== Array.isArray(filter.value)) throw invalid('Only in accepts a list of values.');
    if (arrayFields.has(filter.field) !== (filter.op === 'array-contains'))
      throw invalid('Use array-contains for list fields.');
    if (filter.field === 'id') {
      const ids = Array.isArray(filter.value) ? filter.value : [filter.value];
      ids.forEach(id => docId.parse(id));
    }
    if (['<', '<=', '>', '>='].includes(filter.op) && filter.field !== order)
      throw invalid('Sort by the field used in the range filter.');
  }
  const chunks: Input['where'][] = [];
  if (inFilters.length) {
    const filter = inFilters[0];
    const values = [...new Set(filter.value as z.output<typeof scalar>[])];
    for (let i = 0; i < values.length; i += MAX_GENERATED_FILTER_OPERANDS) {
      chunks.push([
        ...input.where.filter(f => f !== filter),
        { ...filter, value: values.slice(i, i + MAX_GENERATED_FILTER_OPERANDS) },
      ]);
    }
  } else chunks.push(input.where);
  return { fields, chunks, order, direction: input.orderBy?.direction ?? ('asc' as const) };
}

function cursorSignature(input: Input) {
  return createHash('sha256')
    .update(JSON.stringify([input.collection, input.where, input.orderBy ?? null, input.fields ?? null]))
    .digest('base64url');
}

export const queryTool = defineTool(
  'query',
  'Find teaching content by field, including pools whose direct wordDocIds contain a word ID. For inherited words, follow the source pool relationships with find_pool_usages. Use the same query with nextCursor to continue. Allowed fields by collection: ' +
    Object.entries(fieldsByCollection)
      .map(([name, fields]) => name + ' (' + fields.join(', ') + ')')
      .join('; '),
  true,
  inputSchema,
  async (input, { db }) => {
    const { fields, chunks, order, direction } = plan(input);
    const collection = db.collection(input.collection);
    const signature = cursorSignature(input);
    const path = (field: string) => (field === 'id' ? FieldPath.documentId() : field);
    let after: DocumentSnapshot | undefined;
    if (input.cursor !== undefined) {
      try {
        const [, id, seconds, nanoseconds] = z
          .tuple([z.literal(signature), docId, z.number().int(), z.number().int()])
          .parse(JSON.parse(Buffer.from(input.cursor, 'base64url').toString()));
        [after] = await db.getAll(collection.doc(id), { fieldMask: order === 'id' ? [] : [order] });
        if (after.updateTime?.seconds !== seconds || after.updateTime.nanoseconds !== nanoseconds)
          throw invalid('The cursor is stale. Start this query again.');
      } catch (error) {
        if (error instanceof SyntaxError || error instanceof z.ZodError)
          throw invalid('This cursor does not match the query.');
        throw error;
      }
      if (!after?.exists || (order !== 'id' && after.get(order) === undefined))
        throw invalid('The cursor is stale. Start this query again.');
    }

    const projection = [...new Set([...fields, order, '_deletionPending', '_creationPending'])].filter(f => f !== 'id');
    const pages = await Promise.all(
      chunks.map(async filters => {
        let q: Query = collection;
        for (const filter of filters) q = q.where(path(filter.field), filter.op, filter.value);
        q = q.orderBy(path(order), direction);
        if (order !== 'id') q = q.orderBy(FieldPath.documentId(), direction);
        if (after) q = q.startAfter(after);
        try {
          return (
            await q
              .select(...projection)
              .limit(input.limit + 1)
              .get()
          ).docs;
        } catch (error) {
          if (error && typeof error === 'object' && 'code' in error && error.code === 9)
            throw invalid('This combination needs a database index. Try fewer filters or a different sort.');
          throw error;
        }
      })
    );
    const rows = [...new Map(pages.flat().map(doc => [doc.id, doc])).values()];
    if (pages.length > 1) {
      const key = (doc: QueryDocumentSnapshot) => (order === 'id' ? doc.id : orderValue(doc.get(order)));
      rows.sort((a, b) => (compare(key(a), key(b)) || compare(a.id, b.id)) * (direction === 'asc' ? 1 : -1));
    }
    const scanned = rows.slice(0, input.limit);
    const documents = scanned
      .filter(doc => !doc.get('_deletionPending') && !doc.get('_creationPending'))
      .map(doc => {
        const entries = fields
          .filter(f => f !== 'id' && doc.get(f) !== undefined)
          .map(f => [f, outputValue(doc.get(f))]);
        return { id: doc.id, ...Object.fromEntries(entries) };
      });
    const last = scanned[scanned.length - 1];
    const nextCursor =
      rows.length > scanned.length
        ? Buffer.from(
            JSON.stringify([signature, last.id, last.updateTime.seconds, last.updateTime.nanoseconds])
          ).toString('base64url')
        : null;
    return { documents, nextCursor };
  }
);
