import { NextRequest, NextResponse } from 'next/server';
import { verifyAdminAccess } from '@/src/lib/verifyAdminAccess';
import { routeErrorResponse } from '@/src/lib/route-error-response';
import { adminDb } from '@/src/services/firebase-admin';
import { listConnectionAudit } from '@/src/lib/ai-connections/persistence.server';

export async function GET(request: NextRequest, { params }: { params: Promise<{ grantId: string }> }) {
  try {
    await verifyAdminAccess(request);
    const { grantId } = await params;
    return NextResponse.json(await listConnectionAudit(adminDb, grantId, request.nextUrl.searchParams.get('cursor')));
  } catch (error) {
    return routeErrorResponse(error, 'list AI connection audit entries');
  }
}
