/**
 * @jest-environment node
 * @jest-environment-options {"customExportConditions": ["node", "node-addons"]}
 */
import { Firestore } from 'firebase-admin/firestore';
import { randomUUID } from 'node:crypto';
import { POST as register } from '@/src/app/api/oauth/register/route';
import { POST as approve } from '@/src/app/api/oauth/authorize/approve/route';
import { POST as token } from '@/src/app/api/oauth/token/route';
import { POST as revoke } from '@/src/app/api/oauth/revoke/route';
import { consentDetails } from '@/src/lib/oauth/enrollment.server';
import { authenticateMcpRequest } from '@/src/lib/oauth/access.server';
import { CLAUDE, CHATGPT, SCOPE, challengeFor, digest, secret } from '@/src/lib/oauth/protocol.server';
import {
  MCP_SETTINGS_COLLECTION,
  OAUTH_CLIENTS_COLLECTION,
  OAUTH_TOKENS_COLLECTION,
  OAUTH_AUTH_CODES_COLLECTION,
  USERS_COLLECTION,
} from '@/shared/constants/firestore';

const mockUid = randomUUID();
const mockDb = new Firestore({ projectId: 'demo-latin-oauth-tests' });
jest.mock('@/src/services/firebase-admin', () => ({
  get adminDb() {
    return mockDb;
  },
  adminAuth: {
    verifyIdToken: async (value: string) => {
      if (value !== 'firebase-admin-id-token') throw Error('Invalid credentials');
      return { uid: mockUid };
    },
  },
}));
const origin = 'https://latin.example';
const settings = mockDb.collection(MCP_SETTINGS_COLLECTION).doc('global');
const profile = mockDb.collection(USERS_COLLECTION).doc(mockUid);
const originalEnv = process.env;
function request(body: Record<string, unknown>, form = false, headers: Record<string, string> = {}) {
  return new Request(origin, {
    method: 'POST',
    headers: { 'content-type': form ? 'application/x-www-form-urlencoded' : 'application/json', origin, ...headers },
    body: form ? new URLSearchParams(Object.entries(body).map(([k, v]) => [k, String(v)])) : JSON.stringify(body),
  });
}
const identity = (raw: string) =>
  authenticateMcpRequest(new Request(origin + '/api/mcp', { headers: { authorization: 'Bearer ' + raw } }));
async function start() {
  const registered = await register(request({ client_name: 'Teacher connector', redirect_uris: [CLAUDE] }));
  expect(registered.status).toBe(201);
  const { client_id } = await registered.json();
  const verifier = secret();
  const params = {
    client_id,
    state: 'µ=1',
    resource: origin + '/api/mcp',
    redirect_uri: CLAUDE,
    code_challenge: challengeFor(verifier),
    code_challenge_method: 'S256',
    response_type: 'code',
  };
  const consent = (
    headers: Record<string, string> = { authorization: 'Bearer firebase-admin-id-token' },
    overrides = {}
  ) => approve(request({ ...params, ...overrides }, false, headers));
  const approved = await consent();
  expect(approved.status).toBe(200);
  const url = new URL((await approved.json()).redirectUrl);
  const code = url.searchParams.get('code')!;
  const exchangeBody = {
    grant_type: 'authorization_code',
    code,
    code_verifier: verifier,
    client_id,
    resource: params.resource,
    redirect_uri: CLAUDE,
  };
  const exchange = (overrides = {}) => token(request({ ...exchangeBody, ...overrides }, true));
  const rotate = (raw: string, overrides = {}) =>
    token(
      request(
        { grant_type: 'refresh_token', client_id, resource: params.resource, refresh_token: raw, ...overrides },
        true
      )
    );
  return { params, code, client_id, consent, exchange, rotate };
}

(process.env.FIRESTORE_EMULATOR_HOST ? describe : describe.skip)('transactional OAuth flow', () => {
  beforeEach(async () => {
    process.env = { ...originalEnv, MCP_ORIGIN: origin, MCP_DISABLED: 'false' };
    await Promise.all([settings.set({ enabled: true }), profile.set({ role: 'admin' })]);
  });
  afterEach(() => {
    process.env = originalEnv;
  });
  afterAll(() => mockDb.terminate());
  test('validates consent identity, redirect, verifier, client and audience before consuming a code', async () => {
    const { consent, params, exchange, client_id } = await start();
    const client = mockDb.collection(OAUTH_CLIENTS_COLLECTION).doc(client_id);
    const expiry = (await client.get()).get('expiresAt');
    await client.update({ expiresAt: new Date(0) });
    await expect(consentDetails(params)).rejects.toMatchObject({ status: 400 });
    await client.update({ expiresAt: expiry, _deletionPending: true });
    expect((await consent()).status).toBe(400);
    await client.update({ _deletionPending: false });
    expect((await consent({ authorization: '' })).status).toBe(401);
    expect((await consent({ authorization: 'Bearer wrong' })).status).toBe(401);
    expect(
      (await consent({ authorization: 'Bearer firebase-admin-id-token', origin: 'https://other.example' })).status
    ).toBe(403);
    expect((await consent(undefined, { redirect_uri: CHATGPT })).status).toBe(400);
    await expect(consentDetails({ ...params, client_id: secret() })).rejects.toMatchObject({ status: 400 });
    await profile.update({ role: 'student' });
    expect((await consent()).status).toBe(403);
    expect((await exchange()).status).toBe(400);
    await profile.update({ role: 'admin' });
    for (const override of [
      { code_verifier: secret() },
      { code_verifier: 'short' },
      { redirect_uri: CHATGPT },
      { client_id: secret() },
      { resource: 'https://other.example/api/mcp' },
      { scope: 'extra' },
    ])
      expect((await exchange(override)).status).toBe(400);
    const success = await exchange();
    expect(success.status).toBe(200);
    expect(success.headers.get('cache-control')).toBe('no-store');
    const issued = await success.json();
    expect(issued).toMatchObject({ token_type: 'Bearer', scope: SCOPE, expires_in: 3600 });
    expect(await identity(issued.access_token)).toMatchObject({ uid: mockUid, client: 'claude' });
    expect((await mockDb.collection(OAUTH_CLIENTS_COLLECTION).doc(client_id).get()).get('expiresAt')).toBeUndefined();
  });
  test('concurrent code exchanges commit one issuance and revoke the issued family on replay', async () => {
    const { exchange, rotate } = await start();
    const responses = await Promise.all([exchange(), exchange()]);
    expect(responses.map(r => r.status).sort()).toEqual([200, 400]);
    const issued = await responses.find(r => r.ok)!.json();
    await expect(identity(issued.access_token)).rejects.toMatchObject({ status: 401 });
    expect((await rotate(issued.refresh_token)).status).toBe(400);
  });
  test('concurrent refreshes revoke every generation, including the winning access token', async () => {
    const { exchange, rotate } = await start();
    const old = await (await exchange()).json();
    expect((await rotate(old.refresh_token, { client_id: secret() })).status).toBe(400);
    expect((await rotate(old.refresh_token, { resource: origin + '/other' })).status).toBe(400);
    const responses = await Promise.all([rotate(old.refresh_token), rotate(old.refresh_token)]);
    expect(responses.map(r => r.status).sort()).toEqual([200, 400]);
    const fresh = await responses.find(r => r.ok)!.json();
    for (const value of [old.access_token, fresh.access_token])
      await expect(identity(value)).rejects.toMatchObject({ status: 401 });
    expect((await rotate(fresh.refresh_token)).status).toBe(400);
  });
  test('role, settings, environment and revocation are checked on the next request', async () => {
    const { exchange, rotate, client_id } = await start();
    const { access_token, refresh_token } = await (await exchange()).json();
    await profile.update({ role: 'student' });
    await expect(identity(access_token)).rejects.toMatchObject({ status: 401 });
    await profile.update({ role: 'admin' });
    for (const enabled of [false, null]) {
      if (enabled === null) await settings.delete();
      else await settings.set({ enabled });
      await expect(identity(access_token)).rejects.toMatchObject({ status: 503 });
      expect((await register(request({ redirect_uris: [CLAUDE] }))).status).toBe(503);
      expect((await rotate(refresh_token)).status).toBe(503);
    }
    await settings.set({ enabled: true });
    process.env.MCP_DISABLED = 'true';
    await expect(identity(access_token)).rejects.toMatchObject({ status: 503 });
    process.env.MCP_DISABLED = 'false';
    const disconnect = (id: string) => revoke(request({ client_id: id, token: access_token }, true));
    expect((await disconnect(secret())).status).toBe(200);
    expect(await identity(access_token)).toMatchObject({ uid: mockUid });
    expect((await disconnect(client_id)).status).toBe(200);
    await expect(identity(access_token)).rejects.toMatchObject({ status: 401 });
    expect((await rotate(refresh_token)).status).toBe(400);
  });
  test('expired codes, expired and revoked tokens, and malformed persisted bindings fail closed', async () => {
    const first = await start();
    await mockDb
      .collection(OAUTH_AUTH_CODES_COLLECTION)
      .doc(digest(first.code))
      .update({ expiresAt: new Date(0) });
    expect((await first.exchange()).status).toBe(400);
    const { exchange, rotate } = await start();
    const { access_token, refresh_token } = await (await exchange()).json();
    const ref = mockDb.collection(OAUTH_TOKENS_COLLECTION).doc(digest(access_token));
    for (const patch of [
      { revokedAt: new Date() },
      { revokedAt: null, scope: 'extra' },
      { scope: SCOPE, expiresAt: new Date(0) },
    ]) {
      await ref.update(patch);
      await expect(identity(access_token)).rejects.toMatchObject({ status: 401 });
    }
    await mockDb
      .collection(OAUTH_TOKENS_COLLECTION)
      .doc(digest(refresh_token))
      .update({ expiresAt: new Date(0) });
    expect((await rotate(refresh_token)).status).toBe(400);
  });
  test('registration throttles the trusted platform IP independently of client-supplied forwarding headers', async () => {
    process.env.VERCEL = '1';
    const clock = jest.spyOn(Date, 'now').mockReturnValue(Date.now());
    try {
      const attempt = (trusted: string, claimed: string) =>
        register(
          request({ redirect_uris: [CLAUDE] }, false, {
            'x-vercel-forwarded-for': trusted,
            'x-forwarded-for': claimed,
          })
        );
      for (let n = 0; n < 20; n++) expect((await attempt('192.0.2.1', '198.51.100.' + n)).status).toBe(201);
      expect((await attempt('192.0.2.1', '198.51.100.99')).status).toBe(429);
      expect((await attempt('192.0.2.2', '198.51.100.99')).status).toBe(201);
    } finally {
      clock.mockRestore();
    }
  });
});
