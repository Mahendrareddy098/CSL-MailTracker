import { NextRequest, NextResponse } from 'next/server';
import { dbConnector } from '@/lib/db/connector';
import { getViewDetails } from '@/lib/tracking/view-details';

export const dynamic = 'force-dynamic';

/**
 * Link / attachment click tracking endpoint.
 *
 * Usage: replace links in tracked emails with:
 *   <host>/api/track/click/<emailId>?url=<encodedOriginalUrl>
 *
 * The endpoint logs the click then immediately redirects to the original URL,
 * so the recipient experience is unchanged.
 */
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  const originalUrl = request.nextUrl.searchParams.get('url') ?? '';

  // Resolve either a direct Email ID or a per-recipient EmailRecipient ID.
  let emailId: string | null = null;
  let recipientId: string | undefined;
  let isOptedOut = false;

  const email = await dbConnector.getEmailById(id).catch(() => null);
  if (email) {
    emailId = email.id;
    isOptedOut =
      email.deliveryMode === 'opt_out' ||
      email.recipients.some((r) => r.trackingStatus === 'OPT_OUT');
  } else {
    const recipientRow = await dbConnector.getEmailRecipientById(id).catch(() => null);
    if (recipientRow) {
      emailId = recipientRow.emailId;
      recipientId = recipientRow.id;
      isOptedOut =
        recipientRow.trackingStatus === 'OPT_OUT' ||
        recipientRow.email.deliveryMode === 'opt_out';
    }
  }

  if (!emailId) {
    return NextResponse.redirect(new URL('/', request.url), { status: 302 });
  }

  // Always redirect first — log in background so latency is invisible.
  const redirectTo = isValidUrl(originalUrl) ? originalUrl : '/';
  const redirectResponse = NextResponse.redirect(redirectTo, { status: 302 });

  // Log click before sending redirect so dashboard immediately reflects link/doc opens.
  if (originalUrl && !isOptedOut && !isClickRateLimited(id)) {
    const rawIp = request.headers.get('x-forwarded-for')?.split(',')[0]?.trim()
      || request.headers.get('x-real-ip')
      || undefined;
    const userAgent = request.headers.get('user-agent') || 'unknown';

    const details = getViewDetails(userAgent);
    await dbConnector
      .logEmailClick(emailId, {
        recipientId,
        url: originalUrl,
        ipAddress: rawIp,
        userAgent,
        ...details,
      })
      .catch((err) => console.error('[API] GET /api/track/click/ <- Click log failed:', err));
  }

  return redirectResponse;
}

const CLICK_WINDOW_MS = 60_000;
const CLICK_MAX = 30;
const clickRateMap = new Map<string, { count: number; windowStart: number }>();

function isClickRateLimited(id: string): boolean {
  const now = Date.now();
  const entry = clickRateMap.get(id);
  if (!entry || now - entry.windowStart > CLICK_WINDOW_MS) {
    clickRateMap.set(id, { count: 1, windowStart: now });
    return false;
  }
  entry.count += 1;
  return entry.count > CLICK_MAX;
}

function isValidUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}
