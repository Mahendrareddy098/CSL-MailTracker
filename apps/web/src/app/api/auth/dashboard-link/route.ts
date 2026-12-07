import { NextRequest, NextResponse } from 'next/server';
import { requireApiUser, isAuthResponse } from '@/lib/auth/api-auth';
import { createDashboardLoginCode } from '@/lib/auth/google';

export const dynamic = 'force-dynamic';

/**
 * Generates a short-lived single-use dashboard handoff code for the extension's
 * currently authenticated API user so "Open Dashboard" signs the browser tab
 * into the exact same PostgreSQL account.
 */
export async function POST(request: NextRequest) {
  const user = await requireApiUser(request);
  if (isAuthResponse(user)) return user;

  const code = createDashboardLoginCode(user.id);
  return NextResponse.json({ code });
}
