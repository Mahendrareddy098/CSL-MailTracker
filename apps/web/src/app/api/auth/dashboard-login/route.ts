import { NextRequest, NextResponse } from 'next/server';
import { dbConnector } from '@/lib/db/connector';
import { generateToken } from '@/lib/auth/crypto';
import {
  consumeDashboardLoginCode,
  resolvePublicOrigin,
  sanitizeReturnPath,
} from '@/lib/auth/google';
import {
  SESSION_COOKIE,
  SESSION_MAX_AGE,
  sessionCookieOptions,
} from '@/lib/auth/session';

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  const code = request.nextUrl.searchParams.get('code')?.trim() || '';
  const returnTo = sanitizeReturnPath(request.nextUrl.searchParams.get('returnTo'));
  const origin = resolvePublicOrigin(request);
  const destination = new URL(returnTo, origin);
  const loginFallback = (authError?: string) => {
    const loginUrl = new URL('/login', origin);
    if (returnTo !== '/overview') {
      loginUrl.searchParams.set('returnTo', returnTo);
    }
    if (authError) {
      loginUrl.searchParams.set('authError', authError);
    }
    return NextResponse.redirect(loginUrl);
  };

  if (!code) {
    return loginFallback();
  }

  const userId = consumeDashboardLoginCode(code);
  if (!userId) {
    return loginFallback('Dashboard link expired. Reopen from the extension popup.');
  }

  const user = await dbConnector.getUserById(userId);
  if (!user) {
    return loginFallback('Account not found. Please sign in with Google.');
  }

  const sessionToken = generateToken();
  await dbConnector.createSession({
    token: sessionToken,
    userId: user.id,
    expiresAt: new Date(Date.now() + SESSION_MAX_AGE * 1000),
  });

  const response = NextResponse.redirect(destination);
  response.cookies.set(SESSION_COOKIE, sessionToken, sessionCookieOptions());
  return response;
}
