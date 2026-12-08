import type { ErrorEvent } from '@sentry/nextjs';

// The application's server diagnostics include request bodies and frame locals. Keep useful
// error counts and routing context for the connector without sending credentials or content.
function isConnectorRequest(event: Pick<ErrorEvent, 'request' | 'transaction' | 'tags'>) {
  if (event.tags?.surface === 'teacher_mcp') return true;
  return [event.request?.url, event.transaction].some(
    value => value && /\/(?:api\/(?:oauth\/|mcp(?:[/?\s]|$))|mcp\/authorize(?:[/?\s]|$))/.test(value)
  );
}

export function sanitizeConnectorError(event: ErrorEvent): ErrorEvent {
  if (!isConnectorRequest(event)) return event;
  return {
    type: undefined,
    event_id: event.event_id,
    level: event.level,
    timestamp: event.timestamp,
    environment: event.environment,
    release: event.release,
    message: 'Teacher connector request failed',
    tags: { surface: 'teacher_mcp', action: event.tags?.action, tool: event.tags?.tool },
    exception: {
      values: event.exception?.values?.map(value => ({
        type: value.type,
        value: 'Teacher connector request failed',
        stacktrace: {
          frames: value.stacktrace?.frames?.map(({ filename, function: fn, lineno, colno }) => ({
            filename,
            function: fn,
            lineno,
            colno,
          })),
        },
      })),
    },
  };
}

export function sanitizeConnectorTrace<T extends Pick<ErrorEvent, 'request' | 'transaction' | 'tags'>>(event: T) {
  return isConnectorRequest(event) ? null : event;
}
