import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import { RequestError } from '@/src/lib/domain-error';

export const SCOPE = 'content:manage';
export const CLAUDE = 'https://claude.ai/api/mcp/auth_callback';
export const CHATGPT = 'https://chatgpt.com/connector_platform_oauth_redirect';
export class OAuthError extends RequestError {
  constructor(code: string, message: string, status = 400) {
    super(status, code, message);
  }
}
export const invalidGrant = () => new OAuthError('invalid_grant', 'Invalid or expired grant.');
export const invalidToken = () => new OAuthError('invalid_token', 'A valid MCP access token is required.', 401);
export const disabled = () => new OAuthError('temporarily_unavailable', 'AI access is currently disabled.', 503);

export function configuredMcpOrigin() {
  const value = process.env.MCP_ORIGIN;
  const url = value && URL.canParse(value) ? new URL(value) : null;
  if (
    !url ||
    (value !== url.origin && value !== url.origin + '/') ||
    (url.protocol !== 'https:' &&
      !(
        process.env.NODE_ENV !== 'production' &&
        url.protocol === 'http:' &&
        ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
      ))
  ) {
    return null;
  }
  return url.origin;
}
export function getMcpOrigin() {
  const origin = configuredMcpOrigin();
  if (!origin) throw new OAuthError('temporarily_unavailable', 'AI access is not configured.', 503);
  return origin;
}
export const resourceUrl = () => getMcpOrigin() + '/api/mcp';
export const secret = () => randomBytes(32).toString('base64url');
export const digest = (value: string) => createHash('sha256').update(value).digest('hex');
export const challengeFor = (value: string) => createHash('sha256').update(value).digest('base64url');
export function matches(left: string, right: string) {
  const a = Buffer.from(left);
  const b = Buffer.from(right);
  return a.length === b.length && timingSafeEqual(a, b);
}

export const identifier = z
  .string()
  .regex(/^[A-Za-z0-9_-]{43}$/)
  .refine(id => !(id.startsWith('__') && id.endsWith('__')));
export const allowedRedirect = z
  .string()
  .max(2048)
  .refine(value => {
    if (value === CLAUDE || value === CHATGPT) return true;
    if (process.env.NODE_ENV === 'production' || !/^http:\/\/localhost:\d+\//.test(value) || !URL.canParse(value))
      return false;
    const uri = new URL(value);
    return uri.host.startsWith('localhost:') && uri.href === value && !uri.search && !uri.hash;
  });
const clientName = z
  .string()
  .trim()
  .min(1)
  .max(100)
  .regex(/^[^\p{Cc}\p{Cf}]+$/u);
export const registrationSchema = z.object({
  client_name: clientName.default('MCP connector'),
  redirect_uris: z.array(allowedRedirect).min(1).max(8),
  token_endpoint_auth_method: z.literal('none').default('none'),
  response_types: z.array(z.literal('code')).min(1).max(1).default(['code']),
  grant_types: z
    .array(z.enum(['authorization_code', 'refresh_token']))
    .min(1)
    .max(2)
    .refine(types => types.includes('authorization_code'))
    .default(['authorization_code', 'refresh_token']),
  scope: z.literal(SCOPE).default(SCOPE),
});

const authorizationSchema = z.object({
  client_id: identifier,
  redirect_uri: allowedRedirect,
  response_type: z.literal('code'),
  code_challenge_method: z.literal('S256'),
  code_challenge: identifier,
  state: z.string().min(1).max(2048),
  resource: z.string().max(2048),
  scope: z.literal(SCOPE).default(SCOPE),
});
export type Authorization = z.infer<typeof authorizationSchema>;
export function parseAuthorization(value: unknown) {
  const params = parseInput(authorizationSchema, value);
  requireAudience(params.resource);
  return params;
}
export function requireAudience(resource: string) {
  if (resource !== resourceUrl()) throw new OAuthError('invalid_target', 'Invalid MCP resource.');
}
export function parseInput<T>(schema: z.ZodType<T>, value: unknown): T {
  const result = schema.safeParse(value);
  if (!result.success) {
    if (result.error.issues.some(issue => issue.path[0] === 'scope'))
      throw new OAuthError('invalid_scope', 'Unsupported scope.');
    throw new OAuthError('invalid_request', 'Invalid request parameters.');
  }
  return result.data;
}
export function callbackUrl(params: Authorization, response: { code: string } | { error: string }) {
  const url = new URL(params.redirect_uri);
  url.search = new URLSearchParams({ ...response, state: params.state, iss: getMcpOrigin() }).toString();
  return url.href;
}

export function asMetadata() {
  const issuer = getMcpOrigin();
  return {
    issuer,
    authorization_endpoint: issuer + '/mcp/authorize',
    token_endpoint: issuer + '/api/oauth/token',
    registration_endpoint: issuer + '/api/oauth/register',
    revocation_endpoint: issuer + '/api/oauth/revoke',
    authorization_response_iss_parameter_supported: true,
    response_types_supported: ['code'],
    grant_types_supported: ['authorization_code', 'refresh_token'],
    token_endpoint_auth_methods_supported: ['none'],
    revocation_endpoint_auth_methods_supported: ['none'],
    code_challenge_methods_supported: ['S256'],
    scopes_supported: [SCOPE],
  };
}
