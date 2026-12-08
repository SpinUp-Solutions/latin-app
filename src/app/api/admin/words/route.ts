import { routeErrorResponse } from '@/src/lib/route-error-response';
import { verifyAdminAccess } from '@/src/lib/verifyAdminAccess';
import { createVocabularyWord, searchVocabularyWords, updateVocabularyWord } from '@/src/lib/vocabulary/words.server';
import { adminDb } from '@/src/services/firebase-admin';
import { NextRequest, NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest): Promise<NextResponse> {
  try {
    await verifyAdminAccess(request);
    const { searchParams } = new URL(request.url);

    return NextResponse.json({ success: true, data: await searchVocabularyWords(adminDb, searchParams) });
  } catch (error) {
    return routeErrorResponse(error, 'fetch words');
  }
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  try {
    const actor = await verifyAdminAccess(request);
    const body = await request.json();
    if (!body || typeof body !== 'object') {
      return NextResponse.json(
        {
          success: false,
          error: 'Invalid request body',
        },
        { status: 400 }
      );
    }

    // Older clients still send the collection name; the server alone decides where words live.
    const { collection: _ignoredCollection, allowDuplicate, ...wordPayload } = body as Record<string, unknown>;

    const createdWord = await createVocabularyWord(adminDb, actor.uid, wordPayload, allowDuplicate === true);
    return NextResponse.json({
      success: true,
      data: {
        word: createdWord,
      },
    });
  } catch (error) {
    return routeErrorResponse(error, 'create word');
  }
}

export async function PUT(request: NextRequest): Promise<NextResponse> {
  try {
    const actor = await verifyAdminAccess(request);
    const body = await request.json();
    const { wordId, updates } = body;

    if (!wordId || !updates || typeof updates !== 'object' || Array.isArray(updates)) {
      return NextResponse.json(
        {
          success: false,
          error: 'wordId and updates are required',
        },
        { status: 400 }
      );
    }

    const updatedWord = await updateVocabularyWord(adminDb, actor.uid, wordId, updates);
    return NextResponse.json({
      success: true,
      message: 'Word updated successfully',
      updatedData: updatedWord,
    });
  } catch (error) {
    return routeErrorResponse(error, 'update word');
  }
}
