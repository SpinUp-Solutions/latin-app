import { fingerprint } from './sections.server';
import type { DocumentSnapshot, Firestore } from 'firebase-admin/firestore';
import { TEST_VERSIONS_COLLECTION } from '@/shared/constants/firestore';
import { normalizeLearningUnit } from '@/src/lib/learning-units/domain';
import type { TestUnit } from '@/src/types/learning-unit';
import type { MockTest, TestVersion, TestVersionDraft, TestVersionSummary } from '@/src/types/test';
import { TEST_VERSION_SUMMARY_FIELDS, getTestVersionSummaryFields } from './domain';
import { TestServiceError } from './errors';
import {
  mockTestDocumentSchema,
  testVersionDraftDocumentSchema,
  testVersionDocumentSchema,
  testVersionInputSchema,
  testVersionSummaryDocumentSchema,
  type TestVersionDraftInput,
  type TestVersionInput,
} from './schemas';

const chunk = <T>(values: T[], size: number): T[][] => {
  const chunks: T[][] = [];
  for (let index = 0; index < values.length; index += size) chunks.push(values.slice(index, index + size));
  return chunks;
};

type AssessmentSettings = Pick<TestUnit, 'title' | 'description' | 'passingPercentage'>;

export function settingsRevision({ title, description, passingPercentage }: AssessmentSettings) {
  return fingerprint({ title, description, passingPercentage });
}

export function assertSettingsRevision(current: AssessmentSettings, expectedRevision?: string) {
  if (expectedRevision !== undefined && settingsRevision(current) !== expectedRevision) {
    throw new TestServiceError('STALE_TEST_DATA', 'The settings changed. Read them again before editing.', 409);
  }
}

export function assertVersionRevision(version: TestVersion, expectedRevision?: string) {
  if (expectedRevision !== undefined && fingerprint(version) !== expectedRevision) {
    throw new TestServiceError('STALE_TEST_VERSION_DATA', 'The version changed. Read it again before editing.', 409);
  }
}

export function parseVersionSnapshot(snapshot: DocumentSnapshot): TestVersion {
  if (!snapshot.exists) {
    throw new TestServiceError('TEST_VERSION_NOT_FOUND', 'Test version not found', 404);
  }

  const parsed = testVersionDocumentSchema.safeParse({ ...snapshot.data(), id: snapshot.id });
  if (!parsed.success) {
    throw new TestServiceError(
      'STALE_TEST_VERSION_DATA',
      `Test version ${snapshot.id} contains invalid persisted data`,
      409
    );
  }
  return parsed.data as TestVersion;
}

export function parseVersionSummarySnapshot(snapshot: DocumentSnapshot): TestVersionSummary {
  const parsed = testVersionSummaryDocumentSchema.safeParse({ ...snapshot.data(), id: snapshot.id });
  if (!parsed.success) {
    throw new TestServiceError(
      'STALE_TEST_VERSION_DATA',
      `Test version ${snapshot.id} contains invalid persisted summary data`,
      409
    );
  }
  return parsed.data;
}

export function parseVersionDraftSnapshot(snapshot: DocumentSnapshot): TestVersionDraft {
  if (!snapshot.exists) {
    throw new TestServiceError('TEST_VERSION_NOT_FOUND', 'Inactive test version not found', 404);
  }

  const parsed = testVersionDraftDocumentSchema.safeParse({ ...snapshot.data(), id: snapshot.id });
  if (!parsed.success) {
    throw new TestServiceError(
      'STALE_TEST_VERSION_DATA',
      `Inactive test version ${snapshot.id} contains invalid persisted data`,
      409
    );
  }
  return parsed.data as TestVersionDraft;
}

export function parseTestSnapshot(snapshot: DocumentSnapshot): TestUnit {
  if (!snapshot.exists) {
    throw new TestServiceError('TEST_NOT_FOUND', 'Test not found', 404);
  }

  try {
    const unit = normalizeLearningUnit(snapshot.data(), snapshot.id);
    if (unit.kind !== 'test') {
      throw new TestServiceError('TEST_NOT_FOUND', 'Test not found', 404);
    }
    return unit;
  } catch (error) {
    if (error instanceof TestServiceError) throw error;
    throw new TestServiceError('STALE_TEST_DATA', `Test ${snapshot.id} contains invalid persisted data`, 409);
  }
}

export function parseMockSnapshot(snapshot: DocumentSnapshot): MockTest {
  if (!snapshot.exists) {
    throw new TestServiceError('MOCK_TEST_NOT_FOUND', 'Mock test not found', 404);
  }

  const parsed = mockTestDocumentSchema.safeParse({ ...snapshot.data(), id: snapshot.id });
  if (!parsed.success) {
    throw configurationError(`Mock test ${snapshot.id} contains invalid persisted data`, parsed.error.flatten());
  }
  return parsed.data as MockTest;
}

export function configurationError(message: string, error?: unknown): TestServiceError {
  console.error(message, error ?? '');
  return new TestServiceError(
    'TEST_CONFIGURATION_ERROR',
    'This test is temporarily unavailable. Please ask an administrator to review its configuration.',
    409
  );
}

/**
 * Legacy active documents remain readable, but any transition that newly
 * exposes one to students must satisfy the current authoring invariants.
 */
export function safeParseVersionForStudentVisibility(version: TestVersion) {
  return testVersionInputSchema.safeParse({
    id: version.id,
    name: version.name,
    pages: version.pages,
    vocabularyPoolId: version.vocabularyPoolId,
  });
}

export function isStoredVersionReadyForStudentVisibility(snapshot: DocumentSnapshot): boolean {
  if (!snapshot.exists) return false;
  const parsed = testVersionDocumentSchema.safeParse({
    ...snapshot.data(),
    id: snapshot.id,
  });
  return parsed.success && safeParseVersionForStudentVisibility(parsed.data as TestVersion).success;
}

export function assertVersionReadyForStudentVisibility(version: TestVersion): TestVersion {
  const parsed = safeParseVersionForStudentVisibility(version);
  if (!parsed.success) {
    throw configurationError(
      `Test version ${version.id} cannot become student-visible because its exercise configuration is invalid`,
      parsed.error.flatten()
    );
  }
  return version;
}

async function getVersionSummarySnapshots(db: Firestore, versionIds: readonly string[]) {
  const versions = db.collection(TEST_VERSIONS_COLLECTION);
  const snapshots = await Promise.all(
    chunk([...new Set(versionIds)], 100).map(ids =>
      db.getAll(...ids.map(id => versions.doc(id)), { fieldMask: [...TEST_VERSION_SUMMARY_FIELDS] })
    )
  );
  return snapshots.flat();
}

export async function getVersionSummaries(db: Firestore, versionIds: readonly string[]): Promise<TestVersionSummary[]> {
  if (versionIds.length === 0) return [];

  const snapshots = await getVersionSummarySnapshots(db, versionIds);
  const byId = new Map(snapshots.map(document => [document.id, parseVersionSummarySnapshot(document)]));

  return versionIds.map(versionId => {
    const version = byId.get(versionId);
    if (!version) {
      throw new TestServiceError('STALE_TEST_VERSION_DATA', `Test references missing version ${versionId}`, 409);
    }
    return version;
  });
}

/**
 * Batched, tolerant variant of {@link getVersionSummaries}: one getAll per
 * chunk returns every requested version keyed by ID, while missing or invalid
 * versions are logged and skipped instead of failing the whole lookup. Callers
 * isolate the affected mock per version, so one dangling version cannot take
 * down an entire card list.
 */
export async function getVersionSummariesById(
  db: Firestore,
  versionIds: readonly string[]
): Promise<Map<string, TestVersionSummary>> {
  const summariesById = new Map<string, TestVersionSummary>();
  if (versionIds.length === 0) return summariesById;

  for (const document of await getVersionSummarySnapshots(db, versionIds)) {
    try {
      summariesById.set(document.id, parseVersionSummarySnapshot(document));
    } catch (error) {
      console.error(`Test version ${document.id} could not be projected safely; skipping its mocks`, error);
    }
  }
  return summariesById;
}

// Authored versions are JSON documents. Optional properties left undefined by
// the editor or ID regenerator must be omitted before passing them to Firestore.
function versionDocumentForWrite<T extends TestVersion>(version: T): T {
  const json = JSON.stringify(version);
  if (Buffer.byteLength(json, 'utf8') > 750 * 1024) {
    throw new TestServiceError('TEST_VERSION_TOO_LARGE', 'This version is too large to save safely.', 422);
  }
  return JSON.parse(json) as T;
}

export function buildVersion(
  now: () => string,
  input: TestVersionInput,
  actorId: string,
  created?: Pick<TestVersion, 'createdAt' | 'createdBy'>
): TestVersion {
  const timestamp = now();
  const parsedInput = testVersionInputSchema.parse(input);
  return versionDocumentForWrite(
    testVersionDocumentSchema.parse({
      ...parsedInput,
      ...getTestVersionSummaryFields(parsedInput.pages),
      createdAt: created?.createdAt ?? timestamp,
      createdBy: created?.createdBy ?? actorId,
      updatedAt: timestamp,
      updatedBy: actorId,
    }) as TestVersion
  );
}

export function buildVersionDraft(
  now: () => string,
  testId: string,
  input: TestVersionDraftInput,
  actorId: string,
  created?: Pick<TestVersionDraft, 'createdAt' | 'createdBy'>
): TestVersionDraft {
  const timestamp = now();
  return versionDocumentForWrite(
    testVersionDraftDocumentSchema.parse({
      ...input,
      testId,
      ...getTestVersionSummaryFields(input.pages),
      createdAt: created?.createdAt ?? timestamp,
      createdBy: created?.createdBy ?? actorId,
      updatedAt: timestamp,
      updatedBy: actorId,
    }) as TestVersionDraft
  );
}
