import { NextRequest, NextResponse } from 'next/server';
import { requireApiUser, isAuthResponse } from '@/lib/auth/api-auth';
import { dbConnector } from '@/lib/db/connector';
import { classifyView, normalizeIp } from '@/lib/ua-parser';

export const dynamic = 'force-dynamic';

export type SenderNotificationEvent = {
  id: string;
  kind: 'open' | 'doc_view' | 'doc_download' | 'click';
  emailId: string;
  subject: string;
  recipient: string;
  detail: string;
  occurredAt: string;
};

export async function GET(request: NextRequest) {
  const auth = await requireApiUser(request);
  if (isAuthResponse(auth)) return auth;

  try {
    const rawSince = request.nextUrl.searchParams.get('since');
    const parsedSince = rawSince ? new Date(rawSince) : null;
    const since =
      parsedSince && Number.isFinite(parsedSince.getTime())
        ? parsedSince
        : new Date(Date.now() - 60_000);

    const { views, docViews, clicks } = await dbConnector.getRecentActivityForUser(auth.id, since);
    const events: SenderNotificationEvent[] = [];

    for (const v of views) {
      const selfWindowMs = v.email.deliveryMode === 'smtp' ? 5_000 : 60_000;
      const sameIp =
        normalizeIp(v.email.senderIp) !== null &&
        normalizeIp(v.email.senderIp) === normalizeIp(v.ipAddress);
      const isSenderOpen = sameIp && v.viewedAt.getTime() - v.email.createdAt.getTime() < selfWindowMs;
      const category = classifyView({
        userAgent: v.userAgent,
        ipAddress: v.ipAddress,
        browser: v.browser,
        device: v.device,
        isSenderOpen,
      });
      if (category !== 'confirmed') continue;

      const who = v.recipient?.address || v.email.recipient;
      events.push({
        id: `open:${v.id}`,
        kind: 'open',
        emailId: v.email.id,
        subject: v.email.subject,
        recipient: who,
        detail: `${v.browser || 'Email client'}${v.os ? ` · ${v.os}` : ''}`,
        occurredAt: v.viewedAt.toISOString(),
      });
    }

    for (const dv of docViews) {
      const emailId = dv.link.emailId ?? dv.link.email?.id;
      if (!emailId) continue;
      const who = dv.link.recipientAddress || dv.link.email?.recipient || 'Recipient';
      const subject = dv.link.email?.subject || dv.document.filename;
      const isDownload = dv.downloaded && dv.downloadedAt && dv.downloadedAt > since;
      events.push({
        id: `${isDownload ? 'docdl' : 'doc'}:${dv.id}`,
        kind: isDownload ? 'doc_download' : 'doc_view',
        emailId,
        subject,
        recipient: who,
        detail: dv.document.filename,
        occurredAt: (isDownload && dv.downloadedAt ? dv.downloadedAt : dv.viewedAt).toISOString(),
      });
    }

    for (const c of clicks) {
      const who = c.recipient?.address || c.email.recipient;
      let hostLabel = c.url;
      try {
        hostLabel = new URL(c.url).hostname;
      } catch {
        hostLabel = c.url.slice(0, 40);
      }
      events.push({
        id: `click:${c.id}`,
        kind: 'click',
        emailId: c.email.id,
        subject: c.email.subject,
        recipient: who,
        detail: hostLabel,
        occurredAt: c.clickedAt.toISOString(),
      });
    }

    events.sort((a, b) => a.occurredAt.localeCompare(b.occurredAt));

    return NextResponse.json(
      {
        events,
        serverTime: new Date().toISOString(),
      },
      { status: 200, headers: { 'Cache-Control': 'private, no-store' } },
    );
  } catch (err) {
    console.error('[API] GET /api/emails/events <- Error:', err);
    return NextResponse.json({ error: 'Could not load activity events' }, { status: 500 });
  }
}
