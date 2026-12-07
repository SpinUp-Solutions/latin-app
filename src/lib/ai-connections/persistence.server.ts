import { z } from 'zod';
import type { Auth } from 'firebase-admin/auth';
import {
  Timestamp,
  type DocumentSnapshot,
  type Firestore,
  type Query,
  type Transaction,
} from 'firebase-admin/firestore';
import {
  MCP_AUDIT_LOG_COLLECTION,
  MCP_SETTINGS_COLLECTION,
  OAUTH_GRANTS_COLLECTION,
} from '@/shared/constants/firestore';
import type { AIConnection, AIConnectionAuditPage, AIConnectionSettings } from '@/shared/types/ai-connections';
import { RequestError } from '@/src/lib/domain-error';
import { configuredMcpOrigin } from '@/src/lib/oauth/protocol.server';
import { firestoreDocumentIdSchema } from '@/src/lib/learning-units/schemas';
import {
  runVocabularyContentExclusiveMutation,
  runVocabularyContentMutation,
} from '@/src/lib/vocabulary-pools/sync-lock.server';

const date = z.union([z.date(), z.instanceof(Timestamp).transform(value => value.toDate())]);
const grant = z.object({
  grantId: firestoreDocumentIdSchema,
  uid: z.string().min(1),
  clientId: z.string().min(1),
  clientName: z.string().min(1),
  redirectHost: z.string().min(1),
  createdAt: date,
  lastUsedAt: date.nullable(),
  revokedAt: date.nullable(),
  revokedBy: z.string().nullable(),
});
const settings = z.object({ enabled: z.boolean() });
const auditSummary = z.object({
  tool: z.string(),
  actorUid: z.string(),
  at: date,
  outcome: z.enum(['pending', 'ok', 'error']),
});

function parseGrant(doc: DocumentSnapshot) {
  if (!doc.exists) throw new RequestError(404, 'GRANT_NOT_FOUND', 'Connection not found.');
  const result = grant.safeParse(doc.data());
  if (!result.success || result.data.grantId !== doc.id)
    throw new RequestError(409, 'INVALID_GRANT', 'Invalid stored connection.');
  return result.data;
}

function readEnabled(doc: DocumentSnapshot) {
  if (!doc.exists) return false;
  const result = settings.safeParse(doc.data());
  if (!result.success) throw new RequestError(409, 'INVALID_MCP_SETTINGS', 'Invalid stored AI access settings.');
  return result.data.enabled;
}

function effectiveSettings(enabled: boolean): AIConnectionSettings {
  const disabledByEnvironment = process.env.MCP_DISABLED === 'true';
  const origin = configuredMcpOrigin();
  return {
    enabled: enabled && !disabledByEnvironment,
    disabledByEnvironment,
    connectorUrl: origin ? origin + '/api/mcp' : null,
  };
}

export async function getAISettings(db: Firestore) {
  const doc = await db.collection(MCP_SETTINGS_COLLECTION).doc('global').get();
  return effectiveSettings(readEnabled(doc));
}

type ControlTool = 'admin.killSwitch' | 'admin.revoke' | 'admin.revokeAll';

function auditChange(
  db: Firestore,
  tx: Transaction,
  actorUid: string,
  at: Date,
  tool: ControlTool,
  target: { collection: string; docId: string; before: object | null; after: object },
  input: object,
  grantId?: string
) {
  const ref = db.collection(MCP_AUDIT_LOG_COLLECTION).doc();
  tx.create(ref, {
    id: ref.id,
    at,
    actorUid,
    client: 'unknown',
    tool,
    input,
    outcome: 'ok',
    targets: [target],
    ...(grantId && { grantId }),
  });
}

export async function setAISettings(db: Firestore, actorUid: string, body: unknown) {
  const { enabled } = settings.strict().parse(body);
  if (enabled && process.env.MCP_DISABLED === 'true')
    throw new RequestError(409, 'MCP_DISABLED_BY_ENVIRONMENT', 'AI access is disabled by the environment.');
  const ref = db.collection(MCP_SETTINGS_COLLECTION).doc('global');
  return db.runTransaction(async tx => {
    const doc = await tx.get(ref);
    const previous = readEnabled(doc);
    if (previous !== enabled) {
      const now = new Date();
      tx.set(ref, { enabled, updatedBy: actorUid, updatedAt: now });
      auditChange(
        db,
        tx,
        actorUid,
        now,
        'admin.killSwitch',
        {
          collection: MCP_SETTINGS_COLLECTION,
          docId: ref.id,
          before: doc.exists ? { enabled: previous } : null,
          after: { enabled },
        },
        { enabled }
      );
    }
    return effectiveSettings(enabled);
  });
}

function revokeInTransaction(
  db: Firestore,
  tx: Transaction,
  doc: DocumentSnapshot,
  actorUid: string,
  at: Date,
  tool: 'admin.revoke' | 'admin.revokeAll'
) {
  const current = parseGrant(doc);
  if (current.revokedAt) return false;
  // Every token exchange and MCP request checks this grant, including tokens minted concurrently.
  const after = { revokedAt: at, revokedBy: actorUid };
  tx.update(doc.ref, after);
  auditChange(
    db,
    tx,
    actorUid,
    at,
    tool,
    {
      collection: OAUTH_GRANTS_COLLECTION,
      docId: doc.id,
      before: { revokedAt: null, revokedBy: current.revokedBy },
      after,
    },
    { grantId: doc.id },
    doc.id
  );
  return true;
}

export async function revokeAIConnection(db: Firestore, actorUid: string, grantId: string) {
  const ref = db.collection(OAUTH_GRANTS_COLLECTION).doc(firestoreDocumentIdSchema.parse(grantId));
  return db.runTransaction(async tx => ({
    revoked: revokeInTransaction(db, tx, await tx.get(ref), actorUid, new Date(), 'admin.revoke'),
  }));
}

export async function revokeAllAIConnections(db: Firestore, actorUid: string) {
  // Each grant costs two writes: the revocation and its audit entry.
  const grantsPerBatch = 100;
  const active = db.collection(OAUTH_GRANTS_COLLECTION).where('revokedAt', '==', null).limit(grantsPerBatch);
  return runVocabularyContentExclusiveMutation(db, async lockOwnerId => {
    let count = 0;
    for (;;) {
      const size = await runVocabularyContentMutation(
        db,
        async tx => {
          const batch = await tx.get(active);
          const now = new Date();
          for (const doc of batch.docs) revokeInTransaction(db, tx, doc, actorUid, now, 'admin.revokeAll');
          return batch.size;
        },
        { lockOwnerId }
      );
      count += size;
      if (size < grantsPerBatch) return { count };
    }
  });
}

export async function listAIConnections(db: Firestore, auth: Auth): Promise<AIConnection[]> {
  const grants = db.collection(OAUTH_GRANTS_COLLECTION);
  const cutoff = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
  const rows = await db.runTransaction(
    async tx => {
      const found: z.infer<typeof grant>[] = [];
      async function readGrants(query: Query) {
        const pageSize = 200;
        let page = query.limit(pageSize);
        for (;;) {
          const batch = await tx.get(page);
          found.push(...batch.docs.map(parseGrant));
          if (batch.size < pageSize) return;
          page = query.startAfter(batch.docs[pageSize - 1]).limit(pageSize);
        }
      }
      await readGrants(grants.where('revokedAt', '==', null));
      await readGrants(grants.where('revokedAt', '>=', cutoff));
      return found;
    },
    { readOnly: true }
  );
  rows.sort((a, b) => {
    if (a.revokedAt && b.revokedAt) return b.revokedAt.getTime() - a.revokedAt.getTime();
    if (a.revokedAt || b.revokedAt) return a.revokedAt ? 1 : -1;
    return b.createdAt.getTime() - a.createdAt.getTime();
  });
  const emails = new Map<string, string | undefined>();
  const uids = [...new Set(rows.map(row => row.uid))];
  // Firebase Auth accepts up to 100 identifiers per lookup.
  for (let offset = 0; offset < uids.length; offset += 100) {
    const result = await auth.getUsers(uids.slice(offset, offset + 100).map(uid => ({ uid })));
    for (const user of result.users) emails.set(user.uid, user.email);
  }
  const connections: AIConnection[] = [];
  for (let offset = 0; offset < rows.length; offset += 20) {
    connections.push(
      ...(await Promise.all(
        rows.slice(offset, offset + 20).map(async row => {
          const count = await db
            .collection(MCP_AUDIT_LOG_COLLECTION)
            .where('grantId', '==', row.grantId)
            .where('outcome', '==', 'ok')
            .where('tool', 'not-in', ['admin.revoke', 'admin.revokeAll', 'oauth.revoke'])
            .count()
            .get();
          return {
            grantId: row.grantId,
            uid: row.uid,
            email: emails.get(row.uid) ?? null,
            clientName: row.clientName,
            redirectHost: row.redirectHost,
            createdAt: row.createdAt.toISOString(),
            lastUsedAt: row.lastUsedAt?.toISOString() ?? null,
            revokedAt: row.revokedAt?.toISOString() ?? null,
            writes: count.data().count,
          };
        })
      ))
    );
  }
  return connections;
}

export async function listConnectionAudit(
  db: Firestore,
  grantId: string,
  cursor: string | null
): Promise<AIConnectionAuditPage> {
  const id = firestoreDocumentIdSchema.parse(grantId);
  const log = db.collection(MCP_AUDIT_LOG_COLLECTION);
  let query = log.where('grantId', '==', id).orderBy('at', 'desc').select('tool', 'actorUid', 'at', 'outcome');
  if (cursor !== null) {
    const [doc] = await db.getAll(log.doc(firestoreDocumentIdSchema.parse(cursor)), { fieldMask: ['grantId', 'at'] });
    if (!doc.exists || doc.get('grantId') !== id)
      throw new RequestError(400, 'INVALID_CURSOR', 'Invalid audit cursor.');
    query = query.startAfter(doc);
  }
  const result = await query.limit(51).get();
  const entries = result.docs.slice(0, 50).map(doc => {
    const row = auditSummary.safeParse(doc.data());
    if (!row.success) throw new RequestError(409, 'INVALID_MCP_AUDIT', 'Invalid stored audit entry.');
    return { ...row.data, id: doc.id, at: row.data.at.toISOString() };
  });
  return { entries, nextCursor: result.size > 50 ? entries[49].id : null };
}
