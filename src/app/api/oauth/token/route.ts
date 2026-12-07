import { exchange } from '@/src/lib/oauth/tokens.server';
import { oauthResponse, readForm } from '@/src/lib/oauth/http.server';
import { throttle } from '@/src/lib/oauth/throttle.server';
export function POST(request: Request) {
  return oauthResponse('exchange OAuth token', async () => {
    await throttle(request, 'token');
    return exchange(await readForm(request));
  });
}
