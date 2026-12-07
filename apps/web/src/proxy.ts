import { NextRequest, NextResponse } from 'next/server';

/**
 * CORS proxy for /api/* routes.
 *
 * Allowed origins:
 *  - Any chrome-extension:// origin (the browser extension)
 *  - Origins listed in the ALLOWED_ORIGINS env variable (comma-separated)
 *  - localhost:3000 by default for local dev
 *
 * Requests with no Origin header (e.g. Chrome content scripts calling
 * localhost, curl, server-to-server) are passed through without CORS headers —
 * the browser does not enforce CORS on them anyway.
 */
const EXTENSION_ORIGIN_PATTERN = /^chrome-extension:\/\//;

function getAllowedOrigins(): string[] {
  const env = process.env.ALLOWED_ORIGINS;
  if (env) return env.split(',').map((o) => o.trim()).filter(Boolean);
  return [
    'http://localhost:3000',
    'https://localhost:3000',
  ];
}

function isAllowedOrigin(origin: string | null): boolean {
  if (!origin) return false;
  if (EXTENSION_ORIGIN_PATTERN.test(origin)) return true;
  // Gmail content scripts issue extension API requests with Gmail's page
  // origin. Allow that exact origin so the authenticated fetch can read the
  // API response; route handlers still enforce the user's API token.
  if (origin === 'https://mail.google.com') return true;
  return getAllowedOrigins().includes(origin);
}

const CORS_HEADERS_BASE = {
  'Access-Control-Allow-Methods': 'GET,DELETE,PATCH,POST,PUT,OPTIONS',
  'Access-Control-Allow-Headers':
    'X-CSRF-Token, X-Requested-With, Accept, Accept-Version, Content-Length, ' +
    'Content-MD5, Content-Type, Date, X-Api-Version, ' +
    'ngrok-skip-browser-warning, X-Pinggy-No-Screen, Authorization',
  'Access-Control-Allow-Credentials': 'true',
};

export function proxy(request: NextRequest) {
  const origin = request.headers.get('origin');

  // Preflight
  if (request.method === 'OPTIONS') {
    const headers: Record<string, string> = { ...CORS_HEADERS_BASE };
    if (origin) {
      // Always reflect the origin on OPTIONS so the browser proceeds.
      // Auth is enforced per-route, not here.
      headers['Access-Control-Allow-Origin'] = origin;
    } else {
      headers['Access-Control-Allow-Origin'] = '*';
    }
    return new NextResponse(null, { status: 204, headers });
  }

  const response = NextResponse.next();

  if (origin && isAllowedOrigin(origin)) {
    response.headers.set('Access-Control-Allow-Origin', origin);
    for (const [key, value] of Object.entries(CORS_HEADERS_BASE)) {
      response.headers.set(key, value);
    }
    response.headers.set('Vary', 'Origin');
  } else if (!origin) {
    // No origin header — content script on localhost or non-browser client.
    // Set wildcard so fetch() from the extension's service worker context works.
    response.headers.set('Access-Control-Allow-Origin', '*');
    for (const [key, value] of Object.entries(CORS_HEADERS_BASE)) {
      response.headers.set(key, value);
    }
  }

  return response;
}

export const config = {
  matcher: '/api/:path*',
};
