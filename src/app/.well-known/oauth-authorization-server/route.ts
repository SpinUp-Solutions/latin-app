import { oauthResponse } from '@/src/lib/oauth/http.server';
import { asMetadata } from '@/src/lib/oauth/protocol.server';
export const dynamic = 'force-dynamic';
export function GET() {
  return oauthResponse('load authorization server metadata', asMetadata);
}
