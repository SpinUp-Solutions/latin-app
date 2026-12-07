import type { Firestore, Transaction } from 'firebase-admin/firestore';
import {
  runVocabularyContentExclusiveMutation,
  runVocabularyContentMutation,
} from '@/src/lib/vocabulary-pools/sync-lock.server';

// Reserve one write for the transaction audit when invoked through the teacher connector.
const BATCH_SIZE = 199;

/** Each batch assigns absolute positions. Resubmitting the complete order
 * after a partial failure converges to the same ordering. */
export async function writeCurriculumOrder<T, R>(
  db: Firestore,
  order: T[],
  write: (tx: Transaction, batch: T[], offset: number) => Promise<R[]>
): Promise<R[]> {
  if (order.length <= BATCH_SIZE) return runVocabularyContentMutation(db, tx => write(tx, order, 0));
  return runVocabularyContentExclusiveMutation(db, async lockOwnerId => {
    const result: R[] = [];
    for (let offset = 0; offset < order.length; offset += BATCH_SIZE) {
      const batch = order.slice(offset, offset + BATCH_SIZE);
      result.push(...(await runVocabularyContentMutation(db, tx => write(tx, batch, offset), { lockOwnerId })));
    }
    return result;
  });
}
