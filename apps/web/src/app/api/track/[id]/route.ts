import { NextRequest, NextResponse } from 'next/server';
import { dbConnector } from '@/lib/db/connector';
import { getViewDetails, isProxyUserAgent } from '@/lib/tracking/view-details';
import { isAppleMppIp, isGmailProxy, isGoogleProxyIp, isGoogleScannerIp, normalizeIp } from '@/lib/ua-parser';
import { consumeSenderViewing } from '@/lib/tracking/sender-guard';

export const dynamic = 'force-dynamic';

const PIXEL = Buffer.from(
  'R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7',
  'base64'
);

const PIXEL_RESPONSE_HEADERS = {
  'Content-Type': 'image/gif',
  'Cache-Control': 'no-store, no-cache, must-revalidate, proxy-revalidate, max-age=0',
  'CDN-Cache-Control': 'no-store',
  'Cloudflare-CDN-Cache-Control': 'no-store',
  'Pragma': 'no-cache',
  'Expires': '0',
};

const RATE_LIMIT_WINDOW_MS = 60_000;
const RATE_LIMIT_MAX = 20;
const rateLimitMap = new Map<string, { count: number; windowStart: number }>();

function isRateLimited(id: string): boolean {
  const now = Date.now();
  const entry = rateLimitMap.get(id);
  if (!entry || now - entry.windowStart > RATE_LIMIT_WINDOW_MS) {
    rateLimitMap.set(id, { count: 1, windowStart: now });
    return false;
  }
  entry.count += 1;
  return entry.count > RATE_LIMIT_MAX;
}

const COLLECT_IP = process.env.COLLECT_IP !== 'false';

/**
 * Detect a Microsoft-proxy request via request headers.
 * Microsoft Exchange/EOP/ATP can pre-fetch images using server-side HTTP requests
 * that carry identifiable headers even when the User-Agent is generic.
 */
function hasMicrosoftProxyHeaders(request: NextRequest): boolean {
  // Exchange Online Protection and ATP safe-links scanner headers
  const msHeaders = [
    'x-ms-exchange-organization-scl',
    'x-ms-exchange-organization-pcl',
    'x-ms-exchange-antispam-report',
    'x-forefront-antispam-report',
    'x-microsoft-antispam',
    'x-ms-traffictypediagnostic',
    'x-ms-oob-tlc-oobclassifiers',
  ];
  return msHeaders.some((h) => request.headers.has(h));
}

function hasAppleMailPrivacySignals(request: NextRequest, ua: string, rawIp: string | null): boolean {
  const trimmed = ua.trim();
  if (trimmed === 'Mozilla/5.0') return true;
  const isOtherBrowser = /Chrome\/|Edg\/|Firefox\/|CriOS\/|FxiOS\//i.test(trimmed);
  if (isAppleMppIp(rawIp) && !isOtherBrowser) return true;
  if (
    /Macintosh|iPhone|iPad/i.test(trimmed) &&
    !isOtherBrowser &&
    !request.headers.get('accept-language') &&
    !request.headers.get('sec-fetch-dest')
  ) {
    return true;
  }
  return false;
}

function isPrefetchRequest(request: NextRequest): boolean {
  const purpose = (
    request.headers.get('sec-purpose') ||
    request.headers.get('purpose') ||
    request.headers.get('x-moz') ||
    ''
  ).toLowerCase();
  return purpose.includes('prefetch') || purpose.includes('preview');
}

export async function HEAD() {
  return new NextResponse(null, { status: 200, headers: PIXEL_RESPONSE_HEADERS });
}

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    const cleanId = id.replace('.gif', '');

    if (isRateLimited(cleanId) || isPrefetchRequest(request)) {
      return new NextResponse(PIXEL, { headers: PIXEL_RESPONSE_HEADERS });
    }

    const rawIp = request.headers.get('x-forwarded-for')?.split(',')[0]?.trim()
      || request.headers.get('x-real-ip')
      || null;
    const ipAddress = COLLECT_IP ? (rawIp ?? 'unknown') : null;
    const userAgent = request.headers.get('user-agent') || 'unknown';

    let email = await dbConnector.getEmailById(cleanId);
    let recipientId: string | undefined;
    let recipientPendingDelivery = false;
    let isOptedOut = false;

    if (email) {
      isOptedOut =
        email.deliveryMode === 'opt_out' ||
        email.recipients.some((r) => r.trackingStatus === 'OPT_OUT');
    } else {
      const recipientRow = await dbConnector.getEmailRecipientById(cleanId);
      if (recipientRow) {
        email = {
          ...recipientRow.email,
          recipients: [],
          views: [],
          clicks: [],
        };
        recipientId = recipientRow.id;
        recipientPendingDelivery = recipientRow.deliveryStatus === 'pending';
        isOptedOut =
          recipientRow.trackingStatus === 'OPT_OUT' ||
          recipientRow.email.deliveryMode === 'opt_out';
      }
    }

    if (!email) {
      console.log('[API] GET /api/track/ <- Email not found:', cleanId);
      return new NextResponse(PIXEL, { headers: PIXEL_RESPONSE_HEADERS });
    }

    if (isOptedOut) {
      return new NextResponse(PIXEL, { headers: PIXEL_RESPONSE_HEADERS });
    }

    const AGE_MS = Date.now() - email.createdAt.getTime();
    // For SMTP group sends, IMAP cleanup replaces Sent copies with an untracked archive
    // within ~1-2s, so a shorter 5s window preserves office same-IP colleague opens.
    const isPerRecipientSmtp = email.deliveryMode === 'smtp' && Boolean(recipientId);
    const SUPPRESS_WINDOW_MS = isPerRecipientSmtp ? 5_000 : 60_000;
    const SUPPRESS_PROXY_PREFETCH_MS = 3_000;
    const SUPPRESS_COMPOSE_PREVIEW_MS = 2_500;
    const sameSenderIp =
      COLLECT_IP &&
      normalizeIp(email.senderIp) !== null &&
      normalizeIp(email.senderIp) === normalizeIp(rawIp) &&
      AGE_MS < SUPPRESS_WINDOW_MS;

    const msHeaders = hasMicrosoftProxyHeaders(request);
    const viaHeader = request.headers.get('via') || '';
    const gmailViaHeader = /google|ggpht/i.test(viaHeader) && !isGmailProxy(userAgent);
    const googleScannerIp = isGoogleScannerIp(rawIp);
    const googleProxyIp = isGoogleProxyIp(rawIp);
    const detectedGoogleProxyIp = googleProxyIp && !isProxyUserAgent(userAgent);
    const detectedApplePrivacy =
      !msHeaders &&
      !gmailViaHeader &&
      !detectedGoogleProxyIp &&
      !isProxyUserAgent(userAgent) &&
      hasAppleMailPrivacySignals(request, userAgent, rawIp);
    let effectiveUa = userAgent;
    if (msHeaders && !isProxyUserAgent(userAgent)) {
      effectiveUa = 'OutlookImageProxy/detected-via-headers ' + userAgent;
    } else if (gmailViaHeader && !isProxyUserAgent(userAgent)) {
      effectiveUa = 'GoogleImageProxy/detected-via-headers ' + userAgent;
    } else if (detectedGoogleProxyIp) {
      effectiveUa = 'GoogleImageProxy/detected-via-ip ' + userAgent;
    } else if (detectedApplePrivacy) {
      effectiveUa = 'AppleMailProxy/detected ' + userAgent;
    }

    const isImmediateComposeLoad = !isProxyUserAgent(effectiveUa) && AGE_MS < SUPPRESS_COMPOSE_PREVIEW_MS;
    const isSenderView = sameSenderIp || isImmediateComposeLoad;

    const isAutomatedScannerHit =
      (googleScannerIp && !isGmailProxy(userAgent)) || recipientPendingDelivery;
    const isSenderProxyHit =
      isProxyUserAgent(effectiveUa) &&
      (AGE_MS < SUPPRESS_PROXY_PREFETCH_MS || consumeSenderViewing(email.id));

    if (isSenderView || isAutomatedScannerHit) {
      console.log(
        '[API] GET /api/track/ <- Suppressed non-open hit for email:',
        email.id,
        isAutomatedScannerHit ? '| automatedScanner: true' : '| senderView: true',
      );
    } else {
      const details = isSenderProxyHit
        ? { browser: 'Sender proxy', os: 'Proxy', device: 'Image proxy' }
        : getViewDetails(effectiveUa);
      const logUa =
        msHeaders || gmailViaHeader || detectedGoogleProxyIp || detectedApplePrivacy
          ? effectiveUa
          : userAgent;

      dbConnector
        .logEmailView(email.id, {
          recipientId,
          ipAddress: ipAddress ?? undefined,
          userAgent: logUa,
          ...details,
        })
        .then(() =>
          console.log(
            '[API] GET /api/track/ <- View logged for email:', email.id,
            recipientId ? `| recipientId: ${recipientId}` : '',
            '| ip:', rawIp,
            '| proxy:', isProxyUserAgent(effectiveUa),
            isSenderProxyHit ? '| senderProxy: true' : '',
          )
        )
        .catch((err) => console.error('[API] GET /api/track/ <- View log failed:', err));
    }

    return new NextResponse(PIXEL, { headers: PIXEL_RESPONSE_HEADERS });
  } catch {
    return new NextResponse(PIXEL, { headers: PIXEL_RESPONSE_HEADERS });
  }
}