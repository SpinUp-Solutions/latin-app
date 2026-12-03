import * as Sentry from '@sentry/nextjs';
import { sanitizeConnectorError, sanitizeConnectorTrace } from '@/src/lib/mcp/telemetry.server';

Sentry.init({
  dsn: process.env.SENTRY_DSN ?? process.env.NEXT_PUBLIC_SENTRY_DSN,
  environment: process.env.NEXT_PUBLIC_SENTRY_ENVIRONMENT ?? process.env.NODE_ENV,
  release: process.env.NEXT_PUBLIC_APP_VERSION,
  tracesSampleRate: process.env.NODE_ENV === 'development' ? 1.0 : 0.1,
  includeLocalVariables: true,
  beforeSend: sanitizeConnectorError,
  beforeSendTransaction: sanitizeConnectorTrace,
});
