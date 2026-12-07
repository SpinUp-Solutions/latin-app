import { adminDb } from '@/src/services/firebase-admin';
import { digest, invalidToken, matches, resourceUrl } from '@/src/lib/oauth/protocol.server';
import {
  activeGrant,
  checkEnvironment,
  grantRef,
  isAdmin,
  requireEnabled,
  tokenRef,
  tokenSchema,
} from '@/src/lib/oauth/store.server';
export { getMcpOrigin } from '@/src/lib/oauth/protocol.server';

export async function authenticateMcpRequest(
  request: Request
): Promise<{ uid: string; grantId: string; client: 'claude' | 'chatgpt' | 'unknown' }> {
  checkEnvironment();
  return adminDb.runTransaction(async tx => {
    await requireEnabled(tx);
    const bearer = /^Bearer ([A-Za-z0-9_-]{43})$/i.exec(request.headers.get('authorization') ?? '');
    if (!bearer) throw invalidToken();
    const hash = digest(bearer[1]);
    const stored = tokenSchema.safeParse((await tx.get(tokenRef(hash))).data());
    if (!stored.success) throw invalidToken();
    const token = stored.data;
    if (
      token.type !== 'access' ||
      !matches(hash, token.tokenHash) ||
      token.resource !== resourceUrl() ||
      token.revokedAt !== null ||
      token.rotatedAt !== null ||
      !token.expiresAt ||
      token.expiresAt.toMillis() <= Date.now()
    )
      throw invalidToken();
    const grant = await activeGrant(tx, token);
    if (!grant || !(await isAdmin(tx, grant.uid))) throw invalidToken();
    if (Date.now() - grant.lastUsedAt.toMillis() >= 60_000)
      tx.update(grantRef(grant.grantId), { lastUsedAt: new Date() });
    const client =
      grant.redirectHost === 'claude.ai' ? 'claude' : grant.redirectHost === 'chatgpt.com' ? 'chatgpt' : 'unknown';
    return { uid: grant.uid, grantId: grant.grantId, client };
  });
}
