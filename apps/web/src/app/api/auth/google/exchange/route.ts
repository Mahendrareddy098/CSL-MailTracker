import { NextRequest, NextResponse } from 'next/server';
import { dbConnector } from '@/lib/db/connector';
import { generateToken } from '@/lib/auth/crypto';
import { consumeOAuthExchangeCode } from '@/lib/auth/google';
import {
  SESSION_COOKIE,
  SESSION_MAX_AGE,
  sessionCookieOptions,
} from '@/lib/auth/session';

export const dynamic = 'force-dynamic';

export async function POST(request: NextRequest) {
  try {
    const body = await request.json().catch(() => ({}));
    const code = typeof body.code === 'string' ? body.code.trim() : '';
    if (!code) {
      return NextResponse.json({ error: 'Missing OAuth exchange code' }, { status: 400 });
    }

    const userId = consumeOAuthExchangeCode(code);
    if (!userId) {
      return NextResponse.json(
        { error: 'OAuth sign-in code is invalid or expired. Please try again.' },
        { status: 401 },
      );
    }

    const user = await dbConnector.getUserById(userId);
    if (!user) {
      return NextResponse.json({ error: 'User account not found' }, { status: 404 });
    }

    const sessionToken = generateToken();
    await dbConnector.createSession({
      token: sessionToken,
      userId: user.id,
      expiresAt: new Date(Date.now() + SESSION_MAX_AGE * 1000),
    });

    const response = NextResponse.json({
      user: {
        username: user.email || user.username,
        email: user.email,
        name: user.name,
        avatarUrl: user.avatarUrl,
      },
      apiToken: user.apiToken,
    });
    response.cookies.set(SESSION_COOKIE, sessionToken, sessionCookieOptions());
    return response;
  } catch (error) {
    console.error('[API] POST /api/auth/google/exchange <- Error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
