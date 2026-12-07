import { approve } from '@/src/lib/oauth/enrollment.server';
import { oauthResponse, readJson } from '@/src/lib/oauth/http.server';
export function POST(request: Request) {
  return oauthResponse('approve OAuth consent', async () => approve(request, await readJson(request)));
}
