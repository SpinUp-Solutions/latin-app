/** @jest-environment node */
import { GET as serverMetadata } from '@/src/app/.well-known/oauth-authorization-server/route';
import { GET as resourceMetadata } from '@/src/app/.well-known/oauth-protected-resource/route';
import {
  allowedRedirect,
  asMetadata,
  callbackUrl,
  challengeFor,
  CHATGPT,
  CLAUDE,
  getMcpOrigin,
  parseAuthorization,
  registrationSchema,
  SCOPE,
} from '@/src/lib/oauth/protocol.server';

const env = process.env;
beforeEach(() => {
  process.env = { ...env, MCP_ORIGIN: 'https://latin.example' };
});
afterEach(() => {
  process.env = env;
});
const good = {
  client_id: 'x'.repeat(43),
  redirect_uri: CLAUDE,
  state: 'a&b',
  resource: 'https://latin.example/api/mcp',
  response_type: 'code',
  code_challenge_method: 'S256',
  code_challenge: challengeFor('y'.repeat(48)),
};
test.each([
  'https://latin.example/path',
  'http://latin.example',
  'https://user@latin.example',
  'https://latin.example?',
  'https://latin.example#',
  '',
])('rejects invalid configured origin %s', value => {
  process.env.MCP_ORIGIN = value;
  expect(getMcpOrigin).toThrow();
});
test('HTTP loopback discovery and redirects are development only', () => {
  process.env.MCP_ORIGIN = 'http://127.0.0.1:3000';
  expect(getMcpOrigin()).toBe(process.env.MCP_ORIGIN);
  expect(allowedRedirect.safeParse('http://localhost:9000/callback').success).toBe(true);
  process.env = { ...process.env, NODE_ENV: 'production' };
  expect(getMcpOrigin).toThrow();
  expect(allowedRedirect.safeParse('http://localhost:9000/callback').success).toBe(false);
});
test('publishes the canonical metadata and identifies the issuer in success and denial callbacks', async () => {
  expect(await (await serverMetadata()).json()).toMatchObject({
    issuer: 'https://latin.example',
    authorization_response_iss_parameter_supported: true,
    grant_types_supported: ['authorization_code', 'refresh_token'],
    code_challenge_methods_supported: ['S256'],
    token_endpoint_auth_methods_supported: ['none'],
  });
  expect(await (await resourceMetadata()).json()).toEqual({
    resource: good.resource,
    authorization_servers: [asMetadata().issuer],
    bearer_methods_supported: ['header'],
    scopes_supported: [SCOPE],
  });
  for (const result of [{ code: 'abc' }, { error: 'access_denied' }] as const) {
    const url = new URL(callbackUrl(parseAuthorization(good), result));
    expect(url.origin + url.pathname).toBe(CLAUDE);
    expect(Object.fromEntries(url.searchParams)).toEqual({ ...result, state: 'a&b', iss: 'https://latin.example' });
  }
});
test.each([
  { code_challenge: 'short' },
  { code_challenge_method: 'plain' },
  { state: '' },
  { state: ['duplicate', 'state'] },
  { resource: 'https://other.example/api/mcp' },
  { response_type: 'token' },
  { client_id: 'a/b' },
  { scope: 'content:manage extra' },
  { redirect_uri: 'https://claude.ai/api/mcp/auth_callback?next=1' },
])('rejects invalid authorization %j', override =>
  expect(() => parseAuthorization({ ...good, ...override })).toThrow()
);
test('DCR accepts only supported metadata and exact callbacks', () => {
  const valid = { redirect_uris: [CLAUDE, CHATGPT] };
  expect(registrationSchema.safeParse(valid).success).toBe(true);
  for (const override of [
    { token_endpoint_auth_method: 'client_secret_basic' },
    { grant_types: ['implicit'] },
    { response_types: ['token'] },
    { redirect_uris: [] },
    { redirect_uris: [CLAUDE, 'https://attacker.example/'] },
    { redirect_uris: [CHATGPT + '/'] },
    { redirect_uris: ['http://localhost:9000@bad.example/cb'] },
    { client_name: '\u202eLatin' },
  ])
    expect(registrationSchema.safeParse({ ...valid, ...override }).success).toBe(false);
});
