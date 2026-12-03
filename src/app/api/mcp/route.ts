import { DomainError } from '@/src/lib/domain-error';
import { serveMcp } from '@/src/lib/mcp/server.server';
import { authenticateMcpRequest, getMcpOrigin } from '@/src/lib/oauth/access.server';
import { SCOPE } from '@/src/lib/oauth/protocol.server';
import { routeErrorResponse } from '@/src/lib/route-error-response';
import { adminDb } from '@/src/services/firebase-admin';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

async function handle(request: Request) {
  try {
    const origin = getMcpOrigin();
    const browserOrigin = request.headers.get('origin');
    if (
      new URL(request.url).origin !== origin ||
      (browserOrigin && ![origin, 'https://claude.ai', 'https://chatgpt.com'].includes(browserOrigin))
    ) {
      return new Response(null, { status: 403, headers: { 'Cache-Control': 'no-store' } });
    }
    const identity = await authenticateMcpRequest(request);
    if (request.method !== 'POST') return new Response(null, { status: 405, headers: { Allow: 'POST' } });
    const response = await serveMcp(request, { ...identity, db: adminDb });
    response.headers.set('Cache-Control', 'no-store');
    return response;
  } catch (error) {
    const response = routeErrorResponse(error, 'serve teacher connection');
    response.headers.set('Cache-Control', 'no-store');
    if (error instanceof DomainError && error.status === 401) {
      response.headers.set(
        'WWW-Authenticate',
        `Bearer resource_metadata="${getMcpOrigin()}/.well-known/oauth-protected-resource", scope="${SCOPE}"`
      );
    }
    return response;
  }
}

export { handle as GET, handle as POST, handle as DELETE };
