import { listLibraryLessons } from '@/src/lib/learning-units/lesson-library.server';
import { NextRequest, NextResponse } from 'next/server';
import { adminDb } from '@/src/services/firebase-admin';
import { saveLesson } from '@/src/lib/learning-units/lesson-save.server';
import { verifyAdminAccess } from '@/src/lib/verifyAdminAccess';
import { routeErrorResponse } from '@/src/lib/route-error-response';

export async function GET(request: NextRequest) {
  try {
    await verifyAdminAccess(request);
    const lessonsWithCategories = await listLibraryLessons(adminDb);
    const liveLessons = lessonsWithCategories.filter(l => l.isLive);
    const availableLessons = lessonsWithCategories.filter(l => !l.isLive);

    return NextResponse.json({
      lessons: lessonsWithCategories,
      liveLessons,
      availableLessons,
    });
  } catch (error) {
    return routeErrorResponse(error, 'fetch lessons');
  }
}

export async function POST(request: NextRequest) {
  try {
    const user = await verifyAdminAccess(request);
    const { lesson } = await saveLesson(await request.json(), user.uid, 'create');

    console.log(`Lesson "${lesson.title}" (${lesson.id}) created successfully by user ${user.uid}`);

    return NextResponse.json({ success: true, lesson, message: 'Lesson created successfully' });
  } catch (error) {
    return routeErrorResponse(error, 'create lesson');
  }
}

export async function PUT(request: NextRequest) {
  try {
    const user = await verifyAdminAccess(request);
    const { lesson } = await saveLesson(await request.json(), user.uid, 'update');

    console.log(`Lesson "${lesson.title}" (${lesson.id}) updated successfully by user ${user.uid}`);

    return NextResponse.json({ success: true, lesson, message: 'Lesson updated successfully' });
  } catch (error) {
    return routeErrorResponse(error, 'update lesson');
  }
}
