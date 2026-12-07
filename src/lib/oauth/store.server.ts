import { Timestamp, type Transaction } from 'firebase-admin/firestore';
import { z } from 'zod';
import { adminDb } from '@/src/services/firebase-admin';
import { firestoreDocumentIdSchema } from '@/src/lib/learning-units/schemas';
import {
  MCP_SETTINGS_COLLECTION,
  OAUTH_CLIENTS_COLLECTION,
  OAUTH_AUTH_CODES_COLLECTION,
  OAUTH_TOKENS_COLLECTION,
  OAUTH_GRANTS_COLLECTION,
  USERS_COLLECTION,
} from '@/shared/constants/firestore';
import {
  disabled,
  getMcpOrigin,
  identifier,
  SCOPE,
  allowedRedirect,
  OAuthError,
  type Authorization,
} from '@/src/lib/oauth/protocol.server';

export const clientRef = (id: string) => adminDb.collection(OAUTH_CLIENTS_COLLECTION).doc(id);
export const codeRef = (hash: string) => adminDb.collection(OAUTH_AUTH_CODES_COLLECTION).doc(hash);
export const grantRef = (id: string) => adminDb.collection(OAUTH_GRANTS_COLLECTION).doc(id);
export const tokenRef = (hash: string) => adminDb.collection(OAUTH_TOKENS_COLLECTION).doc(hash);
const stamp = z.instanceof(Timestamp);
const uid = z
  .string()
  .max(128)
  .refine(id => id.trim() === id && firestoreDocumentIdSchema.safeParse(id).success);
const available = { _deletionPending: z.literal(false).optional() };
const binding = { ...available, clientId: identifier, uid, resource: z.string(), scope: z.literal(SCOPE) };
const hash = z.string().regex(/^[0-9a-f]{64}$/);
export const tokenSchema = z.object({
  ...binding,
  tokenHash: hash,
  grantId: identifier,
  type: z.enum(['access', 'refresh']),
  expiresAt: stamp.optional(),
  revokedAt: stamp.nullable(),
  rotatedAt: stamp.nullable(),
});
const grantSchema = z.object({
  ...binding,
  grantId: identifier,
  clientName: z.string().min(1),
  redirectHost: z.string().min(1),
  revokedBy: z.string().nullable(),
  createdAt: stamp,
  lastUsedAt: stamp,
  revokedAt: stamp.nullable(),
});
export const codeSchema = z.object({
  ...binding,
  codeHash: hash,
  codeChallenge: identifier,
  redirectUri: allowedRedirect,
  grantId: identifier,
  expiresAt: stamp.optional(),
  usedAt: stamp.nullable(),
});
const clientSchema = z.object({
  ...available,
  createdAt: stamp,
  lastUsedAt: stamp.nullable(),
  clientId: identifier,
  clientName: z.string().min(1),
  redirectUris: z.array(allowedRedirect),
  grantTypes: z.array(z.enum(['authorization_code', 'refresh_token'])),
  expiresAt: stamp.optional(),
});
export function checkEnvironment() {
  if (process.env.MCP_DISABLED === 'true') throw disabled();
  getMcpOrigin();
}
export async function requireEnabled(tx: Transaction) {
  checkEnvironment();
  const settings = await tx.get(adminDb.collection(MCP_SETTINGS_COLLECTION).doc('global'));
  if (settings.get('enabled') !== true || settings.get('_deletionPending')) throw disabled();
}
export async function isAdmin(tx: Transaction, id: string) {
  if (!uid.safeParse(id).success) return false;
  const user = await tx.get(adminDb.collection(USERS_COLLECTION).doc(id));
  return user.get('role') === 'admin' && !user.get('_deletionPending');
}
export async function registeredClient(tx: Transaction, params: Pick<Authorization, 'client_id' | 'redirect_uri'>) {
  const doc = await tx.get(clientRef(params.client_id));
  const client = clientSchema.safeParse(doc.data());
  if (
    !client.success ||
    client.data.clientId !== params.client_id ||
    !client.data.redirectUris.includes(params.redirect_uri) ||
    (!client.data.lastUsedAt && !client.data.expiresAt) ||
    (client.data.expiresAt && client.data.expiresAt.toMillis() <= Date.now())
  ) {
    throw new OAuthError('invalid_request', 'Unknown client or redirect URI.');
  }
  return client.data;
}
export async function activeGrant(tx: Transaction, token: z.infer<typeof tokenSchema>) {
  const result = grantSchema.safeParse((await tx.get(grantRef(token.grantId))).data());
  if (!result.success) return null;
  const grant = result.data;
  if (
    grant.grantId !== token.grantId ||
    grant.uid !== token.uid ||
    grant.clientId !== token.clientId ||
    grant.resource !== token.resource ||
    grant.revokedAt !== null
  )
    return null;
  return grant;
}
