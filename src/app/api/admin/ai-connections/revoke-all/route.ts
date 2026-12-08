import { NextRequest, NextResponse } from 'next/server';
import { verifyAdminAccess } from '@/src/lib/verifyAdminAccess';
import { routeErrorResponse } from '@/src/lib/route-error-response';
import { adminDb } from '@/src/services/firebase-admin';
import { revokeAllAIConnections } from '@/src/lib/ai-connections/persistence.server';

export async function POST(request: NextRequest) {
  try {
    const actor = await verifyAdminAccess(request);
    return NextResponse.json(await revokeAllAIConnections(adminDb, actor.uid));
  } catch (error) {
    return routeErrorResponse(error, 'disconnect all AI connections');
  }
}
