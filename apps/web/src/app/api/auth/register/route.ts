import { NextRequest, NextResponse } from 'next/server';
import { dbConnector } from '@/lib/db/connector';
import { hashPassword, generateToken } from '@/lib/auth/crypto';
import { SESSION_COOKIE, SESSION_MAX_AGE, sessionCookieOptions } from '@/lib/auth/session';
import { validatePassword } from '@/lib/auth/password-policy';

/**
 * Public registration is disabled by default.
 *
 * To allow registration, set REGISTRATION_TOKEN to a secret value in your
 * environment. The request must include the header:
 *   X-Registration-Token: <value>
 *
 * Leave REGISTRATION_TOKEN unset (or empty) to block all new sign-ups.
 */
function isRegistrationAllowed(request: NextRequest): boolean {
  const secret = process.env.REGISTRATION_TOKEN;
  if (!secret) return false;
  const provided = request.headers.get('x-registration-token') ?? '';
  // Constant-time comparison to avoid timing attacks.
  if (provided.length !== secret.length) return false;
  let diff = 0;
  for (let i = 0; i < secret.length; i++) {
    diff |= provided.charCodeAt(i) ^ secret.charCodeAt(i);
  }
  return diff === 0;
}

export async function POST(request: NextRequest) {
  try {
    if (!isRegistrationAllowed(request)) {
      return NextResponse.json(
        { error: 'Registration is not open. Contact the administrator.' },
        { status: 403 }
      );
    }

    const { username, password } = await request.json();

    if (typeof username !== 'string' || typeof password !== 'string') {
      return NextResponse.json({ error: 'Username and password are required' }, { status: 400 });
    }
    const cleanUsername = username.trim();
    if (cleanUsername.length < 3) {
      return NextResponse.json({ error: 'Username must be at least 3 characters' }, { status: 400 });
    }

    const passwordError = validatePassword(password);
    if (passwordError) {
      return NextResponse.json({ error: passwordError }, { status: 400 });
    }

    const existing = await dbConnector.getUserByUsername(cleanUsername);
    if (existing) {
      return NextResponse.json({ error: 'Username is already taken' }, { status: 409 });
    }

    const passwordHash = await hashPassword(password);
    const apiToken = generateToken();
    const user = await dbConnector.createUser({ username: cleanUsername, passwordHash, apiToken });

    const sessionToken = generateToken();
    await dbConnector.createSession({
      token: sessionToken,
      userId: user.id,
      expiresAt: new Date(Date.now() + SESSION_MAX_AGE * 1000),
    });

    const response = NextResponse.json(
      { user: { username: user.username }, apiToken: user.apiToken },
      { status: 201 }
    );
    response.cookies.set(SESSION_COOKIE, sessionToken, sessionCookieOptions());
    return response;
  } catch (error) {
    console.error('Error registering user:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
