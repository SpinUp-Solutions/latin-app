import { NextRequest } from 'next/server';
import { adminAuth } from '@/src/services/firebase-admin';

export async function verifyRequestAuth(request: NextRequest) {
  const authHeader = request.headers.get('authorization');
  if (!authHeader?.startsWith('Bearer ')) return null;

  try {
    return await adminAuth.verifyIdToken(authHeader.substring(7));
  } catch {
    return null;
  }
}
