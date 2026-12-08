import type { Firestore, Transaction } from 'firebase-admin/firestore';
import {
  runVocabularyContentExclusiveMutation,
  runVocabularyContentMutation,
} from '@/src/lib/vocabulary-pools/sync-lock.server';

// One write in each transaction is available for a connector audit record.
const PLANNED_WRITES_PER_BATCH = 199;

type PlannedWrite = () => void;
export type CategoryMutationPlan<T> = { writes: PlannedWrite[]; result: T };

/** Preserve the effective order even between batches when legacy positions
 * are duplicated or sparse. Move left starting at the front and right
 * starting at the back, so an interrupted compact can recompute its plan. */
export function compactOrderChanges<T>(
  ordered: T[],
  position: (item: T) => number,
  move: (item: T, index: number) => void
): PlannedWrite[] {
  const left: PlannedWrite[] = [],
    right: PlannedWrite[] = [];
  ordered.forEach((item, index) => {
    const current = position(item);
    if (index < current) left.push(() => move(item, index));
    if (index > current) right.push(() => move(item, index));
  });
  return left.concat(right.reverse());
}

/** Read the relationship and its current order again before every batch.
 * Creates/deletes follow compaction, so retrying the same request converges. */
export async function applyCategoryMutation<T>(
  db: Firestore,
  plan: (tx: Transaction) => Promise<CategoryMutationPlan<T>>
): Promise<T> {
  const pending = Symbol('remaining writes');
  const attempt = (lockOwnerId?: string) =>
    runVocabularyContentMutation(
      db,
      async tx => {
        const { writes, result } = await plan(tx);
        if (writes.length <= PLANNED_WRITES_PER_BATCH) {
          writes.forEach(write => write());
          return result;
        }
        if (lockOwnerId) writes.slice(0, PLANNED_WRITES_PER_BATCH).forEach(write => write());
        return pending;
      },
      { lockOwnerId }
    );
  const result = await attempt();
  if (result !== pending) return result;
  return runVocabularyContentExclusiveMutation(db, async owner => {
    let next = await attempt(owner);
    while (next === pending) next = await attempt(owner);
    return next;
  });
}
