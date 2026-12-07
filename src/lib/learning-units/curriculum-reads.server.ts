import type { DocumentReference, DocumentSnapshot, Firestore, Transaction } from 'firebase-admin/firestore';

export async function readCurriculumDocuments(
  reader: Firestore | Transaction,
  refs: DocumentReference[],
  fieldMask?: string[]
) {
  const snapshots: DocumentSnapshot[] = [];
  for (let offset = 0; offset < refs.length; offset += 200) {
    const batch = refs.slice(offset, offset + 200);
    snapshots.push(...(await (fieldMask ? reader.getAll(...batch, { fieldMask }) : reader.getAll(...batch))));
  }
  return snapshots;
}
