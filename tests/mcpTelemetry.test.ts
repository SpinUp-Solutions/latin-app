import { sanitizeConnectorError, sanitizeConnectorTrace } from '@/src/lib/mcp/telemetry.server';
import type { ErrorEvent } from '@sentry/nextjs';

it('keeps credential-bearing requests and frame locals out of server telemetry', () => {
  const event: ErrorEvent = {
    type: undefined,
    event_id: 'incident',
    request: { url: 'https://latin.example/api/oauth/token', data: { refresh_token: 'credential' } },
    breadcrumbs: [{ message: 'credential' }],
    exception: {
      values: [
        {
          type: 'Error',
          value: 'credential',
          stacktrace: { frames: [{ filename: 'service.ts', vars: { code: 'credential' } }] },
        },
      ],
    },
  };
  const safe = sanitizeConnectorError(event);
  expect(safe.event_id).toBe('incident');
  expect(JSON.stringify(safe)).not.toContain('credential');
  expect(sanitizeConnectorTrace({ transaction: 'POST /api/mcp' })).toBeNull();
  const ordinary: ErrorEvent = { ...event, request: { url: 'https://latin.example/api/admin/tests' } };
  expect(sanitizeConnectorError(ordinary)).toBe(ordinary);
});
