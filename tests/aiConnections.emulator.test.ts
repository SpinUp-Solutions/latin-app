/**
 * @jest-environment node
 * @jest-environment-options {"customExportConditions": ["node", "node-addons"]}
 */
import { randomUUID } from 'node:crypto';
import { Firestore, Timestamp } from 'firebase-admin/firestore';
import type { Auth } from 'firebase-admin/auth';
import {
  MCP_AUDIT_LOG_COLLECTION,
  MCP_SETTINGS_COLLECTION,
  OAUTH_GRANTS_COLLECTION,
} from '@/shared/constants/firestore';
import {
  getAISettings,
  listAIConnections,
  listConnectionAudit,
  revokeAIConnection,
  revokeAllAIConnections,
  setAISettings,
} from '@/src/lib/ai-connections/persistence.server';
import { CONTENT_SYNC_LOCK_COLLECTION, CONTENT_SYNC_LOCK_ID } from '@/src/lib/vocabulary-pools/sync-lock.server';

const storedGrant = (grantId: string, revokedAt: Date | null = null) => ({
  grantId,
  uid: 'teacher',
  clientId: 'claude-client',
  clientName: 'Claude',
  redirectHost: 'claude.ai',
  createdAt: new Date(),
  lastUsedAt: null,
  revokedAt,
  revokedBy: revokedAt ? 'owner' : null,
});

(process.env.FIRESTORE_EMULATOR_HOST ? describe : describe.skip)('AI connection persistence', () => {
  let db: Firestore;
  const previousEnvironment = process.env.MCP_DISABLED;
  beforeEach(() => {
    db = new Firestore({ projectId: 'demo-ai-' + randomUUID().slice(0, 8) });
    delete process.env.MCP_DISABLED;
  });
  afterEach(async () => {
    if (previousEnvironment === undefined) delete process.env.MCP_DISABLED;
    else process.env.MCP_DISABLED = previousEnvironment;
    await db.terminate();
  });

  it('audits setting transitions with the verified actor and honors the environment override', async () => {
    expect((await getAISettings(db)).enabled).toBe(false);
    await expect(setAISettings(db, 'owner', { enabled: true, updatedBy: 'teacher' })).rejects.toThrow();
    await setAISettings(db, 'owner', { enabled: true });
    await setAISettings(db, 'owner', { enabled: true });
    const doc = await db.collection(MCP_SETTINGS_COLLECTION).doc('global').get();
    expect(doc.data()).toMatchObject({ enabled: true, updatedBy: 'owner', updatedAt: expect.any(Timestamp) });
    process.env.MCP_DISABLED = 'true';
    expect(await getAISettings(db)).toMatchObject({ enabled: false, disabledByEnvironment: true });
    await expect(setAISettings(db, 'owner', { enabled: true })).rejects.toMatchObject({ status: 409 });
    await setAISettings(db, 'owner', { enabled: false });
    const logs = await db.collection(MCP_AUDIT_LOG_COLLECTION).get();
    expect(logs.size).toBe(2);
    expect(logs.docs.map(row => row.data())).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          actorUid: 'owner',
          tool: 'admin.killSwitch',
          input: { enabled: false },
          at: expect.any(Timestamp),
        }),
      ])
    );
  });

  it('resumes after a failed batch with exactly one audit entry per revocation', async () => {
    const grants = db.collection(OAUTH_GRANTS_COLLECTION);
    for (let offset = 0; offset < 211; offset += 100) {
      const seed = db.batch();
      for (let i = offset; i < Math.min(offset + 100, 211); i++) {
        const id = String(i).padStart(3, '0');
        seed.set(grants.doc(id), { ...storedGrant(id), clientName: i === 150 ? 0 : 'Claude' });
      }
      await seed.commit();
    }
    const lock = db.collection(CONTENT_SYNC_LOCK_COLLECTION).doc(CONTENT_SYNC_LOCK_ID);
    await lock.set({ ownerId: 'another-operation' });
    await expect(revokeAllAIConnections(db, 'owner')).rejects.toMatchObject({ status: 409 });
    expect((await lock.get()).get('ownerId')).toBe('another-operation');
    await lock.delete();
    await expect(revokeAllAIConnections(db, 'owner')).rejects.toMatchObject({ code: 'INVALID_GRANT' });
    expect((await grants.where('revokedAt', '==', null).count().get()).data().count).toBe(111);
    expect((await db.collection(MCP_AUDIT_LOG_COLLECTION).count().get()).data().count).toBe(100);
    expect((await lock.get()).exists).toBe(false);
    await grants.doc('150').update({ clientName: 'Claude' });
    expect(await revokeAllAIConnections(db, 'owner')).toEqual({ count: 111 });
    expect(await revokeAllAIConnections(db, 'owner')).toEqual({ count: 0 });
    const log = await db.collection(MCP_AUDIT_LOG_COLLECTION).get();
    expect(new Set(log.docs.map(doc => doc.get('grantId'))).size).toBe(211);
    expect(log.size).toBe(211);
    expect((await grants.doc('002').get()).data()).toMatchObject({
      revokedBy: 'owner',
      revokedAt: expect.any(Timestamp),
    });
  }, 30000);

  it('lists active and recently revoked connections with successful write counts and paged, grant-scoped audit summaries', async () => {
    const grants = db.collection(OAUTH_GRANTS_COLLECTION);
    const audit = db.collection(MCP_AUDIT_LOG_COLLECTION);
    const batch = db.batch();
    batch.set(grants.doc('live'), storedGrant('live'));
    batch.set(grants.doc('old'), storedGrant('old', new Date(Date.now() - 31 * 86400_000)));
    batch.set(grants.doc('other'), storedGrant('other'));
    for (let i = 0; i < 53; i++)
      batch.set(audit.doc(String(i)), {
        tool: 'update_word',
        actorUid: 'teacher',
        grantId: i === 52 ? 'other' : 'live',
        at: new Date(i),
        outcome: i === 51 ? 'error' : i === 50 ? 'pending' : 'ok',
        input: { privateContent: 'text' },
        targets: [],
      });
    await batch.commit();
    await expect(revokeAIConnection(db, 'owner', 'missing')).rejects.toMatchObject({ status: 404 });
    const results = await Promise.all([
      revokeAIConnection(db, 'owner', 'live'),
      revokeAIConnection(db, 'owner', 'live'),
    ]);
    expect(results.filter(result => result.revoked)).toHaveLength(1);
    const getUsers = jest.fn().mockResolvedValue({ users: [{ uid: 'teacher', email: 'teacher@example.org' }] });
    const rows = await listAIConnections(db, { getUsers } as unknown as Auth);
    expect(getUsers).toHaveBeenCalledWith([{ uid: 'teacher' }]);
    expect(rows.map(row => [row.grantId, row.writes])).toEqual([
      ['other', 1],
      ['live', 50],
    ]);
    expect(rows[1]).toMatchObject({ email: 'teacher@example.org', revokedAt: expect.any(String) });
    const first = await listConnectionAudit(db, 'live', null);
    expect(first.entries).toHaveLength(50);
    expect(first.entries[0]).toMatchObject({ tool: 'admin.revoke', actorUid: 'owner' });
    expect(first.entries[1]).not.toHaveProperty('input');
    const second = await listConnectionAudit(db, 'live', first.nextCursor);
    expect(second.nextCursor).toBeNull();
    expect(new Set([...first.entries, ...second.entries].map(row => row.id)).size).toBe(53);
    await expect(listConnectionAudit(db, 'other', first.nextCursor)).rejects.toMatchObject({ code: 'INVALID_CURSOR' });
  }, 30000);
});
