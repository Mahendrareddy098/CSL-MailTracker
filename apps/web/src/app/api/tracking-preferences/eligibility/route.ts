import { NextRequest, NextResponse } from 'next/server';
import { requireApiUser, isAuthResponse } from '@/lib/auth/api-auth';
import {
  checkTrackingEligibility,
  checkTrackingEligibilityBatch,
} from '@/lib/tracking/preferences';

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  const auth = await requireApiUser(request);
  if (isAuthResponse(auth)) return auth;

  const email = request.nextUrl.searchParams.get('email') ?? '';
  if (!email.trim()) {
    return NextResponse.json({ error: 'Missing email query parameter' }, { status: 400 });
  }

  const result = await checkTrackingEligibility(email);
  return NextResponse.json(result);
}

export async function POST(request: NextRequest) {
  const auth = await requireApiUser(request);
  if (isAuthResponse(auth)) return auth;

  const body = await request.json().catch(() => ({}));
  const rawList = Array.isArray(body.emails)
    ? body.emails.filter((e: unknown): e is string => typeof e === 'string').slice(0, 100)
    : [];

  if (rawList.length === 0) {
    return NextResponse.json({ error: 'Provide a non-empty emails array' }, { status: 400 });
  }

  const map = await checkTrackingEligibilityBatch(rawList);
  return NextResponse.json({ results: Array.from(map.values()) });
}
