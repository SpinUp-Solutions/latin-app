import { z } from 'zod';
import { RequestError } from '@/src/lib/domain-error';
import { firestoreDocumentIdSchema } from '@/src/lib/learning-units/schemas';
import { estimateFirestoreDocumentBytes } from '@/src/lib/tests/firestore-size';

// Stored references must identify the exact document the caller will open.
export const vocabularyDocumentId = z
  .string()
  .refine(
    id => id === id.trim() && firestoreDocumentIdSchema.safeParse(id).success,
    'Expected a single Firestore document ID.'
  );

export function assertVocabularyDocumentSize(document: Record<string, unknown>) {
  if (estimateFirestoreDocumentBytes(document) > 900 * 1024) {
    throw new RequestError(413, 'VOCABULARY_DOCUMENT_TOO_LARGE', 'This vocabulary record is too large to save safely.');
  }
}
