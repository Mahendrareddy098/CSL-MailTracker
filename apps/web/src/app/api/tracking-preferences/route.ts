import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/db/client';
import {
  PREF_CSRF_COOKIE_NAME,
  checkPreferenceRateLimit,
  getPreferenceStatus,
  issuePrefCsrfPair,
  validatePreferenceToken,
  verifyPrefCsrfPair,
  setPreferenceStatus,
  type TrackingPreferenceStatus,
} from '@/lib/tracking/preferences';

export const dynamic = 'force-dynamic';

const NO_STORE_HEADERS = {
  'Cache-Control': 'private, no-store, no-cache, must-revalidate',
};

function getClientBucketKey(request: NextRequest, scope: string): string {
  const rawIp =
    request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
    request.headers.get('x-real-ip') ||
    'unknown';
  return `${scope}:${rawIp}`;
}

function isSameOriginBrowserRequest(request: NextRequest): boolean {
  const origin = request.headers.get('origin');
  if (!origin) return true;
  const hostHeader =
    request.headers.get('x-forwarded-host')?.split(',')[0]?.trim() ||
    request.headers.get('host');
  if (!hostHeader) return true;
  try {
    return new URL(origin).host.toLowerCase() === hostHeader.toLowerCase();
  } catch {
    return false;
  }
}

function isSecureRequest(request: NextRequest): boolean {
  const fwdProto = request.headers.get('x-forwarded-proto')?.split(',')[0]?.trim().toLowerCase();
  if (fwdProto) return fwdProto === 'https';
  return request.nextUrl.protocol === 'https:';
}

function attachCsrfCookie(request: NextRequest, response: NextResponse, cookieValue: string) {
  response.cookies.set(PREF_CSRF_COOKIE_NAME, cookieValue, {
    httpOnly: true,
    sameSite: 'lax',
    secure: isSecureRequest(request),
    path: '/api/tracking-preferences',
    maxAge: 60 * 60,
  });
}

export async function GET(request: NextRequest) {
  try {
    if (checkPreferenceRateLimit(getClientBucketKey(request, 'pref-get'))) {
      return NextResponse.json(
        { error: 'Too many requests. Please try again in a minute.' },
        { status: 429, headers: NO_STORE_HEADERS },
      );
    }

    const token = request.nextUrl.searchParams.get('token') ?? '';
    const validation = await validatePreferenceToken(token);
    if (!validation.valid) {
      const status = validation.reason === 'expired' ? 410 : 400;
      const error =
        validation.reason === 'expired'
          ? 'This preference link has expired. Please use the link from a newer email.'
          : 'Invalid tracking preference link.';
      return NextResponse.json({ error, reason: validation.reason }, { status, headers: NO_STORE_HEADERS });
    }

    const pref = await getPreferenceStatus(validation.email);
    const { csrfToken, cookieValue } = issuePrefCsrfPair(validation.tokenHash);

    const response = NextResponse.json(
      {
        email: pref.email,
        status: pref.status,
        optedOutAt: pref.optedOutAt,
        optedInAt: pref.optedInAt,
        csrfToken,
      },
      { status: 200, headers: NO_STORE_HEADERS },
    );
    attachCsrfCookie(request, response, cookieValue);
    return response;
  } catch (err) {
    console.error('[API] GET /api/tracking-preferences <- Error:', err);
    return NextResponse.json(
      { error: 'Could not load tracking preferences.' },
      { status: 500, headers: NO_STORE_HEADERS },
    );
  }
}

export async function POST(request: NextRequest) {
  try {
    if (checkPreferenceRateLimit(getClientBucketKey(request, 'pref-post'))) {
      return NextResponse.json(
        { error: 'Too many requests. Please try again in a minute.' },
        { status: 429, headers: NO_STORE_HEADERS },
      );
    }

    if (!isSameOriginBrowserRequest(request)) {
      return NextResponse.json(
        { error: 'Cross-origin preference updates are not permitted.' },
        { status: 403, headers: NO_STORE_HEADERS },
      );
    }

    const body = await request.json().catch(() => ({}));
    const token = typeof body.token === 'string' ? body.token : '';
    const rawPref =
      typeof body.preference === 'string'
        ? body.preference
        : typeof body.status === 'string'
          ? body.status
          : '';
    const requestedStatus: TrackingPreferenceStatus | null =
      rawPref === 'OPT_OUT' || rawPref === 'OPT_IN' ? rawPref : null;

    if (!requestedStatus) {
      return NextResponse.json(
        { error: 'Invalid preference value. Expected OPT_OUT or OPT_IN.' },
        { status: 400, headers: NO_STORE_HEADERS },
      );
    }

    const validation = await validatePreferenceToken(token);
    if (!validation.valid) {
      const status = validation.reason === 'expired' ? 410 : 400;
      const error =
        validation.reason === 'expired'
          ? 'This preference link has expired. Please use the link from a newer email.'
          : 'Invalid tracking preference token.';
      return NextResponse.json({ error, reason: validation.reason }, { status, headers: NO_STORE_HEADERS });
    }

    const csrfCheck = verifyPrefCsrfPair(
      validation.tokenHash,
      request.headers.get('x-csrf-token'),
      request.cookies.get(PREF_CSRF_COOKIE_NAME)?.value ?? null,
    );
    if (!csrfCheck.ok) {
      return NextResponse.json(
        { error: 'Security check failed or request already submitted. Please reload the page.' },
        { status: 403, headers: NO_STORE_HEADERS },
      );
    }

    const updated = await setPreferenceStatus(validation.email, requestedStatus);
    await prisma.trackingPreferenceToken
      .update({
        where: { tokenHash: validation.tokenHash },
        data: { usedAt: new Date() },
      })
      .catch(() => {});

    const nextCsrf = issuePrefCsrfPair(validation.tokenHash);
    const confirmationMessage =
      updated.status === 'OPT_OUT'
        ? 'Your email address has been successfully opted out of email tracking. Future emails sent through CSL Eyes will not contain tracking pixels for your email address.'
        : 'Your email address has been successfully opted in. Email tracking may be enabled for future emails sent through CSL Eyes.';

    const response = NextResponse.json(
      {
        email: updated.email,
        status: updated.status,
        optedOutAt: updated.optedOutAt,
        optedInAt: updated.optedInAt,
        csrfToken: nextCsrf.csrfToken,
        message: confirmationMessage,
      },
      { status: 200, headers: NO_STORE_HEADERS },
    );
    attachCsrfCookie(request, response, nextCsrf.cookieValue);
    return response;
  } catch (err) {
    console.error('[API] POST /api/tracking-preferences <- Error:', err);
    return NextResponse.json(
      { error: 'Could not update tracking preferences.' },
      { status: 500, headers: NO_STORE_HEADERS },
    );
  }
}
