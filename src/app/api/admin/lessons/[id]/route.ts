import { NextRequest, NextResponse } from 'next/server';
import { getLibraryLesson } from '@/src/lib/learning-units/lesson-library.server';
import { adminDb } from '@/src/services/firebase-admin';
import { verifyAdminAccess } from '@/src/lib/verifyAdminAccess';
import { routeErrorResponse } from '@/src/lib/route-error-response';
import { practiceCategoryService } from '@/src/lib/practice-categories/service';

export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    await verifyAdminAccess(request);
    const { id } = await params;

    if (!id) {
      return NextResponse.json({ error: 'Lesson ID is required' }, { status: 400 });
    }

    const lesson = await getLibraryLesson(adminDb, id);
    return NextResponse.json({ lesson });
  } catch (error) {
    return routeErrorResponse(error, 'fetch lesson');
  }
}

export async function DELETE(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const user = await verifyAdminAccess(request);

    const { id } = await params;

    if (!id) {
      return NextResponse.json({ error: 'Lesson ID is required' }, { status: 400 });
    }

    const deletedMembershipCount = await practiceCategoryService.deleteLessonWithMemberships(id, user.uid);

    console.log(`Lesson ${id} deleted successfully by user ${user.uid}`);

    return NextResponse.json({
      success: true,
      deletedMembershipCount,
      message: 'Lesson deleted successfully',
    });
  } catch (error) {
    return routeErrorResponse(error, 'delete lesson');
  }
}
