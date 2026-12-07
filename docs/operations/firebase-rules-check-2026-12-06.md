# Firebase rules upload check · 6 December 2026

**Hold the Firestore upload until profile edits work for accounts whose user document has no `role` field.** A signed-in owner can change their name under the previous production rules. The same update under the repository rules returns `permission-denied`. The Storage file matches the active production Storage release byte for byte.

The review covers the files selected by `firebase.json` at `17683067`. The `production` branch at `cc4f0a6b` had the same source tree. Release comparisons used read-only requests. The initial checks used local Firebase emulators and synthetic accounts. The follow-up below used live development services. The default CLI alias selects development, so an upload decision should name the intended project. [Project aliases](../../.firebaserc)

## What breaks on the profile page

The profile form saves first name, last name, username and date of birth. The proposed update rule reads both the old and new value of `role`, including when the client only changes a name. If the stored document lacks that field, both versions lack it and the rule evaluation fails. The profile page then displays “Failed to update profile. Please try again.” An ordinary registration creates the field with the value `student`. [Profile form](../../src/app/profile/page.tsx) · [Firestore rules](../../firestore.rules) · [Registration](../../src/app/%28auth%29/register/page.tsx)

In an isolated Firestore emulator, I seeded four synthetic profiles and submitted the profile form's update as each owner. I repeated the check against the active production rules source and the repository candidate.

- **Existing student, teacher and admin role values** — all three owners could save under both rulesets.
- **Missing role field** — the owner could save under the previous rules. The candidate denied the update because the field was undefined.

**Suggested correction.** Keep the existing authentication and owner checks. For updates, use `!request.resource.data.diff(resource.data).affectedKeys().hasAny(['role'])`. Adding, changing or removing the role changes that key. Editing an unrelated field leaves it untouched, including when both versions omit it. In a scratch copy of the rules, all four owner profile edits passed with this condition. Separate assertions confirmed that adding, replacing or deleting the role and editing another owner’s profile were denied. Add the missing-field case to the rules suite alongside role immutability and ownership checks before release. [Firebase field-level rules](https://firebase.google.com/docs/firestore/security/rules-fields)

For existing accounts, a trusted administrator can also verify the intended role and repair the profile through the Admin SDK. That addresses a separate display issue. The auth provider falls back to empty profile fields when its schema rejects a missing role. The suggested rule change alone lets an owner save but leaves that display issue in place. [Profile schema](../../src/store/slices/authSlice.ts) · [Auth provider](../../src/components/auth/auth-provider.tsx)

## What the current app needs from Firebase

- **Firestore in the browser.** Registration queries username availability before sign-in and creates the signed-in student's profile. The auth provider subscribes to the owner's profile, and the profile editor checks new usernames before saving. The read and create rules support those operations. [Auth provider](../../src/components/auth/auth-provider.tsx) · [Registration](../../src/app/%28auth%29/register/page.tsx)
- **Firestore on the server.** Lesson, progress, assessment, vocabulary and feedback routes use the Admin SDK. Rules that deny direct browser access to those collections preserve that server path. IAM and the routes' own authorization checks still apply. [Admin initialization](../../src/services/firebase-admin.ts) · [Firebase server SDK access](https://firebase.google.com/docs/firestore/security/get-started)
- **Cloud Storage.** The browser uploads feedback to the signed-in user's draft folder. The client and rules agree on the path, MIME types and size caps. The server copies submitted attachments and handles lesson audio through its own credentials. [Upload hook](../../src/hooks/useFeedbackUploads.ts) · [Feedback contract](../../shared/student-feedback/index.ts) · [Storage rules](../../storage.rules)

## Access the candidate still grants

The username check reads whole user documents, and the rules also permit public reads of lesson documents, including unpublished ones. The final Firestore wildcard grants reads and writes to collections outside its exclusion list. Prefer an explicit allowlist for the browser operations above and a limited username-availability endpoint before restricting profile reads. [Firestore rules](../../firestore.rules)

## Emulator verification on 6 December

- **Chromium, using the candidate rules.** A new student registered and reached the dashboard. A seeded admin saved a profile edit and saw it after reload with the admin role preserved. A student signed in, uploaded a PNG and received a feedback reference. The submitted Firestore report and copied image bytes matched the submission, and the draft upload was removed.
- **Legacy account in Chromium.** Sign-in succeeded and the profile page displayed Student. Saving valid profile details showed the error quoted above. A before-and-after emulator read confirmed that the document stayed unchanged.
- `npm run test:firestore-rules` passed against the checked-in file. It exercises protected vocabulary, feedback and assessment data. The owner profile comparison above covers a gap in that suite.
- `npm run test:storage-rules` passed, including allowed owner uploads, forbidden operations, media limits and the server attachment test.

The review covers the repository web client. Older cached builds, external clients, production IAM and signed URL generation were outside the browser checks. The account compatibility issue is independent of those limits.

## Live development QA on 7 December

At 10:38 UTC, Firebase released the checked-in Firestore and Storage rules to `latin-app-dev`. Firestore received a new ruleset. Storage reused its existing ruleset. After QA, both active releases matched the repository files byte for byte.

Chromium ran the repository web app on localhost against live dev Authentication, Firestore and Storage. One temporary student account exercised both profile shapes.

- **Registration and dashboard passed.** The app created a student profile, signed in successfully on a fresh browser session and received HTTP 200 from the authenticated dashboard endpoint.
- **An ordinary profile save passed.** The owner changed their last name and saw it after reload. A server read confirmed the saved value.
- **Feedback with a PNG passed.** The upload reached Ready. Submission returned HTTP 201 and a reference. The submitted file matched the original bytes and the draft upload was removed.
- **The legacy profile save failed.** After removing only the temporary profile’s role using the Admin SDK, the owner signed in again. The form displayed Student and rejected a valid save. A server read confirmed the document was unchanged, and the client SDK returned `permission-denied` on an owner name edit. The previous dev rules already used the same role check.
- **The four newly restricted collections denied direct reads.** With the same student credentials, the SDK could read the owner’s profile. A read of a synthetic document ID in each of the four newly restricted vocabulary collections returned `permission-denied`.

Cleanup verified removal of the temporary Auth account, profile, feedback report, activity entry and active Storage objects. The checked-in rules remain active in dev. **Hold production Firestore rollout until the missing-role case passes.**
