import { revoke } from '@/src/lib/oauth/tokens.server';
import { oauthResponse, readForm } from '@/src/lib/oauth/http.server';
export function POST(request: Request) {
  return oauthResponse('revoke OAuth grant', async () => revoke(await readForm(request)));
}
