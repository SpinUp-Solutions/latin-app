import { expect, test } from '@playwright/test';
import { createHash, randomBytes } from 'node:crypto';
import { E2E_PASSWORD, E2E_USERS, getE2EAdmin } from './fixtures/seed';
import {
  LEARNING_UNITS_COLLECTION,
  MCP_AUDIT_LOG_COLLECTION,
  MCP_SETTINGS_COLLECTION,
  VOCABULARY_WORDS_COLLECTION,
  VOCABULARY_POOL_COLLECTION,
} from '../../shared/constants/firestore';

const callback = 'https://claude.ai/api/mcp/auth_callback';

test('a teacher signs in, consents, authors a lesson and disconnects the connector', async ({
  request,
  page,
  baseURL,
}) => {
  test.setTimeout(150_000);
  const { db } = getE2EAdmin();
  const settings = db.collection(MCP_SETTINGS_COLLECTION).doc('global');
  await settings.set({ enabled: true });
  const resource = baseURL + '/api/mcp';
  try {
    const challenge = await request.post(resource);
    expect(challenge.status()).toBe(401);
    expect(challenge.headers()['www-authenticate']).toContain(baseURL + '/.well-known/oauth-protected-resource');
    const protectedResource = await (await request.get('/.well-known/oauth-protected-resource')).json();
    expect(protectedResource.resource).toBe(resource);
    const discovery = await (
      await request.get(protectedResource.authorization_servers[0] + '/.well-known/oauth-authorization-server')
    ).json();
    const registration = await request.post(discovery.registration_endpoint, {
      data: { client_name: 'E2E teacher connector', redirect_uris: [callback], token_endpoint_auth_method: 'none' },
    });
    expect(registration.status()).toBe(201);
    const { client_id } = await registration.json();
    const verifier = randomBytes(32).toString('base64url');
    const authorization = new URLSearchParams({
      response_type: 'code',
      client_id,
      redirect_uri: callback,
      resource,
      state: 'teacher-test',
      code_challenge_method: 'S256',
      code_challenge: createHash('sha256').update(verifier).digest('base64url'),
    });

    // Capture the callback inside Playwright. No code or credentials leave the emulator.
    await page.route(callback + '**', route => route.fulfill({ contentType: 'text/plain', body: 'Connected' }));
    await page.goto(discovery.authorization_endpoint + '?' + authorization);
    await page.getByLabel('Email', { exact: true }).fill(E2E_USERS.admin.email);
    await page.getByLabel('Password', { exact: true }).fill(E2E_PASSWORD);
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await expect(page.getByText('E2E teacher connector')).toBeVisible();
    await expect(page.getByText(E2E_USERS.admin.email, { exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Allow access' }).click();
    await page.waitForURL(callback + '**');
    const redirect = new URL(page.url());
    expect(redirect.searchParams.get('state')).toBe('teacher-test');
    expect(redirect.searchParams.get('iss')).toBe(baseURL);

    const tokens = await request.post(discovery.token_endpoint, {
      form: {
        grant_type: 'authorization_code',
        client_id,
        redirect_uri: callback,
        resource,
        code_verifier: verifier,
        code: redirect.searchParams.get('code')!,
      },
    });
    expect(tokens.status()).toBe(200);
    const { access_token } = await tokens.json();
    const headers = { accept: 'application/json, text/event-stream', authorization: 'Bearer ' + access_token };
    async function rpc(method: string, params: Record<string, unknown> = {}) {
      const response = await request.post(resource, { headers, data: { jsonrpc: '2.0', id: 1, method, params } });
      expect(response.status()).toBe(200);
      const body = await response.text();
      const json = body.startsWith('{')
        ? body
        : body
            .split('\n')
            .find(line => line.startsWith('data:'))
            ?.slice(5);
      const message = JSON.parse(json!);
      expect(message.error).toBeUndefined();
      return message.result;
    }
    const init = await rpc('initialize', {
      protocolVersion: '2025-11-25',
      capabilities: {},
      clientInfo: { name: 'Teacher', version: '1' },
    });
    expect(init.capabilities.tools).toBeDefined();
    const { tools } = await rpc('tools/list');
    expect(tools.find((tool: { name: string }) => tool.name === 'query').annotations.readOnlyHint).toBe(true);
    expect(tools.map((tool: { name: string }) => tool.name)).not.toContain('delete_word');
    const version = '2026-07-28';
    const modern = await request.post(resource, {
      headers: { ...headers, 'MCP-Protocol-Version': version, 'Mcp-Method': 'tools/list' },
      data: {
        jsonrpc: '2.0',
        id: 2,
        method: 'tools/list',
        params: {
          _meta: {
            'io.modelcontextprotocol/protocolVersion': version,
            'io.modelcontextprotocol/clientCapabilities': {},
          },
        },
      },
    });
    expect(modern.status()).toBe(200);
    expect((await modern.json()).result.tools.map((tool: { name: string }) => tool.name)).toEqual(
      tools.map((tool: { name: string }) => tool.name)
    );
    const call = (name: string, args: Record<string, unknown>) => rpc('tools/call', { name, arguments: args });
    const word = await call('create_word', {
      word: { word: 'amīcitia', part_of_speech: 'noun', translation: 'friendship' },
    });
    expect(word.isError).toBeFalsy();
    const wordId = JSON.parse(word.content[0].text).id;
    const pool = await call('create_pool', {
      name: 'Friendship words',
      description: 'Lesson vocabulary',
      wordDocIds: [wordId],
    });
    expect(pool.isError).toBeFalsy();
    const matches = await call('query', {
      collection: VOCABULARY_POOL_COLLECTION,
      where: [{ field: 'wordDocIds', op: 'array-contains', value: wordId }],
      fields: ['name'],
    });
    expect(JSON.parse(matches.content[0].text).documents).toEqual([
      { id: JSON.parse(pool.content[0].text).id, name: 'Friendship words' },
    ]);
    expect((await db.collection(VOCABULARY_WORDS_COLLECTION).doc(wordId).get()).get('createdBy')).toBe(
      E2E_USERS.admin.uid
    );
    const created = await call('create_lesson', { title: 'Friendship', type: 'normal' });
    expect(created.isError).toBeFalsy();
    const lesson = JSON.parse(created.content[0].text);
    const edit = await call('update_lesson', {
      lessonId: lesson.id,
      expectedVersion: lesson.version,
      changes: { title: 'De amicitia' },
    });
    expect(edit.isError).toBeFalsy();
    const read = await call('get_lesson', { lessonId: lesson.id });
    expect(JSON.parse(read.content[0].text)).toMatchObject({ title: 'De amicitia', isLive: false });
    expect((await call('query', { collection: 'studentFeedback', fields: ['submitter'] })).isError).toBe(true);
    const audit = await db.collection(MCP_AUDIT_LOG_COLLECTION).where('tool', '==', 'update_lesson').get();
    expect(audit.docs.map(doc => doc.data())).toContainEqual(
      expect.objectContaining({
        actorUid: E2E_USERS.admin.uid,
        client: 'claude',
        outcome: 'ok',
        targets: expect.arrayContaining([
          expect.objectContaining({
            collection: LEARNING_UNITS_COLLECTION,
            docId: lesson.id,
            before: expect.objectContaining({ title: 'Friendship' }),
            after: expect.objectContaining({ title: 'De amicitia' }),
          }),
        ]),
      })
    );
    await page.goto('/admin/ai-connections');
    await expect(page.getByLabel('Connector URL')).toHaveValue(resource);
    const connection = page.getByRole('listitem').filter({ hasText: 'E2E teacher connector' });
    await expect(connection.getByRole('link', { name: /4 writes/ })).toBeVisible();
    const enabled = page.getByRole('switch', { name: 'AI access enabled' });
    await enabled.click();
    await expect(enabled).not.toBeChecked();
    expect((await request.post(resource, { headers })).status()).toBe(503);
    await enabled.click();
    await expect(enabled).toBeChecked();
    expect((await call('get_lesson', { lessonId: lesson.id })).isError).toBeFalsy();
    await connection.getByRole('button', { name: /disconnect/i }).click();
    await expect(connection.getByText(/^Disconnected /)).toBeVisible();
    expect((await request.post(resource, { headers })).status()).toBe(401);
  } finally {
    await settings.set({ enabled: false });
  }
});
