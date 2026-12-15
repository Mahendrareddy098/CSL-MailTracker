import { NextRequest, NextResponse } from 'next/server';
import { dbConnector } from '@/lib/db/connector';
import { encryptSecret, generateToken, hashPassword } from '@/lib/auth/crypto';
import {
  SESSION_COOKIE,
  SESSION_MAX_AGE,
  sessionCookieOptions,
} from '@/lib/auth/session';
import {
  createOAuthExchangeCode,
  exchangeGoogleAuthCode,
  getGoogleOAuthConfig,
  isValidExtensionRedirect,
  resolvePublicOrigin,
  sanitizeReturnPath,
  verifyOAuthPayload,
  type OAuthStatePayload,
} from '@/lib/auth/google';

export const dynamic = 'force-dynamic';

function redirectWithError(
  request: NextRequest,
  state: OAuthStatePayload | null,
  message: string,
): NextResponse {
  if (state?.mode === 'extension' && isValidExtensionRedirect(state.extRedirect)) {
    const target = new URL(state.extRedirect);
    target.searchParams.set('error', message);
    return NextResponse.redirect(target);
  }
  const fallbackOrigin = resolvePublicOrigin(request);
  const target = new URL('/login', fallbackOrigin);
  target.searchParams.set('authError', message);
  const returnTo = sanitizeReturnPath(state?.returnTo);
  if (returnTo !== '/overview') {
    target.searchParams.set('returnTo', returnTo);
  }
  return NextResponse.redirect(target);
}

export async function GET(request: NextRequest) {
  const rawState = request.nextUrl.searchParams.get('state') || '';
  const state = verifyOAuthPayload<OAuthStatePayload>(rawState);
  if (!state) {
    return NextResponse.json(
      { error: 'Invalid or expired OAuth state. Please try signing in again.' },
      { status: 400 },
    );
  }

  const googleError = request.nextUrl.searchParams.get('error');
  if (googleError) {
    return redirectWithError(request, state, `Google sign-in cancelled (${googleError}).`);
  }

  const code = request.nextUrl.searchParams.get('code');
  if (!code) {
    return redirectWithError(request, state, 'Missing Google authorization code.');
  }

  const config = getGoogleOAuthConfig();
  if (!config) {
    return redirectWithError(request, state, 'Google OAuth is not configured on the server.');
  }

  try {
    const { profile, refreshToken, scope } = await exchangeGoogleAuthCode({
      code,
      clientId: config.clientId,
      clientSecret: config.clientSecret,
      redirectUri: state.callbackUrl,
    });

    const fallbackPasswordHash = await hashPassword(generateToken(32));
    const googleRefreshTokenEnc = refreshToken ? encryptSecret(refreshToken) : undefined;
    const user = await dbConnector.findOrCreateGoogleUser({
      googleSub: profile.sub,
      email: profile.email,
      name: profile.name,
      avatarUrl: profile.picture,
      googleRefreshTokenEnc,
      googleScope: scope ?? undefined,
      fallbackPasswordHash,
      apiToken: generateToken(),
    });

    if (state.mode === 'extension' && isValidExtensionRedirect(state.extRedirect)) {
      const exchangeCode = createOAuthExchangeCode(user.id);
      const target = new URL(state.extRedirect);
      target.searchParams.set('code', exchangeCode);
      return NextResponse.redirect(target);
    }

    const sessionToken = generateToken();
    await dbConnector.createSession({
      token: sessionToken,
      userId: user.id,
      expiresAt: new Date(Date.now() + SESSION_MAX_AGE * 1000),
    });

    const destination = new URL(
      sanitizeReturnPath(state.returnTo),
      resolvePublicOrigin(request, config.redirectOrigin),
    );
    const response = NextResponse.redirect(destination);
    response.cookies.set(SESSION_COOKIE, sessionToken, sessionCookieOptions());
    return response;
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Google sign-in failed.';
    console.error('[API] GET /api/auth/google/callback <- Error:', msg);
    return redirectWithError(request, state, msg);
  }
}
