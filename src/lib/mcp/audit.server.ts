import { createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import {
  Timestamp,
  type DocumentData,
  type DocumentReference,
  type Transaction,
  type Precondition,
  type ReadOnlyTransactionOptions,
  type ReadWriteTransactionOptions,
} from 'firebase-admin/firestore';
import * as collections from '@/shared/constants/firestore';
import { RequestError } from '@/src/lib/domain-error';
import { estimateFirestoreDocumentBytes } from '@/src/lib/tests/firestore-size';
import { CONTENT_SYNC_LOCK_COLLECTION, CONTENT_SYNC_LOCK_ID } from '@/src/lib/vocabulary-pools/sync-lock.server';
import {
  VOCABULARY_CONTENT_STATE_COLLECTION,
  VOCABULARY_CONTENT_STATE_ID,
} from '@/src/lib/vocabulary-pools/content-revision.server';
import { expectedToolError, type McpToolContext, type TeacherTool } from '@/src/lib/mcp/tool.server';

const authoredCollections = new Set([
  collections.VOCABULARY_WORDS_COLLECTION,
  collections.VOCABULARY_POOL_COLLECTION,
  collections.VOCABULARY_WORD_REQUESTS_COLLECTION,
  collections.VOCABULARY_WORD_UPDATE_REQUESTS_COLLECTION,
  collections.LEARNING_UNITS_COLLECTION,
  collections.LEARNING_PATHS_COLLECTION,
  collections.PRACTICE_CATEGORIES_COLLECTION,
  collections.PRACTICE_CATEGORY_MEMBERSHIPS_COLLECTION,
  collections.TEST_VERSIONS_COLLECTION,
  collections.TEST_VERSION_DRAFTS_COLLECTION,
  collections.MOCK_TESTS_COLLECTION,
  collections.MOCK_TEST_ORDERING_COLLECTION,
  collections.STUDENT_FEEDBACK_COLLECTION,
]);

type Fields = Record<string, unknown>;
type Mutation = {
  ref: DocumentReference;
  method: 'create' | 'set' | 'update' | 'delete';
  fields: DocumentData;
  merge: boolean;
  write: () => void;
};

function isMap(value: unknown): value is Fields {
  return (
    typeof value === 'object' &&
    value !== null &&
    (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null)
  );
}

function auditValue(value: unknown, asJson = false): unknown {
  if (!asJson && (value instanceof Timestamp || value instanceof Date)) return value;
  if (value instanceof Timestamp)
    return { firestoreType: 'timestamp', seconds: value.seconds, nanoseconds: value.nanoseconds };
  if (value instanceof Date)
    return {
      firestoreType: 'timestamp',
      seconds: Math.floor(value.getTime() / 1000),
      nanoseconds: value.getUTCMilliseconds() * 1_000_000,
    };
  if (value === null || typeof value === 'number' || typeof value === 'string' || typeof value === 'boolean')
    return value;
  if (Array.isArray(value)) return value.map(item => auditValue(item, asJson));
  if (!isMap(value)) throw new Error('Unsupported value in audited content');
  return Object.fromEntries(Object.entries(value).map(([field, entry]) => [field, auditValue(entry, asJson)]));
}

function mergeFields(current: Fields, patch: Fields): Fields {
  return Object.fromEntries([
    ...Object.entries(current),
    ...Object.entries(patch).map(([k, v]) => {
      const previous = Object.hasOwn(current, k) ? current[k] : undefined;
      return [k, isMap(previous) && isMap(v) && Object.keys(v).length ? mergeFields(previous, v) : v];
    }),
  ]);
}

function withField(current: Fields, path: string[], value: unknown): Fields {
  const [field, ...rest] = path;
  const previous = Object.hasOwn(current, field) ? current[field] : undefined;
  return { ...current, [field]: rest.length ? withField(isMap(previous) ? previous : {}, rest, value) : value };
}

function afterMutation(before: Fields | null, op: Mutation): Fields | null {
  if (op.method === 'delete') return null;
  const fields = auditValue(op.fields) as Fields;
  if (op.method === 'update') {
    return Object.entries(fields).reduce((doc, [key, val]) => withField(doc, key.split('.'), val), before ?? {});
  }
  return op.merge ? mergeFields(before ?? {}, fields) : fields;
}

function allowedMutation({ ref, method }: Mutation) {
  const [root, , sub] = ref.path.split('/');
  const parts = ref.path.split('/').length;
  if (ref.path === CONTENT_SYNC_LOCK_COLLECTION + '/' + CONTENT_SYNC_LOCK_ID) return;
  if (method === 'delete' && !(parts === 2 && root === collections.PRACTICE_CATEGORY_MEMBERSHIPS_COLLECTION)) {
    throw new RequestError(403, 'MCP_TOOL_RESTRICTED', 'This connection cannot delete content.');
  }
  if (
    parts === 2 &&
    (authoredCollections.has(root) ||
      ref.path === VOCABULARY_CONTENT_STATE_COLLECTION + '/' + VOCABULARY_CONTENT_STATE_ID)
  )
    return;
  if (
    parts === 4 &&
    ((root === collections.STUDENT_FEEDBACK_COLLECTION &&
      sub === collections.STUDENT_FEEDBACK_ACTIVITY_SUBCOLLECTION) ||
      (root === collections.VOCABULARY_WORD_UPDATE_REQUESTS_COLLECTION &&
        sub === collections.VOCABULARY_WORD_UPDATE_REQUEST_NOTES_SUBCOLLECTION))
  )
    return;
  throw new RequestError(403, 'MCP_TOOL_RESTRICTED', 'This document is outside the teacher connection.');
}

// Store small snapshots inline. A compressed JSON snapshot also handles Firestore's nesting depth
// and direct-array-in-array restrictions. If it still exceeds its allocation, retain a fingerprint.
const emptyDocumentBytes = estimateFirestoreDocumentBytes({});
function packed(value: unknown, budget: number): unknown {
  if (value === null) return null;
  let depth = 0;
  let invalidNesting = false;
  function checkDepth(v: unknown, level: number, arrayParent: boolean) {
    if (!v || typeof v !== 'object') return;
    depth = Math.max(depth, level);
    if (arrayParent && Array.isArray(v)) invalidNesting = true;
    Object.values(v).forEach(item => checkDepth(item, level + 1, Array.isArray(v)));
  }
  checkDepth(value, 1, false);
  if (depth <= 15 && !invalidNesting && estimateFirestoreDocumentBytes({ value }) - emptyDocumentBytes < budget)
    return value;
  const json = JSON.stringify(auditValue(value, true));
  const compressed = gzipSync(json).toString('base64');
  if (compressed.length + 128 < budget) return { encoding: 'gzip+base64-json', data: compressed };
  return { truncated: true, bytes: Buffer.byteLength(json), sha256: createHash('sha256').update(json).digest('hex') };
}

// Domain services receive the same Firestore API they use in the admin UI. Defer their transaction
// writes until the before images have been read. The SDK retries the whole callback, including
// the audit, under contention. All document and query reads still execute on the real transaction.
async function captureTransaction<T>(
  transaction: Transaction,
  work: (tx: Transaction) => Promise<T>,
  step: DocumentReference,
  first: boolean
): Promise<T> {
  const mutations: Mutation[] = [];
  function queue(
    ref: DocumentReference,
    method: Mutation['method'],
    fields: DocumentData,
    write: () => void,
    merge = false
  ) {
    if (method === 'update' && !isMap(fields)) throw new Error('Audited updates require a field map');
    const mutation = { ref, method, fields, write, merge };
    allowedMutation(mutation);
    mutations.push(mutation);
    return wrapped;
  }
  const writes = {
    create: (ref: DocumentReference, fields: DocumentData) =>
      queue(ref, 'create', fields, () => transaction.create(ref, fields)),
    set: (ref: DocumentReference, fields: DocumentData, options?: { merge: true }) => {
      if (options && options.merge !== true) throw new Error('Unsupported audited set options');
      return queue(
        ref,
        'set',
        fields,
        () => (options ? transaction.set(ref, fields, options) : transaction.set(ref, fields)),
        !!options
      );
    },
    update: (ref: DocumentReference, fields: DocumentData, precondition?: Precondition) => {
      return queue(ref, 'update', fields, () =>
        precondition ? transaction.update(ref, fields, precondition) : transaction.update(ref, fields)
      );
    },
    delete: (ref: DocumentReference, precondition?: Precondition) =>
      queue(ref, 'delete', {}, () => transaction.delete(ref, precondition)),
  };
  const wrapped: Transaction = new Proxy(transaction, {
    get(target, key) {
      if (Object.hasOwn(writes, key)) return writes[key as keyof typeof writes];
      const member = Reflect.get(target, key);
      return typeof member === 'function' ? member.bind(target) : member;
    },
  });
  const result = await work(wrapped);
  const documents = new Map<string, { ref: DocumentReference; changes: Mutation[] }>();
  for (const op of mutations) {
    if (op.ref.parent.id === CONTENT_SYNC_LOCK_COLLECTION) continue;
    const target = documents.get(op.ref.path) ?? { ref: op.ref, changes: [] };
    target.changes.push(op);
    documents.set(op.ref.path, target);
  }
  if (documents.size) {
    if (mutations.length >= 500)
      throw new RequestError(409, 'MCP_TRANSACTION_TOO_LARGE', 'This edit exceeds the database transaction size.');
    const targets = [];
    const refs = [...documents.values()].map(item => item.ref);
    const budget = Math.floor((600 * 1024) / (refs.length * 2));
    for (let i = 0; i < refs.length; i += 100) {
      const snapshots = await transaction.getAll(...refs.slice(i, i + 100));
      for (const snapshot of snapshots) {
        const before = snapshot.exists ? (auditValue(snapshot.data()) as Fields) : null;
        if (before?._deletionPending)
          throw new RequestError(409, 'MCP_DELETION_PENDING', 'This record is being deleted.');
        const changes = documents.get(snapshot.ref.path)!.changes;
        const after = changes.reduce<Fields | null>(afterMutation, before);
        targets.push({
          collection: snapshot.ref.parent.path,
          docId: snapshot.id,
          before: packed(before, budget),
          after: packed(after, budget),
        });
      }
    }
    const record = { at: new Date(), targets };
    if (estimateFirestoreDocumentBytes(record) > 780 * 1024)
      throw new RequestError(409, 'MCP_AUDIT_TOO_LARGE', 'This edit is too large to record safely.');
    if (first) transaction.update(step, { targets });
    else transaction.create(step, record);
  }
  for (const op of mutations) op.write();
  return result;
}

export async function executeTeacherTool(tool: TeacherTool, args: unknown, context: McpToolContext) {
  if (tool.readOnly) return tool.run(args, context);
  const entry = context.db.collection(collections.MCP_AUDIT_LOG_COLLECTION).doc();
  await entry.create({
    id: entry.id,
    at: new Date(),
    actorUid: context.uid,
    grantId: context.grantId,
    client: context.client,
    tool: tool.name,
    input: packed(args, 64 * 1024),
    outcome: 'pending',
    targets: [],
  });
  let sequence = 0;
  const audited = new Proxy(context.db, {
    get(db, key) {
      if (key === 'runTransaction')
        return <T>(
          work: (tx: Transaction) => Promise<T>,
          options?: ReadOnlyTransactionOptions | ReadWriteTransactionOptions
        ) => {
          const ordinal = ++sequence;
          const step = ordinal === 1 ? entry : entry.collection('steps').doc(String(ordinal).padStart(6, '0'));
          return db.runTransaction(tx => captureTransaction(tx, work, step, ordinal === 1), options);
        };
      const member = Reflect.get(db, key);
      return typeof member === 'function' ? member.bind(db) : member;
    },
  });
  let result;
  try {
    result = await tool.run(args, { ...context, db: audited });
  } catch (error) {
    const errorCode = expectedToolError(error)?.code ?? 'INTERNAL_ERROR';
    await entry.update({ outcome: 'error', errorCode });
    throw error;
  }
  await entry.update({ outcome: 'ok' });
  return result;
}
