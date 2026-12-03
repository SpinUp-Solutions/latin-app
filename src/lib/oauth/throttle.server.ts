import { isIP } from 'node:net';
import { adminDb } from '@/src/services/firebase-admin';
import { OAUTH_THROTTLES_COLLECTION } from '@/shared/constants/firestore';
import { digest, OAuthError } from '@/src/lib/oauth/protocol.server';
import { checkEnvironment, requireEnabled } from '@/src/lib/oauth/store.server';

export async function throttle(request: Request, endpoint: 'register' | 'token') {
  checkEnvironment();
  // Only trust platform-injected headers on that platform. Unknown proxies share a bucket.
  const ip =
    process.env.VERCEL === '1'
      ? request.headers.get('x-vercel-forwarded-for')
      : process.env.NETLIFY === 'true'
        ? request.headers.get('x-nf-client-connection-ip')
        : null;
  const subject = ip && isIP(ip) ? ip : 'shared';
  const minute = Math.floor(Date.now() / 60_000);
  const ref = adminDb.collection(OAUTH_THROTTLES_COLLECTION).doc(digest([endpoint, subject, minute].join('|')));
  await adminDb.runTransaction(async tx => {
    await requireEnabled(tx);
    const bucket = await tx.get(ref);
    const count: unknown = bucket.exists ? bucket.get('count') : 0;
    if (
      typeof count !== 'number' ||
      !Number.isSafeInteger(count) ||
      count < 0 ||
      count >= (endpoint === 'register' ? 20 : 120)
    )
      throw new OAuthError('temporarily_unavailable', 'Too many requests. Try again in a minute.', 429);
    tx.set(ref, { count: count + 1, expiresAt: new Date((minute + 2) * 60_000) });
  });
}
