import { NextRequest, NextResponse } from 'next/server';

/**
 * Security + CORS proxy for protected dashboard routes and /api/* endpoints.
 *
 * Page routes:
 *  - /, /overview, /emails, /preferences, /settings require a non-empty
 *    csl_mailsuite_session cookie at the edge (Server Components/Layout also verify
 *    the session token and expiration against PostgreSQL).
 *
 * API routes:
 *  - Public endpoints (tracking pixels, document viewers, recipient preference
 *    management, and auth handshake routes) pass through without session gating.
 *  - All private /api/* routes require either a session cookie or an Authorization
 *    Bearer token, returning 401 before hitting route handlers (which also verify
 *    the user & ownership against PostgreSQL).
 */
const SESSION_COOKIE = 'csl_mailsuite_session';
const EXTENSION_ORIGIN_PATTERN = /^chrome-extension:\/\//;

const PROTECTED_PAGE_PREFIXES = ['/overview', '/emails', '/preferences', '/settings'];

const PUBLIC_API_PREFIXES = [
  '/api/track/',
  '/api/docs/',
  '/api/auth/google/',
];

const PUBLIC_API_EXACT_PATHS = new Set([
  '/api/tracking-preferences',
  '/api/auth/login',
  '/api/auth/register',
  '/api/auth/logout',
  '/api/auth/dashboard-login',
]);

function getAllowedOrigins(): string[] {
  const env = process.env.ALLOWED_ORIGINS;
  if (env) return env.split(',').map((o) => o.trim()).filter(Boolean);
  return [
    'http://localhost:3000',
    'https://localhost:3000',
  ];
}

function resolveExternalOrigin(request: NextRequest): string {
  const fwdHost = request.headers.get('x-forwarded-host')?.split(',')[0]?.trim();
  const host = fwdHost || request.headers.get('host')?.split(',')[0]?.trim();
  if (host) {
    const fwdProto = request.headers.get('x-forwarded-proto')?.split(',')[0]?.trim();
    const proto = fwdProto || (host.startsWith('localhost') || host.startsWith('127.0.0.1') ? 'http' : 'https');
    return `${proto}://${host}`;
  }
  return request.nextUrl.origin;
}

function isAllowedOrigin(origin: string | null, requestOrigin: string): boolean {
  if (!origin) return false;
  if (origin === requestOrigin) return true;
  if (EXTENSION_ORIGIN_PATTERN.test(origin)) return true;
  // Gmail content scripts issue extension API requests with Gmail's page
  // origin. Allow that exact origin so the authenticated fetch can read the
  // API response; route handlers still enforce the user's API token.
  if (origin === 'https://mail.google.com') return true;
  return getAllowedOrigins().includes(origin);
}

function isPublicApiPath(pathname: string): boolean {
  if (PUBLIC_API_EXACT_PATHS.has(pathname)) return true;
  return PUBLIC_API_PREFIXES.some((prefix) => pathname.startsWith(prefix));
}

function isProtectedPagePath(pathname: string): boolean {
  if (pathname === '/') return true;
  return PROTECTED_PAGE_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`),
  );
}

function hasCredentialSignal(request: NextRequest): boolean {
  const sessionToken = request.cookies.get(SESSION_COOKIE)?.value?.trim();
  if (sessionToken) return true;
  const authHeader = request.headers.get('authorization')?.trim() || '';
  if (/^bearer\s+\S+/i.test(authHeader)) return true;
  return false;
}

const CORS_HEADERS_BASE = {
  'Access-Control-Allow-Methods': 'GET,DELETE,PATCH,POST,PUT,OPTIONS',
  'Access-Control-Allow-Headers':
    'X-CSRF-Token, X-Requested-With, Accept, Accept-Version, Content-Length, ' +
    'Content-MD5, Content-Type, Date, X-Api-Version, ' +
    'ngrok-skip-browser-warning, X-Pinggy-No-Screen, Authorization',
};

function applyCorsHeaders(
  headers: Headers,
  origin: string | null,
  requestOrigin: string,
) {
  if (origin && isAllowedOrigin(origin, requestOrigin)) {
    headers.set('Access-Control-Allow-Origin', origin);
    headers.set('Access-Control-Allow-Credentials', 'true');
    headers.set('Vary', 'Origin');
  } else if (!origin) {
    headers.set('Access-Control-Allow-Origin', '*');
  }
  for (const [key, value] of Object.entries(CORS_HEADERS_BASE)) {
    headers.set(key, value);
  }
}

export function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl;
  const origin = request.headers.get('origin');
  const externalOrigin = resolveExternalOrigin(request);

  if (pathname.startsWith('/api/')) {
    if (request.method === 'OPTIONS') {
      const preflight = new NextResponse(null, { status: 204 });
      applyCorsHeaders(preflight.headers, origin, externalOrigin);
      return preflight;
    }

    if (!isPublicApiPath(pathname) && !hasCredentialSignal(request)) {
      const unauthorized = NextResponse.json(
        { error: 'Unauthorized' },
        { status: 401 },
      );
      applyCorsHeaders(unauthorized.headers, origin, externalOrigin);
      return unauthorized;
    }

    const response = NextResponse.next();
    applyCorsHeaders(response.headers, origin, externalOrigin);
    return response;
  }

  if (isProtectedPagePath(pathname)) {
    const sessionToken = request.cookies.get(SESSION_COOKIE)?.value?.trim();
    if (!sessionToken) {
      const loginUrl = new URL('/login', externalOrigin);
      if (pathname !== '/') {
        loginUrl.searchParams.set('returnTo', `${pathname}${search}`);
      }
      return NextResponse.redirect(loginUrl);
    }
  }

  return NextResponse.next();
}

export const config = {
  matcher: [
    '/',
    '/overview/:path*',
    '/emails/:path*',
    '/preferences/:path*',
    '/settings/:path*',
    '/login',
    '/signup',
    '/api/:path*',
  ],
};
