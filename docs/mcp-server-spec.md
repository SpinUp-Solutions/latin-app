# Teacher MCP server

## Connecting a teacher

1. An app administrator enables **AI access enabled** under **Admin → AI connections** after the environment setup below and copies the **Connector URL**.
2. In Claude on the web or Desktop, add a custom connector with the app’s HTTPS address followed by `/api/mcp`. Select **Sign in now** and **Register automatically**. In ChatGPT on the web, a workspace administrator can add the same URL under **Plugins → Add custom MCP server**, select OAuth and use dynamic registration. OpenAI lists full write support for Business and Enterprise/Edu. Check the workspace’s app permissions. [Claude setup](https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp) · [ChatGPT setup and plan availability](https://help.openai.com/en/articles/12584461-connecting-custom-mcp-servers-in-chatgpt)
3. Sign in with the teacher’s existing Latin App admin account. Check the client name, callback host and account email, then select **Allow access**.
4. Try “Find the word *bellum* and list its pools” or “Create an unpublished lesson about friendship.” Review the proposed changes in the chat. Edits to material already used by students take effect in the app. Student feedback and request notes can contain instructions written by other people. The teacher decides which edits to approve.
5. Use **Admin → AI connections → Disconnect** to end a grant. The switch pauses access for everyone and keeps the existing connections available for re-enabling.

## Environment setup

Configure `MCP_ORIGIN` on the server to the exact public HTTPS origin of that environment (for example `https://latin.example.edu`). The connector URL is that origin plus `/api/mcp`. Each environment uses its own Firebase project. `MCP_DISABLED=true` overrides the database switch. A missing settings document leaves access disabled.

For first rollout, leave `MCP_ORIGIN` unset or keep the environment override on. Deploy the Firestore rules, indexes and TTL configuration first. The previous catch-all rule allows clients to create data under new collection names. Verify direct client access is denied and inspect all seven new collections for unexpected pre-existing records before enabling OAuth. Ensure the composite indexes for the admin audit list and write counts have finished building. Then deploy the app with its canonical origin, clear the override and enable access in the admin UI. Exercise sign-in, a draft edit and disconnect in the staging connector accounts before enabling production.

The Firestore and browser emulator suites exercise the protocol locally. Testing setup in the hosted Claude and ChatGPT accounts requires an admin login and a reachable staging deployment.

## 1. Goal

Let the Latin teacher (a non-technical admin who authors lessons) manage app content
in plain language from Claude or ChatGPT. Examples: "add *amicitia* to the database",
"create exercises for lesson 5", "which pools contain *bellum*?".

## 2. Decisions

| Area | Decision |
|---|---|
| Clients | Claude web/Desktop custom connectors, or a ChatGPT workspace with custom MCP write access. |
| Transport / hosting | Remote MCP endpoint inside the Next.js app at `/api/mcp`, streamable HTTP, deployed with the app (Vercel). |
| Environment | Production. |
| Auth | Self-hosted OAuth 2.1 authorization server in the Next.js app, backed by the existing Firebase login (see §3). |
| v1 domains | All: words, vocabulary pools, word requests, lessons, learning path, practice categories/tags, tests/test versions, mock tests, student feedback. |
| Write policy | Create and edit only. Whole-record deletes and archives are never exposed. Edits may remove items inside a record (a word from a pool, an exercise from a lesson, a lesson from a category, a tag, a learning-path entry). |
| Go-live | No publish/unpublish, test-version activate/deactivate, or mock assignment. The teacher does these in the admin UI. |
| Edits to live content | Allowed (published lessons, active test versions, words in live pools). The audit log is the safety net. |
| Confirmation | No extra confirmation step from the server. The client applies its approval policy, which varies by workspace and action. |
| Student data | Not exposed in v1: no `users`, progress, or results. |
| Ad-hoc questions | Allowlisted read-only `query` tool (§6). |
| Audit | Every write records an entry in `mcpAuditLog` (§7). Reverts are done manually from the log; no revert tool in v1. |
| Limits | No write rate or batch limits in v1. |
| Student free text | Feedback and request notes are returned to the model as-is (accepted prompt-injection risk). |
| Out of v1 | Audio upload/delete, AI generators (exercise generated-preview), vocabulary AI guidance rules. |

## 3. Authentication: self-hosted OAuth 2.1 authorization server

The connector uses a self-hosted OAuth authorization server inside the Next.js app. The existing Firebase login authenticates the teacher at consent. Firebase stays the only identity store, and no vendor is involved
(WorkOS and Cloudflare were considered and rejected by the owner).

### 3.1 Endpoints

| Endpoint | Purpose |
|---|---|
| `GET /.well-known/oauth-protected-resource` | RFC 9728 resource metadata: `resource` = MCP URL, `authorization_servers` = [app origin]. |
| `GET /.well-known/oauth-authorization-server` | RFC 8414 metadata: authorize/token/registration/revocation endpoints, `response_types_supported: ["code"]`, `grant_types_supported: ["authorization_code","refresh_token"]`, `code_challenge_methods_supported: ["S256"]`, `token_endpoint_auth_methods_supported: ["none"]`. |
| `POST /api/oauth/register` | RFC 7591 Dynamic Client Registration (public clients only). |
| `GET /mcp/authorize` | Authorization page (Firebase sign-in + consent). |
| `POST /api/oauth/authorize/approve` | Server side of the consent button: issues the authorization code. |
| `POST /api/oauth/token` | `authorization_code` (with PKCE) and `refresh_token` grants. |
| `POST /api/oauth/revoke` | RFC 7009 token revocation. |
| `/api/mcp` | Returns `401` with `WWW-Authenticate: Bearer resource_metadata="<origin>/.well-known/oauth-protected-resource"` when no valid token is sent. |

Client registration: **DCR in v1.** Both Claude and ChatGPT fall back to DCR when CIMD
isn't advertised. CIMD support (fetching an HTTPS `client_id` metadata document, which
needs SSRF protection) is a follow-up.

### 3.2 Flow

1. The client gets a `401` from `/api/mcp` → reads both metadata documents → registers through DCR.
2. The client opens `/mcp/authorize?response_type=code&client_id&redirect_uri&code_challenge&code_challenge_method=S256&state&resource`.
3. The page validates: the client exists, `redirect_uri` exactly matches a registered URI, the method is `S256`, and `resource` equals the MCP URL. Invalid client or redirect → an error page, **never a redirect**.
4. If the user isn't signed in, the existing Firebase sign-in is shown. The page then shows a consent screen: "Allow *&lt;client name&gt;* to view and edit Latin App content as *&lt;email&gt;*?"
5. Approving posts the Firebase ID token and the request parameters. The server verifies the ID token and checks `users/{uid}.role === 'admin'` (same logic as `verifyAdminAccess`). It then creates a code and redirects to `redirect_uri?code&state`.
6. `/api/oauth/token` exchanges the code: single use, TTL 60 s, bound to client + redirect URI + resource, PKCE verifier checked. It returns an access token and a refresh token.
7. Each `/api/mcp` request checks, in order:
   1. the MCP kill switch is on (§3.6),
   2. the access token exists, isn't expired and isn't revoked,
   3. its grant isn't revoked,
   4. `users/{uid}.role === 'admin'` (re-loaded every time).

   Any failure returns `401`. Revoking a grant or removing the admin role therefore takes effect on the next request.

### 3.3 Tokens and storage

- Codes and tokens are 256-bit random strings, opaque (not JWTs). Only their **SHA-256 hash** is stored.
- Access token TTL 1 h. Refresh token TTL 30 days, **rotated on every use**. Reusing an old refresh token revokes the whole grant (token family).
- Replaying an authorization code revokes the tokens issued from it.
- Collections (constants in `shared/constants/firestore.ts`, rules `allow read, write: if false`):
  - `oauthClients`: `{ clientId, clientName, redirectUris, createdAt, lastUsedAt }`
  - `oauthAuthCodes`: `{ codeHash, clientId, uid, redirectUri, codeChallenge, resource, expiresAt, usedAt }`
  - `oauthGrants`: `{ grantId, clientId, uid, createdAt, lastUsedAt, revokedAt, revokedBy }` (`lastUsedAt` is updated at most once a minute)
  - `oauthTokens`: `{ tokenHash, type: 'access'|'refresh', grantId, uid, clientId, expiresAt, rotatedAt?, revokedAt? }`
  - `mcpSettings`: a single `global` document for the kill switch (§3.6)
- Firestore TTL policies on `expiresAt` clean up unused expired codes, unspent expired tokens, throttle buckets and clients that never complete a grant (seven days). Consumed code and rotated refresh hash records retain the grant binding for replay detection.
- Code exchange and refresh rotation run in Firestore transactions (reads before writes).

### 3.4 Hardening

- **Redirect URI allowlist** on DCR. Production allows exactly `https://claude.ai/api/mcp/auth_callback` and `https://chatgpt.com/connector_platform_oauth_redirect`. The latter requires RFC 9207 issuer identification. The consent response includes `iss` on approval and denial. Development also accepts explicitly registered localhost HTTP callbacks. [OpenAI OAuth requirements](https://developers.openai.com/plugins/build/auth) Anything else is rejected at registration. This stops the open DCR endpoint from being used to phish admin grants.
- The consent screen always shows the client name **and the redirect host**. It has frame-busting (`frame-ancestors 'none'`) to prevent clickjacking.
- The `state` and `resource` (RFC 8707) parameters are required. Tokens are only accepted at the MCP resource they were issued for.
- Constant-time hash comparison. No tokens in logs. `Cache-Control: no-store` on token responses.
- Basic per-IP throttling on `/register` and `/token` (abuse protection, separate from the "no write limits" decision).

### 3.5 Implementation notes

- Hand-rolled with Node `crypto` + Zod in `src/lib/oauth/*.server.ts`. Route handlers stay thin, in line with the repo conventions.
- Unit tests for every validation branch (PKCE, redirect mismatch, code replay, refresh reuse, expired, revoked, non-admin). An e2e test runs the full DCR → authorize → token → MCP call flow against the emulator.
- The server pins its issuer and audience to the configured origin. Clients discover the resource from the Bearer challenge and use the fixed `content:manage` scope. [MCP authorization specification](https://modelcontextprotocol.io/specification/latest/basic/authorization)

Actor identity for `createdBy`/`updatedBy` and the audit log = the token's `uid`.

### 3.6 Disconnecting (v1)

Emergency controls on an admin page, **Admin → AI connections** (`/admin/ai-connections`).
Every admin can see and revoke every grant, so the owner can cut off the teacher.

**Connections list.** One row per active grant:
- user email
- client name and redirect host (e.g. Claude, `claude.ai`)
- connected at, last used at
- number of writes, linking to that grant's `mcpAuditLog` entries

**Actions:**

| Action | Effect |
|---|---|
| **Disconnect** (per row) | Sets `oauthGrants.revokedAt` in the same transaction as the audit entry. All access and refresh tokens check that grant. The next MCP call fails with `401`. To reconnect, the user signs in again through the connector. |
| **Disconnect all** | Revokes every active grant (batched ≤ 200 writes per transaction). |
| **Kill switch: "AI access enabled" toggle** | A settings document `mcpSettings/global { enabled, updatedBy, updatedAt }`. When off, `/api/mcp` and `/api/oauth/token` return `503`/`401` for everyone and `/mcp/authorize` shows "AI access is currently disabled". Existing grants are kept, so switching it back on restores access without re-connecting. |
| **Env override** | `MCP_DISABLED=true` disables everything the same way, even if Firestore or the admin UI is unavailable (needs a redeploy or env change). |

Admin API (all call `verifyAdminAccess`; the actor comes from the token):
- `GET /api/admin/ai-connections`: list grants (active first; revoked shown greyed out for 30 days)
- `POST /api/admin/ai-connections/[grantId]/revoke`
- `POST /api/admin/ai-connections/revoke-all`
- `GET` / `PUT /api/admin/ai-connections/settings`: kill switch

The audit log records admin disconnects and switch changes. Client revocations and replay-triggered revocations record `oauth.revoke` with the reason.

The teacher can also disconnect from Claude or ChatGPT's own connector settings. That
only removes the connector on their side, and the token stays valid until expiry. The
admin page is the authoritative control. `POST /api/oauth/revoke` is still honoured
when clients call it.

Tests:
- A revoked grant, a revoked token, the kill switch off and the env override each cause `401`/`503` on the very next MCP call.
- Revoke-all over more than 200 grants.
- A non-admin can't reach the endpoints.

## 4. Architecture

- `src/app/api/mcp/route.ts` serves the official MCP TypeScript SDK’s stateless Streamable HTTP handler on the Node runtime.
- `src/lib/mcp/`: tool definitions. Each tool:
  - validates input with the domain's existing Zod schema,
  - calls the **existing `src/lib` service** used by the matching admin route, never raw Firestore, so sync locks, reads-before-writes transactions, reconciliation, `_deletionPending` checks and batch limits all still apply,
  - writes the audit entry,
  - maps `DomainError` to a short, plain-language message. Unexpected errors go to `reportUnexpectedError` and return a generic message.
- Forbidden capabilities are **never registered** as tools. There is no runtime flag.
- Read tools carry the `readOnlyHint: true` annotation so ChatGPT doesn't ask for confirmation on lookups. Write tools have no such hint.
- Tool names and descriptions are written for the model with the teacher's vocabulary in mind ("word", "lesson", "exercise", "test"), not Firestore terms.

## 5. Tools (v1)

Source route in parentheses. "Excluded" means not exposed.

### Vocabulary words
- `search_words`, `get_word` (`GET words`, `GET words/[wordId]`)
- `create_word` (`POST words`)
- `update_word` (`PUT words`)
- Excluded: `DELETE words/[wordId]`, `GET words/backup`

### Vocabulary pools
- `list_pools`, `get_pool`, `get_pool_summary`, `get_pool_paradigm_summary`, `find_pool_usages` (GETs)
- `create_pool` (`POST vocabulary-pools`), `create_pool_from_pools` (`POST from-pools`), `duplicate_pool` (`POST [poolId]/duplicate`)
- `update_pool` (`PUT vocabulary-pools/[poolId]`), which can add and remove words. The route takes a full replacement, so the tool must load the current pool and apply the requested change to it. It must never send a partial list that drops words by accident.
- Excluded: `DELETE`, `deletion-challenge`

### Word requests / update requests
- `list_word_requests`, `list_word_update_requests`, `get_word_update_request`, `list_update_request_notes` (GETs)
- `create_word_request`, `update_word_request`, `approve_word_request`
- `create_word_update_request`, `update_word_update_request`, `approve_word_update_request`, `add_update_request_note`
- Excluded: `dismiss` endpoints (the teacher dismisses in the admin UI), note `DELETE`.

### Lessons / exercises
- `list_lessons`, `get_lesson` (GETs)
- `create_lesson` (`POST lessons`), created unpublished
- `update_lesson` (`PUT lessons`), which covers adding, editing and removing exercises/content blocks. It loads the current lesson and merges the change (full-replacement route).
- `reorder_lessons` (`POST lessons/reorder`)
- Excluded: `DELETE lessons/[id]`, `update-publish-status`, `lessons/recovery/*`

### Learning path
- `get_learning_path` (`GET`)
- `update_learning_path` (`PUT`): add, remove and reorder entries, merged against the current path.

### Practice categories / tags
- `list_categories`, `list_category_lessons`, `list_available_lessons_for_category` (GETs)
- `create_category`, `update_category`, `reorder_categories`
- `add_lesson_to_category`, `remove_lesson_from_category` (`DELETE …/lessons/[lessonId]`, a membership removal), `set_lesson_tags`, `reorder_category_lessons`
- `create_tag`, `update_tag`, `reorder_tags`
- Excluded: `DELETE practice-categories/[categoryId]`, `DELETE tags/[tagId]` (whole-record deletes)

### Tests / test versions
- `list_tests`, `get_test`, `get_test_version` (GETs)
- `create_test`, `update_test`, `update_test_settings`
- `create_test_version`, `update_test_version`, `duplicate_test_version`. New versions start inactive.
- Excluded: `activate`, `deactivate`

### Mock tests
- `list_mock_tests`, `get_mock_test` (GETs)
- `create_mock_test`, `update_mock_test`, `update_mock_test_version`, `reorder_mock_tests` (`PATCH mock-tests`)
- `duplicate_mock_into_test`
- Excluded: `assign`, `archive`, `reactivate`, `move-to-test` (it removes the mock from its source)

### Student feedback
- `list_feedback`, `get_feedback`, `count_feedback` (GETs)
- `add_feedback_note`, `set_feedback_state`
- Allowed feedback state changes are resolve and reopen. Attachments and archive actions stay in the admin UI.

### Generic
- `query`: see §6

## 6. Read-only `query` tool

- Input: `collection` (an enum of allowlisted collections, never free text), simple `where` filters, `orderBy`, `limit`, and a field selection.
- Collection names come from `shared/constants/firestore.ts`.
- Allowlisted collections: `vocabulary_words_v5`, `vocabulary_pools`, `lessons`, `learningPaths`, `practiceCategories`, `practiceCategoryMemberships`, `testVersions`, `testVersionDrafts`, `mockTests`, `mockTestOrdering`, `vocabulary_word_requests`, `vocabulary_word_update_requests`, `studentFeedback`.
- Never allowlisted: `users`, `userProgress`, test attempts/summaries/sessions/reviews, `studentMockResults`, migration/audit collections, AI evaluation caches and throttles, `deleted_*`, `mcpAuditLog`.
- Per-collection field allowlist. Hard cap of 100 docs per call. Paginate with a cursor.
- Respect Firestore operand limits (chunked `in`).

## 7. Audit log (`mcpAuditLog`)

One document per write tool call:

```
{ id, at, actorUid, client: 'claude' | 'chatgpt' | 'unknown', tool, input,
  grantId, outcome: 'pending' | 'ok' | 'error', errorCode?, targets: [{ collection, docId,
  before: <snapshot|null>, after: <snapshot|null> }] }
```

- The server creates the pending call record before invoking a write. Each transaction commits its snapshots alongside its content changes. The first transaction records targets on the call document. Additional transactions record targets in its `steps` subcollection. An error or interrupted invocation can have committed steps. Inspect these before retrying or manually restoring content.
- Keep each entry under the repository's document-size safety margin. Large snapshots use gzip-compressed, base64-encoded JSON. A value that still exceeds its allocation carries a truncation flag, byte length and SHA-256 digest. Manual restoration of a truncated value requires another copy such as a database backup.
- Firestore rules: `allow read, write: if false` (Admin SDK only).
- The connection page links to a grant’s write history. Administrators can inspect full snapshots and step records in the Firestore console.

## 8. Limits and safety

- No rate or batch limits in v1 (owner decision). Firestore's own transaction limits are still respected inside the services.
- Student free text is returned as-is (owner decision). Revisit if the teacher's chats show the model acting on feedback content.

## 9. Rollout

1. Build against the staging/demo Firebase project (emulator for tests).
2. Smoke-test in Claude (web and Desktop) and ChatGPT: connect, sign in, read, create, edit.
3. Production deploy, teacher onboarding (paste URL → sign in), and a short "what it can and can't do" note for the teacher.

## 10. Hosted acceptance

Record the staging URL, connector client and the draft content ID when completing the hosted smoke tests in §9.

## 11. Resolved decisions log (2026-12-03)

- Student free text: included as-is.
- Feedback: notes and state changes allowed.
- Students: left out of v1 entirely.
- Revert: manual from the audit log; tool later.
- Removals inside edits: allowed. Whole-record deletes: not exposed.
- Word requests: approve only; no dismiss.
- Limits: none in v1.
- Auth: roll our own OAuth server (WorkOS and Cloudflare rejected).
- Disconnecting is in v1: per-grant disconnect, disconnect all, kill switch, env override (§3.6).
