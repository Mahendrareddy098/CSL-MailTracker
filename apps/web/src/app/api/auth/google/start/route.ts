import { NextRequest, NextResponse } from 'next/server';
import {
  buildOAuthState,
  getGoogleOAuthConfig,
  isValidExtensionRedirect,
  resolvePublicOrigin,
  sanitizeReturnPath,
} from '@/lib/auth/google';

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  const modeParam = request.nextUrl.searchParams.get('mode');
  const mode = modeParam === 'extension' ? 'extension' : 'web';
  const extRedirect = request.nextUrl.searchParams.get('extensionRedirect');
  const returnTo = sanitizeReturnPath(request.nextUrl.searchParams.get('returnTo'));

  if (mode === 'extension' && !isValidExtensionRedirect(extRedirect)) {
    return NextResponse.json(
      { error: 'Invalid extension redirect URI' },
      { status: 400 },
    );
  }

  const config = getGoogleOAuthConfig();
  if (!config) {
    const message =
      'Google OAuth is not configured on this server. Set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET in apps/web/.env.';
    if (mode === 'extension' && extRedirect) {
      const errUrl = new URL(extRedirect);
      errUrl.searchParams.set('error', message);
      return NextResponse.redirect(errUrl);
    }
    return NextResponse.json({ error: message }, { status: 503 });
  }

  const origin = resolvePublicOrigin(request, config.redirectOrigin);
  const callbackUrl = `${origin}/api/auth/google/callback`;
  const state = buildOAuthState({
    mode,
    extRedirect: extRedirect ?? undefined,
    callbackUrl,
    returnTo,
  });

  const googleAuthUrl = new URL('https://accounts.google.com/o/oauth2/v2/auth');
  googleAuthUrl.searchParams.set('client_id', config.clientId);
  googleAuthUrl.searchParams.set('redirect_uri', callbackUrl);
  googleAuthUrl.searchParams.set('response_type', 'code');
  googleAuthUrl.searchParams.set(
    'scope',
    'openid email profile https://www.googleapis.com/auth/gmail.send',
  );
  googleAuthUrl.searchParams.set('access_type', 'offline');
  googleAuthUrl.searchParams.set('include_granted_scopes', 'true');
  googleAuthUrl.searchParams.set('prompt', 'select_account consent');
  googleAuthUrl.searchParams.set('state', state);

  return NextResponse.redirect(googleAuthUrl);
}
