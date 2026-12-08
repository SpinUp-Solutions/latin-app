import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { assertFails, assertSucceeds, initializeTestEnvironment } from '@firebase/rules-unit-testing';
import { deleteField, doc, setDoc, updateDoc } from 'firebase/firestore';

const environment = await initializeTestEnvironment({
  projectId: 'demo-latin-app',
  firestore: { rules: await readFile(new URL('../firestore.rules', import.meta.url), 'utf8') },
});

try {
  const uid = randomUUID();
  const owner = doc(environment.authenticatedContext(uid).firestore(), 'users', uid);
  const other = doc(environment.authenticatedContext('other-user').firestore(), 'users', uid);
  const guest = doc(environment.unauthenticatedContext().firestore(), 'users', uid);
  await assertFails(setDoc(owner, { role: 'admin' }));
  await assertSucceeds(setDoc(owner, { role: 'student', firstName: 'First' }));
  await assertSucceeds(updateDoc(owner, { firstName: 'Changed' }));
  await assertFails(updateDoc(owner, { role: 'admin' }));
  await assertFails(updateDoc(owner, { role: deleteField() }));
  await environment.withSecurityRulesDisabled(ctx =>
    updateDoc(doc(ctx.firestore(), 'users', uid), { role: deleteField() })
  );
  await assertSucceeds(updateDoc(owner, { firstName: 'Legacy' }));
  await assertFails(updateDoc(owner, { role: 'student' }));
  await assertFails(updateDoc(other, { firstName: 'Other' }));
  await assertFails(updateDoc(guest, { firstName: 'Guest' }));
  console.log('Verified current and legacy owner profile updates, role immutability and ownership.');
} finally {
  await environment.cleanup();
}
