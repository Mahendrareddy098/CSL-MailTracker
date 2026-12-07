import { createHash, createHmac, randomBytes, timingSafeEqual } from 'crypto';
import type { NextRequest } from 'next/server';

const OAUTH_STATE_TTL_MS = 10 * 60_000;
const EXCHANGE_CODE_TTL_MS = 120_000;

export type GoogleOAuthConfig = {
  clientId: string;
  clientSecret: string;
  redirectOrigin?: string;
};

export type OAuthStatePayload = {
  mode: 'extension' | 'web';
  extRedirect?: string;
  callbackUrl: string;
  returnTo?: string;
  nonce: string;
  exp: number;
};

type ExchangePayload = {
  kind?: 'oauth' | 'dashboard';
  userId: string;
  nonce: string;
  exp: number;
};

const globalStore = globalThis as unknown as {
  __cslConsumedOAuthNonces?: Map<string, number>;
};

function getConsumedNonces(): Map<string, number> {
  if (!globalStore.__cslConsumedOAuthNonces) {
    globalStore.__cslConsumedOAuthNonces = new Map();
  }
  const map = globalStore.__cslConsumedOAuthNonces;
  const now = Date.now();
  for (const [nonce, exp] of map) {
    if (exp <= now) map.delete(nonce);
  }
  return map;
}

function getSigningKey(): Buffer {
  const raw =
    process.env.AUTH_SECRET ||
    process.env.GOOGLE_CLIENT_SECRET ||
    process.env.SMTP_ENCRYPTION_KEY ||
    process.env.DATABASE_URL ||
    'csl-mailsuite-local-secret';
  return createHash('sha256').update(raw).digest();
}

export function getGoogleOAuthConfig(): GoogleOAuthConfig | null {
  const clientId = process.env.GOOGLE_CLIENT_ID?.trim();
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET?.trim();
  if (!clientId || !clientSecret) return null;
  const redirectOrigin = process.env.GOOGLE_REDIRECT_ORIGIN?.trim().replace(/\/+$/, '') || undefined;
  return { clientId, clientSecret, redirectOrigin };
}

export function resolvePublicOrigin(request: NextRequest, overrideOrigin?: string): string {
  if (overrideOrigin && /^https?:\/\//i.test(overrideOrigin)) {
    return overrideOrigin.replace(/\/+$/, '');
  }
  const fwdProto = request.headers.get('x-forwarded-proto')?.split(',')[0]?.trim();
  const fwdHost = request.headers.get('x-forwarded-host')?.split(',')[0]?.trim();
  if (fwdHost) {
    return `${fwdProto || 'https'}://${fwdHost}`.replace(/\/+$/, '');
  }
  return request.nextUrl.origin.replace(/\/+$/, '');
}

export function isValidExtensionRedirect(rawUrl: string | null | undefined): rawUrl is string {
  if (!rawUrl) return false;
  try {
    const parsed = new URL(rawUrl);
    return parsed.protocol === 'https:' && parsed.hostname.endsWith('.chromiumapp.org');
  } catch {
    return false;
  }
}

export function sanitizeReturnPath(rawPath: string | null | undefined): string {
  if (!rawPath || !rawPath.startsWith('/') || rawPath.startsWith('//')) {
    return '/overview';
  }
  return rawPath;
}

export function signOAuthPayload<T extends { exp: number }>(payload: T): string {
  const data = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = createHmac('sha256', getSigningKey()).update(data).digest('base64url');
  return `${data}.${sig}`;
}

export function verifyOAuthPayload<T extends { exp: number }>(token: string): T | null {
  const dotIdx = token.indexOf('.');
  if (dotIdx <= 0) return null;
  const data = token.slice(0, dotIdx);
  const sig = token.slice(dotIdx + 1);
  if (!data || !sig) return null;

  const expected = createHmac('sha256', getSigningKey()).update(data).digest('base64url');
  const actualBuf = Buffer.from(sig, 'utf8');
  const expectedBuf = Buffer.from(expected, 'utf8');
  if (actualBuf.length !== expectedBuf.length || !timingSafeEqual(actualBuf, expectedBuf)) {
    return null;
  }

  try {
    const parsed = JSON.parse(Buffer.from(data, 'base64url').toString('utf8')) as T;
    if (!parsed || typeof parsed.exp !== 'number' || parsed.exp <= Date.now()) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function buildOAuthState(
  input: Omit<OAuthStatePayload, 'nonce' | 'exp'>,
): string {
  return signOAuthPayload<OAuthStatePayload>({
    ...input,
    nonce: randomBytes(16).toString('hex'),
    exp: Date.now() + OAUTH_STATE_TTL_MS,
  });
}

export function createOAuthExchangeCode(userId: string): string {
  return signOAuthPayload<ExchangePayload>({
    kind: 'oauth',
    userId,
    nonce: randomBytes(16).toString('hex'),
    exp: Date.now() + EXCHANGE_CODE_TTL_MS,
  });
}

export function consumeOAuthExchangeCode(code: string): string | null {
  const payload = verifyOAuthPayload<ExchangePayload>(code);
  if (!payload?.userId || !payload.nonce || (payload.kind && payload.kind !== 'oauth')) {
    return null;
  }

  const consumed = getConsumedNonces();
  if (consumed.has(payload.nonce)) {
    return null;
  }
  consumed.set(payload.nonce, payload.exp);
  return payload.userId;
}

export function createDashboardLoginCode(userId: string): string {
  return signOAuthPayload<ExchangePayload>({
    kind: 'dashboard',
    userId,
    nonce: randomBytes(16).toString('hex'),
    exp: Date.now() + 60_000,
  });
}

export function consumeDashboardLoginCode(code: string): string | null {
  const payload = verifyOAuthPayload<ExchangePayload>(code);
  if (!payload?.userId || !payload.nonce || payload.kind !== 'dashboard') {
    return null;
  }

  const consumed = getConsumedNonces();
  if (consumed.has(payload.nonce)) {
    return null;
  }
  consumed.set(payload.nonce, payload.exp);
  return payload.userId;
}

export type GoogleUserProfile = {
  sub: string;
  email: string;
  email_verified: boolean;
  name?: string;
  picture?: string;
};

export type GoogleAuthExchangeResult = {
  profile: GoogleUserProfile;
  refreshToken: string | null;
  scope: string | null;
};

export async function exchangeGoogleAuthCode(params: {
  code: string;
  clientId: string;
  clientSecret: string;
  redirectUri: string;
}): Promise<GoogleAuthExchangeResult> {
  const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      code: params.code,
      client_id: params.clientId,
      client_secret: params.clientSecret,
      redirect_uri: params.redirectUri,
      grant_type: 'authorization_code',
    }),
  });

  if (!tokenRes.ok) {
    const errText = await tokenRes.text().catch(() => '');
    throw new Error(`Google token exchange failed (${tokenRes.status}): ${errText.slice(0, 200)}`);
  }

  const tokenData = (await tokenRes.json()) as {
    access_token?: string;
    refresh_token?: string;
    scope?: string;
  };
  if (!tokenData.access_token) {
    throw new Error('Google did not return an access token');
  }

  const profileRes = await fetch('https://openidconnect.googleapis.com/v1/userinfo', {
    headers: { Authorization: `Bearer ${tokenData.access_token}` },
  });
  if (!profileRes.ok) {
    throw new Error(`Failed to fetch Google user profile (${profileRes.status})`);
  }

  const profile = (await profileRes.json()) as Partial<GoogleUserProfile>;
  if (!profile.sub || !profile.email || profile.email_verified !== true) {
    throw new Error('Google account email is missing or unverified');
  }

  return {
    profile: {
      sub: profile.sub,
      email: profile.email,
      email_verified: true,
      name: profile.name,
      picture: profile.picture,
    },
    refreshToken: tokenData.refresh_token || null,
    scope: tokenData.scope || null,
  };
}
