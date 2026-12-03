import { FieldValue, type Transaction } from 'firebase-admin/firestore';
import { z } from 'zod';
import { adminDb } from '@/src/services/firebase-admin';
import { MCP_AUDIT_LOG_COLLECTION, OAUTH_GRANTS_COLLECTION } from '@/shared/constants/firestore';
import {
  challengeFor,
  digest,
  identifier,
  invalidGrant,
  matches,
  OAuthError,
  parseInput,
  requireAudience,
  resourceUrl,
  SCOPE,
  secret,
} from '@/src/lib/oauth/protocol.server';
import {
  activeGrant,
  checkEnvironment,
  clientRef,
  codeRef,
  codeSchema,
  grantRef,
  isAdmin,
  registeredClient,
  requireEnabled,
  tokenRef,
  tokenSchema,
} from '@/src/lib/oauth/store.server';

const common = {
  client_id: identifier,
  resource: z.string().max(2048),
  scope: z.literal(SCOPE).optional(),
  client_secret: z.never().optional(),
};
const codeRequest = z.object({
  ...common,
  grant_type: z.literal('authorization_code'),
  code: identifier,
  redirect_uri: z.string().max(2048),
  code_verifier: z.string().regex(/^[A-Za-z0-9._~-]{43,128}$/),
});
const refreshRequest = z.object({
  ...common,
  grant_type: z.literal('refresh_token'),
  refresh_token: identifier,
});

type Binding = { grantId: string; clientId: string; uid: string; scope: string; resource: string };
function issueTokens(tx: Transaction, binding: Binding, refresh: boolean) {
  const now = Date.now();
  function issue(type: 'access' | 'refresh', lifetime: number) {
    const raw = secret();
    const tokenHash = digest(raw);
    tx.create(tokenRef(tokenHash), {
      ...binding,
      tokenHash,
      type,
      expiresAt: new Date(now + lifetime),
      rotatedAt: null,
      revokedAt: null,
    });
    return raw;
  }
  return {
    access_token: issue('access', 3600_000),
    ...(refresh ? { refresh_token: issue('refresh', 30 * 86400_000) } : {}),
    expires_in: 3600,
    token_type: 'Bearer',
    scope: SCOPE,
  };
}

function revokeFamily(
  tx: Transaction,
  grant: { grantId: string; uid: string },
  reason: 'client' | 'code_replay' | 'refresh_reuse'
) {
  const at = new Date();
  const after = { revokedAt: at, revokedBy: reason };
  tx.update(grantRef(grant.grantId), after);
  const audit = adminDb.collection(MCP_AUDIT_LOG_COLLECTION).doc();
  tx.create(audit, {
    id: audit.id,
    at,
    actorUid: grant.uid,
    grantId: grant.grantId,
    client: 'unknown',
    tool: 'oauth.revoke',
    outcome: 'ok',
    input: { reason },
    targets: [
      {
        collection: OAUTH_GRANTS_COLLECTION,
        docId: grant.grantId,
        before: { revokedAt: null, revokedBy: null },
        after,
      },
    ],
  });
}

async function exchangeCode(tx: Transaction, params: z.infer<typeof codeRequest>) {
  const codeHash = digest(params.code);
  const ref = codeRef(codeHash);
  const stored = codeSchema.safeParse((await tx.get(ref)).data());
  if (!stored.success) throw invalidGrant();
  const code = stored.data;
  if (
    !matches(codeHash, code.codeHash) ||
    code.clientId !== params.client_id ||
    code.resource !== params.resource ||
    code.redirectUri !== params.redirect_uri ||
    !matches(challengeFor(params.code_verifier), code.codeChallenge)
  )
    throw invalidGrant();
  const binding = {
    grantId: code.grantId,
    clientId: code.clientId,
    uid: code.uid,
    scope: SCOPE,
    resource: code.resource,
  };
  if (code.usedAt) {
    const grant = await tx.get(grantRef(code.grantId));
    if (grant.get('revokedAt') === null && grant.get('uid') === code.uid && grant.get('clientId') === code.clientId)
      revokeFamily(tx, binding, 'code_replay');
    return null;
  }
  if (!code.expiresAt || code.expiresAt.toMillis() <= Date.now()) throw invalidGrant();
  const client = await registeredClient(tx, params);
  if (!(await isAdmin(tx, code.uid))) throw invalidGrant();
  const now = new Date();
  tx.create(grantRef(code.grantId), {
    ...binding,
    clientName: client.clientName,
    redirectHost: new URL(code.redirectUri).host,
    createdAt: now,
    lastUsedAt: now,
    revokedAt: null,
    revokedBy: null,
  });
  tx.update(clientRef(code.clientId), { expiresAt: FieldValue.delete(), lastUsedAt: now });
  // A rotated family can outlive any one token. Keep the consumed hash for replay detection.
  tx.update(ref, { usedAt: now, expiresAt: FieldValue.delete() });
  return issueTokens(tx, binding, client.grantTypes.includes('refresh_token'));
}

async function exchangeRefresh(tx: Transaction, params: z.infer<typeof refreshRequest>) {
  const tokenHash = digest(params.refresh_token);
  const ref = tokenRef(tokenHash);
  const stored = tokenSchema.safeParse((await tx.get(ref)).data());
  if (!stored.success) throw invalidGrant();
  const token = stored.data;
  if (
    !matches(tokenHash, token.tokenHash) ||
    token.type !== 'refresh' ||
    token.clientId !== params.client_id ||
    token.resource !== resourceUrl() ||
    token.revokedAt !== null
  )
    throw invalidGrant();
  const grant = await activeGrant(tx, token);
  if (!grant) throw invalidGrant();
  if (token.rotatedAt) {
    revokeFamily(tx, grant, 'refresh_reuse');
    return null;
  }
  if (!token.expiresAt || token.expiresAt.toMillis() <= Date.now() || !(await isAdmin(tx, grant.uid)))
    throw invalidGrant();
  tx.update(ref, { rotatedAt: new Date(), expiresAt: FieldValue.delete() });
  if (Date.now() - grant.lastUsedAt.toMillis() >= 60_000)
    tx.update(grantRef(grant.grantId), { lastUsedAt: new Date() });
  return issueTokens(
    tx,
    { grantId: grant.grantId, clientId: grant.clientId, uid: grant.uid, scope: SCOPE, resource: grant.resource },
    true
  );
}

export async function exchange(value: Record<string, string>) {
  checkEnvironment();
  if (!['authorization_code', 'refresh_token'].includes(value.grant_type))
    throw new OAuthError('unsupported_grant_type', 'Unsupported grant type.');
  const params = parseInput(z.discriminatedUnion('grant_type', [codeRequest, refreshRequest]), value);
  requireAudience(params.resource);
  const result = await adminDb.runTransaction(async tx => {
    await requireEnabled(tx);
    return params.grant_type === 'authorization_code' ? exchangeCode(tx, params) : exchangeRefresh(tx, params);
  });
  // Returning from the transaction commits the family revocation before reporting the replay.
  if (!result) throw invalidGrant();
  return result;
}

export async function revoke(value: Record<string, string>) {
  const params = parseInput(
    z.object({ client_id: identifier, token: z.string().min(1).max(2048), client_secret: z.never().optional() }),
    value
  );
  const tokenHash = digest(params.token);
  await adminDb.runTransaction(async tx => {
    const stored = tokenSchema.safeParse((await tx.get(tokenRef(tokenHash))).data());
    if (!stored.success || stored.data.clientId !== params.client_id || !matches(stored.data.tokenHash, tokenHash))
      return;
    const grant = await tx.get(grantRef(stored.data.grantId));
    if (
      grant.get('clientId') === params.client_id &&
      grant.get('uid') === stored.data.uid &&
      grant.get('revokedAt') === null
    )
      revokeFamily(tx, stored.data, 'client');
  });
}
