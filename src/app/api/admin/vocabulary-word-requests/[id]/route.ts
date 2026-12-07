import { routeErrorResponse } from '@/src/lib/route-error-response';
import { verifyAdminAccess } from '@/src/lib/verifyAdminAccess';
import { saveWordRequest } from '@/src/lib/vocabulary/word-requests.server';
import { adminDb } from '@/src/services/firebase-admin';
import { NextRequest, NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
): Promise<NextResponse> {
  try {
    const actor = await verifyAdminAccess(request);
    const { id } = await params;
    const body = await request.json();
    return NextResponse.json({
      success: true,
      data: { request: await saveWordRequest(adminDb, actor.uid, id, body?.draftWord) },
    });
  } catch (error) {
    return routeErrorResponse(error, 'update vocabulary word request');
  }
}
