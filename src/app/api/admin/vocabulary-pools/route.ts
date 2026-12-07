import { routeErrorResponse } from '@/src/lib/route-error-response';
import { verifyAdminAccess } from '@/src/lib/verifyAdminAccess';
import { MAX_VOCABULARY_POOL_WORD_ADDITIONS } from '@/src/lib/vocabulary-pools/limits';
import { createPool, listPools } from '@/src/lib/vocabulary-pools/authoring.server';
import { adminDb } from '@/src/services/firebase-admin';
import { NextRequest, NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest): Promise<NextResponse> {
  try {
    await verifyAdminAccess(request);
    const { searchParams } = new URL(request.url);
    return NextResponse.json({ success: true, data: await listPools(adminDb, searchParams) });
  } catch (error) {
    return routeErrorResponse(error, 'fetch vocabulary pools');
  }
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  try {
    const actor = await verifyAdminAccess(request);
    const requestBody = await request.json();
    return NextResponse.json({
      success: true,
      data: { pool: await createPool(adminDb, actor.uid, requestBody, MAX_VOCABULARY_POOL_WORD_ADDITIONS) },
    });
  } catch (error) {
    return routeErrorResponse(error, 'create vocabulary pool');
  }
}
