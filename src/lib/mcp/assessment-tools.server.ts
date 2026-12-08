import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import {
  feedbackAdminListQuerySchema,
  feedbackAdminNoteRequestSchema,
  feedbackAdminStateRequestSchema,
  type FeedbackActivity,
  type FeedbackAdminListItem,
  type FeedbackReport,
} from '@/shared/student-feedback';
import { pageSchema, passingPercentageSchema } from '@/src/lib/learning-units/schemas';
import { defineTool, docId } from '@/src/lib/mcp/tool.server';
import {
  addFeedbackNote,
  countOpenFeedback,
  getFeedbackActivity,
  getFeedbackReport,
  listFeedback,
  updateFeedbackState,
} from '@/src/lib/student-feedback/admin.server';
import { TestAuthoringService } from '@/src/lib/tests/authoring-service';
import { MockTestService } from '@/src/lib/tests/mock-service';
import { settingsRevision } from '@/src/lib/tests/persistence';
import { fingerprint } from '@/src/lib/tests/sections.server';
import { updateTestUnitInputSchema } from '@/src/lib/tests/schemas';

const empty = z.object({}).strict();
const testKey = z.object({ testId: docId }).strict();
const mockKey = z.object({ mockId: docId }).strict();
const feedbackKey = z.object({ feedbackId: docId }).strict();
const settings = z
  .object({
    title: z.string().trim().min(1),
    description: z.string().trim().default(''),
    passingPercentage: passingPercentageSchema,
  })
  .strict();

// Pages and exercise data carry type-specific authoring fields. Validate the path
// references inside that data without dropping fields required by the renderer.
const generatorReference = z.object({
  generatorConfig: z
    .object({
      poolId: docId.nullish(),
      collection: z
        .string()
        .regex(/^vocabulary_words_v\d+$/)
        .optional(),
    })
    .nullish(),
});
const itemSchema = pageSchema.shape.items.element.extend({ id: docId }).superRefine((item, ctx) => {
  if (
    item.data &&
    typeof item.data === 'object' &&
    'generatorConfig' in item.data &&
    !generatorReference.safeParse(item.data).success
  ) {
    ctx.addIssue({ code: 'custom', path: ['data', 'generatorConfig'], message: 'Invalid generator vocabulary source' });
  }
});
const versionContent = z
  .object({
    name: z.string().trim().min(1),
    pages: z.array(pageSchema.extend({ id: docId, items: z.array(itemSchema) })),
    vocabularyPoolId: docId.nullable().optional(),
  })
  .strict();
const revision = z
  .string()
  .regex(/^[a-f0-9]{64}$/)
  .describe('Revision from get_test_version.');

const settingsToken = z
  .string()
  .regex(/^[a-f0-9]{64}$/)
  .describe('Settings revision from get_test or get_mock_test.');
const feedbackFilters = feedbackAdminListQuerySchema
  .omit({ submitterUid: true, submitterEmail: true })
  .extend({ lessonId: docId.optional() })
  .strict();

function feedbackSummary({
  id,
  type,
  severity,
  areas,
  createdAt,
  status,
  archived,
}: FeedbackAdminListItem | FeedbackReport) {
  return { id, type, severity, areas, createdAt, status, archived };
}

function feedbackActivity({ kind, createdAt, note, reason }: FeedbackActivity) {
  return { kind, createdAt, note, reason };
}

export const assessmentTools = [
  defineTool('list_tests', 'List tests and their rotation version summaries.', true, empty, async (_, { db }) =>
    new TestAuthoringService(db).listTests()
  ),
  defineTool(
    'get_test',
    'Read settings and find active versions, drafts and related mocks.',
    true,
    testKey,
    async ({ testId }, { db }) => {
      const detail = await new TestAuthoringService(db).getTest(testId);
      return { ...detail, settingsRevision: settingsRevision(detail.test) };
    }
  ),
  defineTool(
    'get_test_version',
    'Read a version’s authored pages and its current edit revision.',
    true,
    z.object({ versionId: docId }).strict(),
    async ({ versionId }, { db }) => {
      const version = await new TestAuthoringService(db).getTestVersion(versionId);
      return { version, revision: fingerprint(version) };
    }
  ),
  defineTool(
    'create_test',
    'Create a test with an inactive first version. Draft pages can be empty.',
    false,
    z.object({ test: settings, version: versionContent }).strict(),
    async (input, { db, uid }) => {
      const { test, version } = await new TestAuthoringService(db).createTestWithVersion(
        {
          test: { ...input.test, id: randomUUID() },
          version: { ...input.version, id: randomUUID() },
        },
        uid,
        'draft'
      );
      return { testId: test.id, versionId: version.id };
    }
  ),
  defineTool(
    'update_test',
    'Edit test settings and replace the complete content of an existing rotation version. Include every page to retain.',
    false,
    z
      .object({
        testId: docId,
        versionId: docId,
        test: updateTestUnitInputSchema,
        version: versionContent,
        revision,
        settingsRevision: settingsToken,
      })
      .strict(),
    async ({ testId, versionId, test, version, revision, settingsRevision }, { db, uid }) => {
      const saved = await new TestAuthoringService(db).updateTestWithVersion(
        testId,
        { test, version, versionId },
        uid,
        revision,
        settingsRevision
      );
      return { testId, versionId, revision: fingerprint(saved.version) };
    }
  ),
  defineTool(
    'update_test_settings',
    'Change the supplied test settings.',
    false,
    z.object({ testId: docId, changes: updateTestUnitInputSchema, settingsRevision: settingsToken }).strict(),
    async ({ testId, changes, settingsRevision }, { db, uid }) =>
      new TestAuthoringService(db).updateTest(testId, changes, uid, settingsRevision)
  ),
  defineTool(
    'create_test_version',
    'Add an inactive draft version to a test.',
    false,
    z.object({ testId: docId, version: versionContent }).strict(),
    async ({ testId, version }, { db, uid }) => {
      const saved = await new TestAuthoringService(db).addTestVersion(testId, { ...version, id: randomUUID() }, uid);
      return { testId, versionId: saved.version.id };
    }
  ),
  defineTool(
    'update_test_version',
    'Replace an inactive version’s content. Include every page to retain.',
    false,
    z.object({ testId: docId, versionId: docId, version: versionContent, revision }).strict(),
    async ({ testId, versionId, version, revision }, { db, uid }) => {
      const saved = await new TestAuthoringService(db).updateTestVersionDraft(
        testId,
        versionId,
        version,
        uid,
        revision
      );
      return { versionId, revision: fingerprint(saved.version) };
    }
  ),
  defineTool(
    'duplicate_test_version',
    'Copy a rotation version into an inactive draft. Reuse the request ID when retrying.',
    false,
    z.object({ testId: docId, versionId: docId, name: z.string().trim().min(1).optional(), requestId: docId }).strict(),
    async ({ testId, versionId, ...input }, { db, uid }) => {
      const saved = await new TestAuthoringService(db).duplicateTestVersion(testId, versionId, input, uid);
      return { testId, versionId: saved.version.id };
    }
  ),
  defineTool(
    'list_mock_tests',
    'List mock tests and their points.',
    true,
    z.object({ includeArchived: z.boolean().default(true) }).strict(),
    async ({ includeArchived }, { db }) => new MockTestService(db).listMocks(includeArchived)
  ),
  defineTool(
    'get_mock_test',
    'Read mock test settings and its version ID.',
    true,
    mockKey,
    async ({ mockId }, { db }) => {
      const mock = await new MockTestService(db).getMock(mockId);
      return { mock, settingsRevision: settingsRevision(mock) };
    }
  ),
  defineTool(
    'create_mock_test',
    'Create a hidden standalone mock with scored exercises.',
    false,
    z.object({ mock: settings, version: versionContent }).strict(),
    async ({ mock, version }, { db, uid }) => {
      const saved = await new MockTestService(db).createStandaloneMock(
        {
          mock: { ...mock, id: randomUUID(), isLive: false },
          version: { ...version, id: randomUUID() },
        },
        uid
      );
      return { mockId: saved.mock.id, versionId: saved.version.id };
    }
  ),
  defineTool(
    'update_mock_test',
    'Change mock test title, description or passing percentage.',
    false,
    z.object({ mockId: docId, changes: updateTestUnitInputSchema, settingsRevision: settingsToken }).strict(),
    async ({ mockId, changes, settingsRevision }, { db, uid }) =>
      new MockTestService(db).updateMock(mockId, changes, uid, settingsRevision)
  ),
  defineTool(
    'update_mock_test_version',
    'Replace a mock’s version content. Include every page to retain.',
    false,
    z.object({ mockId: docId, version: versionContent, revision }).strict(),
    async ({ mockId, version, revision }, { db, uid }) => {
      const saved = await new MockTestService(db).updateActiveMockVersion(mockId, version, uid, revision);
      return { versionId: saved.id, revision: fingerprint(saved) };
    }
  ),
  defineTool(
    'reorder_mock_tests',
    'Set the order of the complete current list of live mock IDs.',
    false,
    z.object({ mockIds: z.array(docId).min(1) }).strict(),
    async (input, { db, uid }) => (await new MockTestService(db).reorderMocks(input, uid)).map(mock => mock.id)
  ),
  defineTool(
    'duplicate_mock_into_test',
    'Copy a standalone mock into an inactive test draft. Reuse the request ID when retrying.',
    false,
    z.object({ mockId: docId, testId: docId, requestId: docId }).strict(),
    async ({ mockId, ...input }, { db, uid }) => {
      const saved = await new MockTestService(db).duplicateStandaloneMockVersionIntoTest(mockId, input, uid, 'draft');
      return { testId: saved.test.id, versionId: saved.version.id };
    }
  ),
  defineTool(
    'list_feedback',
    'List feedback excerpts with filters and a page cursor.',
    true,
    feedbackFilters,
    async (filters, { db }) => {
      const { items, nextCursor } = await listFeedback(filters, db);
      return { items: items.map(item => ({ ...feedbackSummary(item), excerpt: item.excerpt })), nextCursor };
    }
  ),
  defineTool(
    'get_feedback',
    'Read the report text, state and recent teacher notes.',
    true,
    feedbackKey,
    async ({ feedbackId }, { db }) => {
      const [report, activity] = await Promise.all([
        getFeedbackReport(feedbackId, db),
        getFeedbackActivity(feedbackId, db),
      ]);
      return {
        ...feedbackSummary(report),
        description: report.description,
        comments: report.comments,
        otherAreaExplanation: report.otherAreaExplanation,
        rating: report.rating,
        activity: activity.map(feedbackActivity),
      };
    }
  ),
  defineTool('count_feedback', 'Count unresolved, unarchived feedback reports.', true, empty, async (_, { db }) => ({
    count: await countOpenFeedback(db),
  })),
  defineTool(
    'add_feedback_note',
    'Add a teacher note to a feedback report.',
    false,
    feedbackKey.extend(feedbackAdminNoteRequestSchema.shape),
    async ({ feedbackId, note }, { db, uid }) => feedbackActivity(await addFeedbackNote(feedbackId, { uid }, note, db))
  ),
  defineTool(
    'set_feedback_state',
    'Resolve or reopen feedback, optionally recording a reason.',
    false,
    feedbackKey.extend({ action: z.enum(['resolve', 'reopen']), reason: feedbackAdminStateRequestSchema.shape.reason }),
    async ({ feedbackId, ...input }, { db, uid }) =>
      feedbackSummary(await updateFeedbackState(feedbackId, { uid }, input, db))
  ),
];
