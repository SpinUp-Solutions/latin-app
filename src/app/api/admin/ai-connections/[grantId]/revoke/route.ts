import { NextRequest, NextResponse } from 'next/server';
import { verifyAdminAccess } from '@/src/lib/verifyAdminAccess';
import { routeErrorResponse } from '@/src/lib/route-error-response';
import { adminDb } from '@/src/services/firebase-admin';
import { revokeAIConnection } from '@/src/lib/ai-connections/persistence.server';

export async function POST(request: NextRequest, { params }: { params: Promise<{ grantId: string }> }) {
  try {
    const actor = await verifyAdminAccess(request);
    const { grantId } = await params;
    return NextResponse.json(await revokeAIConnection(adminDb, actor.uid, grantId));
  } catch (error) {
    return routeErrorResponse(error, 'disconnect AI connection');
  }
}
