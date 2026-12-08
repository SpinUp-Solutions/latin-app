import { adminAuth, adminDb } from '@/src/services/firebase-admin';
import {
  callbackUrl,
  digest,
  getMcpOrigin,
  OAuthError,
  parseAuthorization,
  registrationSchema,
  secret,
  SCOPE,
} from '@/src/lib/oauth/protocol.server';
import {
  checkEnvironment,
  clientRef,
  codeRef,
  isAdmin,
  registeredClient,
  requireEnabled,
} from '@/src/lib/oauth/store.server';

export async function registerClient(value: unknown) {
  checkEnvironment();
  const result = registrationSchema.safeParse(value);
  if (!result.success) {
    const badRedirect = result.error.issues.some(issue => issue.path[0] === 'redirect_uris');
    throw new OAuthError(
      badRedirect ? 'invalid_redirect_uri' : 'invalid_client_metadata',
      'Unsupported client metadata.'
    );
  }
  const metadata = result.data;
  const clientId = secret();
  const now = new Date();
  await adminDb.runTransaction(async tx => {
    await requireEnabled(tx);
    tx.create(clientRef(clientId), {
      clientId,
      clientName: metadata.client_name,
      redirectUris: metadata.redirect_uris,
      grantTypes: metadata.grant_types,
      createdAt: now,
      lastUsedAt: null,
      expiresAt: new Date(now.getTime() + 7 * 86400_000),
    });
  });
  return { ...metadata, client_id: clientId, client_id_issued_at: Math.floor(now.getTime() / 1000) };
}

export async function consentDetails(value: unknown) {
  checkEnvironment();
  return adminDb.runTransaction(async tx => {
    await requireEnabled(tx);
    const params = parseAuthorization(value);
    const client = await registeredClient(tx, params);
    return {
      params,
      clientName: client.clientName,
      redirectHost: new URL(params.redirect_uri).host,
      denyUrl: callbackUrl(params, { error: 'access_denied' }),
    };
  });
}

export async function approve(request: Request, value: unknown) {
  checkEnvironment();
  if (request.headers.get('origin') !== getMcpOrigin())
    throw new OAuthError('access_denied', 'Invalid consent origin.', 403);
  const params = parseAuthorization(value);
  const bearer = /^Bearer ([^\s]+)$/i.exec(request.headers.get('authorization') ?? '');
  if (!bearer) throw new OAuthError('access_denied', 'Sign in to approve.', 401);
  let uid: string;
  try {
    uid = (await adminAuth.verifyIdToken(bearer[1], true)).uid;
  } catch {
    throw new OAuthError('access_denied', 'Sign in again to approve.', 401);
  }
  const code = secret();
  const codeHash = digest(code);
  await adminDb.runTransaction(async tx => {
    await requireEnabled(tx);
    await registeredClient(tx, params);
    if (!(await isAdmin(tx, uid))) throw new OAuthError('access_denied', 'Administrator access is required.', 403);
    tx.create(codeRef(codeHash), {
      codeHash,
      clientId: params.client_id,
      uid,
      redirectUri: params.redirect_uri,
      codeChallenge: params.code_challenge,
      resource: params.resource,
      scope: SCOPE,
      grantId: secret(),
      usedAt: null,
      expiresAt: new Date(Date.now() + 60_000),
    });
  });
  return { redirectUrl: callbackUrl(params, { code }) };
}
