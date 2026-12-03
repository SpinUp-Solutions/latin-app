/**
 * @jest-environment node
 * @jest-environment-options {"customExportConditions": ["node", "node-addons"]}
 */
import { randomBytes, randomUUID } from 'node:crypto';
import { Firestore } from 'firebase-admin/firestore';
import { z } from 'zod';
import { executeTeacherTool } from '@/src/lib/mcp/audit.server';
import { defineTool } from '@/src/lib/mcp/tool.server';
import { queryTool } from '@/src/lib/mcp/query.server';
import {
  LEARNING_UNITS_COLLECTION,
  MCP_AUDIT_LOG_COLLECTION,
  STUDENT_FEEDBACK_COLLECTION,
  USERS_COLLECTION,
  VOCABULARY_WORDS_COLLECTION,
} from '@/shared/constants/firestore';

const context = { grantId: 'grant-1', uid: 'teacher-1', client: 'claude' as const };
(process.env.FIRESTORE_EMULATOR_HOST ? describe : describe.skip)('teacher content access', () => {
  let db: Firestore;
  beforeEach(() => {
    db = new Firestore({ projectId: 'demo-mcp-' + randomUUID().slice(0, 8) });
  });
  afterEach(() => db.terminate());

  it('records committed steps across a partial failure, including field-path updates', async () => {
    const ref = db.collection(LEARNING_UNITS_COLLECTION).doc('lesson');
    await ref.set({ title: 'Before', metadata: { a: 1, b: 2 } });
    const tool = defineTool('edit_fixture', '', false, z.object({}), async (_, { db }) => {
      const lesson = db.collection(LEARNING_UNITS_COLLECTION).doc(ref.id);
      await db.runTransaction(async tx => {
        tx.update(lesson, { title: 'After', 'metadata.a': 4 });
      });
      await db.runTransaction(async tx => {
        tx.set(lesson, { metadata: { c: 5 } }, { merge: true });
      });
      await db.runTransaction(async tx => {
        tx.delete(lesson);
      });
    });
    await expect(executeTeacherTool(tool, {}, { db, ...context })).rejects.toMatchObject({
      code: 'MCP_TOOL_RESTRICTED',
    });
    const audit = (await db.collection(MCP_AUDIT_LOG_COLLECTION).get()).docs[0];
    const intermediate = { title: 'After', metadata: { a: 4, b: 2 } };
    expect(audit.data()).toMatchObject({
      actorUid: context.uid,
      grantId: context.grantId,
      outcome: 'error',
      targets: [
        {
          collection: LEARNING_UNITS_COLLECTION,
          docId: ref.id,
          before: { title: 'Before', metadata: { a: 1, b: 2 } },
          after: intermediate,
        },
      ],
    });
    expect((await audit.ref.collection('steps').get()).docs[0].data()).toMatchObject({
      targets: [{ before: intermediate, after: (await ref.get()).data() }],
    });
  });

  it('commits neither half if a write fails and identifies truncated snapshots', async () => {
    const ref = db.collection(VOCABULARY_WORDS_COLLECTION).doc('word');
    const large = randomUUID().repeat(20_000);
    await ref.set({ translation: large });
    const tool = defineTool('change_fixture', '', false, z.object({}), async (_, { db }) => {
      await db.runTransaction(async tx => {
        tx.create(db.collection(VOCABULARY_WORDS_COLLECTION).doc(ref.id), { translation: 'other' });
      });
    });
    await expect(executeTeacherTool(tool, {}, { db, ...context })).rejects.toThrow();
    expect((await ref.get()).get('translation')).toBe(large);
    const audit = (await db.collection(MCP_AUDIT_LOG_COLLECTION).get()).docs[0];
    expect(audit.get('outcome')).toBe('error');
    expect(audit.get('targets')).toEqual([]);

    const update = defineTool('compress_fixture', '', false, z.object({}), async (_, { db }) => {
      await db.runTransaction(async tx => {
        tx.update(db.collection(VOCABULARY_WORDS_COLLECTION).doc(ref.id), { translation: 'friend' });
      });
    });
    await executeTeacherTool(update, {}, { db, ...context });
    const saved = (await db.collection(MCP_AUDIT_LOG_COLLECTION).where('tool', '==', 'compress_fixture').get()).docs[0];
    expect(saved.data().targets[0].before.encoding).toBe('gzip+base64-json');

    await ref.set({ translation: randomBytes(450 * 1024).toString('base64') });
    await executeTeacherTool(update, {}, { db, ...context });
    const writes = await db.collection(MCP_AUDIT_LOG_COLLECTION).where('tool', '==', 'compress_fixture').get();
    const before = writes.docs.map(doc => doc.data().targets[0].before);
    expect(before).toContainEqual(
      expect.objectContaining({
        truncated: true,
        bytes: expect.any(Number),
        sha256: expect.stringMatching(/^[a-f0-9]{64}$/),
      })
    );
  });

  it('merges chunked in queries in order, including ties and hidden records across cursor pages', async () => {
    const words = db.collection(VOCABULARY_WORDS_COLLECTION);
    const batch = db.batch();
    const ids = Array.from({ length: 39 }, (_, i) => String(i).padStart(3, '0'));
    for (const id of ids)
      batch.create(words.doc(id), {
        word: 'w' + (Number(id) % 5),
        translation: id,
        private: 'private',
        _deletionPending: id === '025',
      });
    await batch.commit();
    const args = {
      collection: VOCABULARY_WORDS_COLLECTION,
      fields: ['word'],
      where: [{ field: 'id', op: 'in', value: [...ids].reverse() }],
      orderBy: { field: 'word', direction: 'desc' },
      limit: 6,
    };
    const collected = [];
    let cursor: string | null = null;
    do {
      const page = (await queryTool.run({ ...args, cursor: cursor ?? undefined }, { db, ...context })) as {
        documents: { id: string; word: string }[];
        nextCursor: string | null;
      };
      for (const row of page.documents) expect(Object.keys(row).sort()).toEqual(['id', 'word']);
      collected.push(...page.documents.map(row => row.id));
      cursor = page.nextCursor;
    } while (cursor);
    const expected = ids
      .filter(id => id !== '025')
      .sort((a, b) => (Number(b) % 5) - (Number(a) % 5) || Number(b) - Number(a));
    expect(collected).toEqual(expected);
  });

  it('limits projections and filters independently of what exists on a feedback document', async () => {
    const ref = db.collection(STUDENT_FEEDBACK_COLLECTION).doc('report');
    await ref.set({
      description: 'The translation is unclear.',
      submitter: { email: 'private' },
      attachments: [{ id: 'secret' }],
    });
    const args = { collection: STUDENT_FEEDBACK_COLLECTION };
    await expect(queryTool.run(args, { db, ...context })).resolves.toEqual({
      documents: [{ id: 'report', description: 'The translation is unclear.' }],
      nextCursor: null,
    });
    for (const input of [
      { ...args, fields: ['submitter.email'] },
      { ...args, orderBy: { field: 'attachments' } },
      { ...args, where: [{ field: 'submitter.email', op: '==', value: 'private' }] },
      { collection: USERS_COLLECTION },
    ]) {
      await expect(async () => queryTool.run(input, { db, ...context })).rejects.toThrow();
    }
    await ref.update({ description: { private: 'unexpected nested content' } });
    await expect(queryTool.run(args, { db, ...context })).rejects.toMatchObject({ code: 'MCP_QUERY_FIELD_INVALID' });
  });
});
