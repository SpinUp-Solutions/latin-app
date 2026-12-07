# Firebase rules upload check · 6 December 2026

**Retest on 7 December.** The revised Firestore rule is active in development. A legacy owner saved and reloaded a profile, all three editors uploaded and opened audio, and standalone mock creation reached its saved detail page. The application fixes were tested in a local production build connected to live dev Firebase. Production deployment is pending.

## Initial upload decision

At the start of the review, the candidate rejected profile edits for accounts whose user document lacked `role`. The Storage file matched the active production Storage release byte for byte.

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

Cleanup verified removal of the temporary Auth account, profile, feedback report, activity entry and active Storage objects. At this point the missing-role failure blocked the Firestore rollout.

## Expanded workflow QA on 7 December

**Students could save, resume and submit answers in both a regular test and a mock test. Three admin interactions failed.** Chromium exercised a local production build of the app using live dev Auth, Firestore and Storage. The accounts were synthetic. The student used existing published dev assessments, and the admin created separate unpublished content. The active dev rules still matched the checked-in files.

### Failures observed

1. **Audio uploads in regular and mock test version editors do nothing.** In each editor, open a fill-in-the-blank exercise, select a WAV and click the enabled **Upload** button. The file stays selected. The browser sends zero upload requests and shows no completion. The uploader requires a current lesson ID, and selecting a test version explicitly clears the current lesson. This fails before Firebase sees a request. [Uploader](../../src/components/ui/admin/content-editor/AudioUploadSection.tsx) · [Editor state](../../src/store/slices/lessonEditorSlice.ts)
2. **The uploaded filename link in the lesson editor returns HTTP 403.** The adjacent Play button played the same file to the end. The link opens the stored object URL directly, while the player requests a signed URL. Use the existing authorized signing path for the link or remove the link and retain playback. [Upload controls](../../src/components/ui/admin/content-editor/AudioUploadSection.tsx) · [Audio playback](../../src/hooks/useAudio.ts)
3. **Saving a standalone mock leaves the admin on the creation form.** Add a scored exercise and click **Save Test**. The hidden mock and its version persist and can be reopened and edited. The browser stays on `/admin/mock-tests/create`. A separate emulator check confirmed the POST returned 201 before the navigation assertion failed. Regular test creation reached its edit page. The regular editor defers navigation through its post-save callback, while the mock create page pushes the route during the save. [Mock creation](../../src/app/admin/%28shell%29/mock-tests/create/page.tsx) · [Regular test creation](../../src/app/admin/%28shell%29/tests/create/page.tsx)

### Live dev checks that passed

- **Lesson authoring and audio.** In the lesson builder, an admin created a lesson with a text block, uploaded a WAV, saved, reopened and edited the lesson. Firestore contained the expected object path. An authenticated student obtained a signed URL that returned the original WAV bytes. Chromium played the file in the editor. Removing it in the editor deleted the object and saving cleared the lesson reference.
- **Lesson progress.** The student’s authenticated progress API accepted ten page visits, two exercise completions and the finish action. Firestore recorded the prerequisite lesson as completed and the student could start the next regular test.
- **Regular test.** The student entered a text answer, saw it after reloading and resuming, acknowledged omissions, and submitted. The in-progress attempt and final review both contained the entered answer. The student opened the result review and downloaded a valid PDF.
- **Mock test.** The student selected a multiple-choice answer, reloaded, resumed with the choice intact, confirmed the sections and submitted. The final review retained the selection, the score was 1/1, and PDF export succeeded.
- **Admin assessments and catalogs.** The normal test editor created a test and its scored version. The standalone mock editor created both underlying records. Version edits persisted and survived reload for both. The admin APIs also listed vocabulary words, pools, tests, mocks and the learning path. Practice-category creation, rename, archive and deletion succeeded.

All **27 existing Chromium acceptance tests** passed on local emulators. They add coverage for retakes, progression gates, section locking, admin mock assignment, feedback review and vocabulary editing. The additional standalone-mock navigation check above reproduced a gap in that suite. Hosted frontend configuration, live AI generation, every exercise type and shared publication/reordering were outside the live dev pass.

The temporary accounts, lesson, audio, practice category, student attempts, result reviews, summaries and progress were cleaned up. The unplaced QA test and the archived QA mock remain in dev with their versions. Neither is available to students.

## Fixes and live dev retest

- **Legacy profiles.** The Firestore update rule permits owners to change profile fields while keeping the role field immutable, including when it is absent. The web client displays a missing role as Student and preserves the profile’s other fields. A temporary owner changed their name, reloaded and saw the saved value. Firestore still had no role field on that document.
- **Assessment uploads.** The normal and mock editors now use the edited version’s ID for audio storage. Each new assessment recording gets a distinct object, and removing it from the version detaches its reference so existing attempts can keep playing their audio. Live dev returned the original WAV bytes for each upload.
- **Audio filenames.** Clicking the uploaded filename in the lesson, normal test and mock editors opened a fresh signed URL in a separate tab. Chromium loaded the media from the dev bucket. Storage permissions stayed the same.
- **Mock navigation.** Creation now replaces the create route after the editor finishes saving and clearing its navigation guard. A live dev mock reached its detail page, stayed hidden from students, and reopened after reload with its version and audio intact.

The retest accounts, profiles and QA audio objects were removed. The standalone mock used for the retest was archived. The production project and hosted frontend were outside this deployment.
