import { routeErrorResponse } from '@/src/lib/route-error-response';
import { OAuthError } from '@/src/lib/oauth/protocol.server';

const headers = { 'Cache-Control': 'no-store', Pragma: 'no-cache' };
export async function oauthResponse(action: string, operation: () => Promise<unknown> | unknown, status = 200) {
  try {
    const data = await operation();
    return data === undefined ? new Response(null, { status, headers }) : Response.json(data, { status, headers });
  } catch (error) {
    if (error instanceof OAuthError)
      return Response.json({ error: error.code, error_description: error.message }, { status: error.status, headers });
    // SDK and parser errors can include credentials. Report only the operation.
    routeErrorResponse(new Error('Unexpected OAuth service failure'), action);
    return Response.json(
      { error: 'server_error', error_description: 'The authorization server could not complete the request.' },
      { status: 500, headers }
    );
  }
}

async function body(request: Request, contentType: string) {
  if (request.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== contentType)
    throw new OAuthError('invalid_request', 'Unsupported request content type.');
  const reader = request.body?.getReader();
  if (!reader) throw new OAuthError('invalid_request', 'Missing request body.');
  let size = 0;
  const chunks: Uint8Array[] = [];
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > 16_384) {
      await reader.cancel();
      throw new OAuthError('invalid_request', 'Request body is too large.', 413);
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString('utf8');
}
export async function readJson(request: Request): Promise<unknown> {
  const raw = await body(request, 'application/json');
  try {
    return JSON.parse(raw);
  } catch {
    throw new OAuthError('invalid_request', 'Invalid JSON body.');
  }
}
export async function readForm(request: Request) {
  if (request.headers.has('authorization'))
    throw new OAuthError('invalid_client', 'Only public clients are supported.', 401);
  const fields = new URLSearchParams(await body(request, 'application/x-www-form-urlencoded'));
  const result: Record<string, string> = Object.create(null);
  for (const [key, value] of fields) {
    if (Object.hasOwn(result, key)) throw new OAuthError('invalid_request', 'Duplicate request parameter.');
    result[key] = value;
  }
  return result;
}
