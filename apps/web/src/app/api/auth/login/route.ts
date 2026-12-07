import { NextRequest, NextResponse } from 'next/server';
import { dbConnector } from '@/lib/db/connector';
import { verifyPassword, generateToken } from '@/lib/auth/crypto';
import { SESSION_COOKIE, SESSION_MAX_AGE, sessionCookieOptions } from '@/lib/auth/session';

export const dynamic = 'force-dynamic';

// Simple in-memory brute-force protection: max failed attempts per
// IP + username within the window. Successful logins do not count.
const LOGIN_WINDOW_MS = 15 * 60_000;
const LOGIN_MAX_FAILURES = 5;
const loginAttempts = new Map<string, { count: number; windowStart: number }>();

function getClientIp(request: NextRequest): string {
  return request.headers.get('x-forwarded-for')?.split(',')[0]?.trim()
    || request.headers.get('x-real-ip')
    || 'local';
}

function isLoginBlocked(key: string): boolean {
  const entry = loginAttempts.get(key);
  if (!entry) return false;
  if (Date.now() - entry.windowStart > LOGIN_WINDOW_MS) {
    loginAttempts.delete(key);
    return false;
  }
  return entry.count >= LOGIN_MAX_FAILURES;
}

function recordLoginFailure(key: string): void {
  const entry = loginAttempts.get(key);
  if (!entry || Date.now() - entry.windowStart > LOGIN_WINDOW_MS) {
    loginAttempts.set(key, { count: 1, windowStart: Date.now() });
    return;
  }
  entry.count += 1;
}

// Periodically prune expired entries so the map cannot grow unbounded.
const PRUNE_INTERVAL = 5 * 60_000;
let lastPrune = 0;
function pruneAttempts(): void {
  const now = Date.now();
  if (now - lastPrune < PRUNE_INTERVAL) return;
  lastPrune = now;
  for (const [key, entry] of loginAttempts) {
    if (now - entry.windowStart > LOGIN_WINDOW_MS) loginAttempts.delete(key);
  }
}

export async function POST(request: NextRequest) {
  try {
    pruneAttempts();

    const { username, password } = await request.json();

    if (typeof username !== 'string' || typeof password !== 'string') {
      return NextResponse.json({ error: 'Username and password are required' }, { status: 400 });
    }

    const attemptKey = `${getClientIp(request)}|${username.trim().toLowerCase()}`;
    if (isLoginBlocked(attemptKey)) {
      return NextResponse.json(
        { error: 'Too many failed attempts. Try again in a few minutes.' },
        { status: 429 }
      );
    }

    const user = await dbConnector.getUserByUsername(username.trim());
    const valid = user ? await verifyPassword(password, user.passwordHash) : false;
    if (!user || !valid) {
      recordLoginFailure(attemptKey);
      return NextResponse.json({ error: 'Invalid username or password' }, { status: 401 });
    }

    loginAttempts.delete(attemptKey);

    const sessionToken = generateToken();
    await dbConnector.createSession({
      token: sessionToken,
      userId: user.id,
      expiresAt: new Date(Date.now() + SESSION_MAX_AGE * 1000),
    });

    const response = NextResponse.json({
      user: { username: user.username },
      apiToken: user.apiToken,
    });
    response.cookies.set(SESSION_COOKIE, sessionToken, sessionCookieOptions());
    return response;
  } catch (error) {
    console.error('Error logging in:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
