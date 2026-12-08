import { registerClient } from '@/src/lib/oauth/enrollment.server';
import { oauthResponse, readJson } from '@/src/lib/oauth/http.server';
import { throttle } from '@/src/lib/oauth/throttle.server';
export function POST(request: Request) {
  return oauthResponse(
    'register OAuth client',
    async () => {
      await throttle(request, 'register');
      return registerClient(await readJson(request));
    },
    201
  );
}
