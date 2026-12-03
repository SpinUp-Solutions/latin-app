/** @jest-environment node */
import { NextRequest } from 'next/server';
import { GET as list } from '@/src/app/api/admin/ai-connections/route';
import { POST as revoke } from '@/src/app/api/admin/ai-connections/[grantId]/revoke/route';
import { POST as revokeAll } from '@/src/app/api/admin/ai-connections/revoke-all/route';
import { GET as audit } from '@/src/app/api/admin/ai-connections/[grantId]/audit/route';
import { GET as settings, PUT as save } from '@/src/app/api/admin/ai-connections/settings/route';
import { adminDb } from '@/src/services/firebase-admin';

jest.mock('@/src/services/firebase-admin', () => ({
  adminAuth: { verifyIdToken: jest.fn().mockResolvedValue({ uid: 'student' }) },
  adminDb: {
    collection: jest.fn(() => ({ doc: () => ({ get: async () => ({ data: () => ({ role: 'student' }) }) }) })),
  },
}));
const params = { params: Promise.resolve({ grantId: 'another-user' }) };

it.each([
  ['GET', list],
  ['GET', settings],
  ['PUT', save],
  ['POST', revokeAll],
  ['POST', revoke],
  ['GET', audit],
] as const)('rejects non-admin %s requests before reading connection data', async (method, handler) => {
  jest.clearAllMocks();
  const response = await handler(
    new NextRequest('http://localhost/api/admin/ai-connections', {
      method,
      headers: { authorization: 'Bearer student-token' },
    }),
    params
  );
  expect(response.status).toBe(403);
  expect(adminDb.collection).toHaveBeenCalledTimes(1);
  expect(adminDb.collection).toHaveBeenCalledWith('users');
});
