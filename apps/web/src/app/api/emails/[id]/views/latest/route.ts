import { NextRequest, NextResponse } from 'next/server';
import { dbConnector } from '@/lib/db/connector';
import { requireApiUser, isAuthResponse } from '@/lib/auth/api-auth';

export const dynamic = 'force-dynamic';

export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const auth = await requireApiUser(request);
    if (isAuthResponse(auth)) return auth;

    const { id } = await params;

    // Ownership check: the email must belong to the authenticated user,
    // otherwise any user could delete views on someone else's email.
    const email = await dbConnector.getEmailById(id);
    if (!email) {
      return NextResponse.json({ error: 'Not found' }, { status: 404 });
    }
    if (email.userId !== auth.id) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }

    const since = new Date(Date.now() - 5 * 60_000);
    const result = await dbConnector.deleteRecentViews(id, since);
    return NextResponse.json({ deleted: result.count });
  } catch (error) {
    console.error('Error deleting latest view:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
