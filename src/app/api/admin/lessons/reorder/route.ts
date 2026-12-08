import { reorderLibraryLessons } from '@/src/lib/learning-units/lesson-reorder.server';
import { NextRequest, NextResponse } from 'next/server';
import { adminDb } from '@/src/services/firebase-admin';
import { firestoreDocumentIdSchema } from '@/src/lib/learning-units/schemas';
import { verifyAdminAccess } from '@/src/lib/verifyAdminAccess';
import { routeErrorResponse } from '@/src/lib/route-error-response';

interface ReorderUpdate {
  lessonId: string;
  liveOrder: number;
}

export async function POST(request: NextRequest) {
  try {
    const user = await verifyAdminAccess(request);
    const { updates }: { updates: ReorderUpdate[] } = await request.json();

    if (
      !Array.isArray(updates) ||
      updates.length === 0 ||
      updates.length > 500 ||
      updates.some(
        update =>
          !update ||
          !firestoreDocumentIdSchema.safeParse(update.lessonId).success ||
          update.lessonId !== update.lessonId.trim() ||
          !Number.isSafeInteger(update.liveOrder) ||
          update.liveOrder < 0
      ) ||
      new Set(updates.map(update => update.lessonId)).size !== updates.length ||
      new Set(updates.map(update => update.liveOrder)).size !== updates.length
    ) {
      return NextResponse.json(
        { error: 'Updates must contain 1-500 unique lesson IDs and unique nonnegative orders' },
        { status: 400 }
      );
    }

    await reorderLibraryLessons(adminDb, updates, user.uid);
    return NextResponse.json({
      success: true,
      message: `Updated order for ${updates.length} lessons`,
      updatedCount: updates.length,
    });
  } catch (error) {
    return routeErrorResponse(error, 'reorder lessons');
  }
}
