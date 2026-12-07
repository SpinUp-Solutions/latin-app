import { routeErrorResponse } from '@/src/lib/route-error-response';
import { verifyAdminAccess } from '@/src/lib/verifyAdminAccess';
import { duplicatePool } from '@/src/lib/vocabulary-pools/authoring.server';
import { adminDb } from '@/src/services/firebase-admin';
import { NextRequest, NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ poolId: string }> }
): Promise<NextResponse> {
  try {
    const actor = await verifyAdminAccess(request);
    const { poolId } = await params;
    const body = (await request.json().catch(() => ({}))) as { name?: string };

    const result = await duplicatePool(adminDb, actor.uid, poolId, body?.name);
    return NextResponse.json(
      {
        success: true,
        data: {
          pool: result,
        },
      },
      { status: 201 }
    );
  } catch (error) {
    return routeErrorResponse(error, 'duplicate vocabulary pool');
  }
}
