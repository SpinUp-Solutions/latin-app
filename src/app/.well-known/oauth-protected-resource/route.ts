import { oauthResponse } from '@/src/lib/oauth/http.server';
import { resourceUrl, getMcpOrigin, SCOPE } from '@/src/lib/oauth/protocol.server';
export const dynamic = 'force-dynamic';
export function GET() {
  return oauthResponse('load MCP resource metadata', () => ({
    resource: resourceUrl(),
    authorization_servers: [getMcpOrigin()],
    scopes_supported: [SCOPE],
    bearer_methods_supported: ['header'],
  }));
}
