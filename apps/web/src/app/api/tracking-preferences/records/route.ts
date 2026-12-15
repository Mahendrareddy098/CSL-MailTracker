import { NextRequest, NextResponse } from 'next/server';
import { requireApiUser, isAuthResponse } from '@/lib/auth/api-auth';
import { listGlobalOptOutRecords } from '@/lib/tracking/preferences';

export const dynamic = 'force-dynamic';

const NO_STORE_HEADERS = {
  'Cache-Control': 'private, no-store, no-cache, must-revalidate',
};

export async function GET(request: NextRequest) {
  const auth = await requireApiUser(request);
  if (isAuthResponse(auth)) return auth;

  try {
    const data = await listGlobalOptOutRecords(auth.id);
    return NextResponse.json(
      {
        ...data,
        syncedAt: new Date().toISOString(),
      },
      { status: 200, headers: NO_STORE_HEADERS },
    );
  } catch (err) {
    console.error('[API] GET /api/tracking-preferences/records <- Error:', err);
    return NextResponse.json(
      { error: 'Could not load global tracking preferences.' },
      { status: 500, headers: NO_STORE_HEADERS },
    );
  }
}
