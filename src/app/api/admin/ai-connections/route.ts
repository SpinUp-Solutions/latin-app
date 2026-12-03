import { NextRequest, NextResponse } from 'next/server';
import { verifyAdminAccess } from '@/src/lib/verifyAdminAccess';
import { routeErrorResponse } from '@/src/lib/route-error-response';
import { adminDb, adminAuth } from '@/src/services/firebase-admin';
import { listAIConnections } from '@/src/lib/ai-connections/persistence.server';

export async function GET(request: NextRequest) {
  try {
    await verifyAdminAccess(request);
    return NextResponse.json(await listAIConnections(adminDb, adminAuth));
  } catch (error) {
    return routeErrorResponse(error, 'list AI connections');
  }
}
