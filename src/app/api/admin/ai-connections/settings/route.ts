import { NextRequest, NextResponse } from 'next/server';
import { verifyAdminAccess } from '@/src/lib/verifyAdminAccess';
import { routeErrorResponse } from '@/src/lib/route-error-response';
import { adminDb } from '@/src/services/firebase-admin';
import { getAISettings, setAISettings } from '@/src/lib/ai-connections/persistence.server';

export async function GET(request: NextRequest) {
  try {
    await verifyAdminAccess(request);
    return NextResponse.json(await getAISettings(adminDb));
  } catch (error) {
    return routeErrorResponse(error, 'read AI access settings');
  }
}

export async function PUT(request: NextRequest) {
  try {
    const actor = await verifyAdminAccess(request);
    return NextResponse.json(await setAISettings(adminDb, actor.uid, await request.json().catch(() => null)));
  } catch (error) {
    return routeErrorResponse(error, 'update AI access settings');
  }
}
