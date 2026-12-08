import { VOCABULARY_WORD_REQUEST_STATUSES, VocabularyWordRequestStatus } from '@/shared/types/vocabulary/requests';
import { routeErrorResponse } from '@/src/lib/route-error-response';
import { verifyAdminAccess } from '@/src/lib/verifyAdminAccess';
import { createWordRequest, listRequestPage } from '@/src/lib/vocabulary/word-requests.server';
import { adminDb } from '@/src/services/firebase-admin';
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const statusSet = new Set<string>(VOCABULARY_WORD_REQUEST_STATUSES);
const PageSchema = z.coerce.number().int().min(0).default(0);

export async function GET(request: NextRequest): Promise<NextResponse> {
  try {
    await verifyAdminAccess(request);
    const { searchParams } = new URL(request.url);
    const statusParam = searchParams.get('status') || 'pending';
    const status: VocabularyWordRequestStatus = statusSet.has(statusParam)
      ? (statusParam as VocabularyWordRequestStatus)
      : 'pending';

    const page = PageSchema.parse(searchParams.get('page') ?? undefined);

    return NextResponse.json({ success: true, data: await listRequestPage(adminDb, status, page) });
  } catch (error) {
    return routeErrorResponse(error, 'fetch vocabulary word requests');
  }
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  try {
    const user = await verifyAdminAccess(request);
    const body = await request.json();
    const created = await createWordRequest(adminDb, user.uid, body);
    return NextResponse.json({ success: true, data: { request: created } }, { status: 201 });
  } catch (error) {
    return routeErrorResponse(error, 'create vocabulary word request');
  }
}
