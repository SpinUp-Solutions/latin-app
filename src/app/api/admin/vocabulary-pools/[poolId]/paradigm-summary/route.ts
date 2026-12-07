import { routeErrorResponse } from '@/src/lib/route-error-response';
import { verifyAdminAccess } from '@/src/lib/verifyAdminAccess';
import { getPoolParadigmSummary } from '@/src/lib/vocabulary-pools/detail.server';
import { adminDb } from '@/src/services/firebase-admin';
import { NextRequest, NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ poolId: string }> }
): Promise<NextResponse> {
  try {
    await verifyAdminAccess(request);
    const { poolId } = await params;
    const data = await getPoolParadigmSummary(adminDb, poolId);
    if (!data)
      return NextResponse.json(
        { success: false, data: { paradigmSummary: {}, posSummary: {}, totalWords: 0, poolId } },
        { status: 404 }
      );
    return NextResponse.json({ success: true, data });
  } catch (error) {
    return routeErrorResponse(error, 'fetch vocabulary pool paradigm summary');
  }
}
