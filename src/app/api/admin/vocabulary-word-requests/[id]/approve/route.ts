import { routeErrorResponse } from '@/src/lib/route-error-response';
import { verifyAdminAccess } from '@/src/lib/verifyAdminAccess';
import { approveWordRequest } from '@/src/lib/vocabulary/word-requests.server';
import { adminDb } from '@/src/services/firebase-admin';
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
): Promise<NextResponse> {
  try {
    const actor = await verifyAdminAccess(request);
    const { id } = await params;
    const { confirmedHeadword } = z
      .object({ confirmedHeadword: z.string().min(1).optional() })
      .parse(request.body ? await request.json().catch(() => null) : {});

    return NextResponse.json({
      success: true,
      data: await approveWordRequest(adminDb, actor.uid, id, confirmedHeadword),
    });
  } catch (error) {
    return routeErrorResponse(error, 'approve vocabulary word request');
  }
}
