import { NextRequest, NextResponse } from 'next/server';
import { dbConnector } from '@/lib/db/connector';
import { requireApiUser, isAuthResponse } from '@/lib/auth/api-auth';
import { classifyView, isCountedOpen, normalizeIp } from '@/lib/ua-parser';
import { markSenderViewing } from '@/lib/tracking/sender-guard';

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  try {
    const auth = await requireApiUser(request);
    if (isAuthResponse(auth)) return auth;

    const subject = request.nextUrl.searchParams.get('subject');
    if (!subject) {
      return NextResponse.json({ error: 'Missing subject param' }, { status: 400 });
    }

    const emails = await dbConnector.searchEmails(auth.id, subject);
    if (emails.length === 0) {
      return NextResponse.json(null);
    }

    const email = emails[0];
    const senderViewing = request.nextUrl.searchParams.get('senderViewing') === '1';
    if (senderViewing) {
      const RACE_WINDOW_MS = 3_000;
      const now = Date.now();
      const recentProxyHits = email.views.filter(
        (v) =>
          (v.browser === 'Gmail proxy' || v.browser === 'Outlook proxy') &&
          now - v.viewedAt.getTime() <= RACE_WINDOW_MS,
      );
      if (recentProxyHits.length > 0) {
        await Promise.all(
          recentProxyHits.map((hit) =>
            dbConnector.markViewAsSenderProxy(hit.id).catch(() => {}),
          ),
        );
        for (const hit of recentProxyHits) {
          hit.browser = 'Sender proxy';
          hit.os = 'Proxy';
          hit.device = 'Image proxy';
        }
      }
      if (recentProxyHits.length === 0) {
        markSenderViewing(email.id);
      }
    }

    const normSenderIp = normalizeIp(email.senderIp);
    const firstRecipientId = email.recipients?.[0]?.id ?? null;
    const isMultiRecipient = (email.recipients?.length ?? 0) > 1;
    const selfOpenWindowMs = email.deliveryMode === 'smtp' ? 5_000 : 60_000;
    const uniqueIps = new Set(email.views.map((v) => v.ipAddress).filter(Boolean));
    const classifiedViews = email.views.map((v) => {
      const normViewIp = normalizeIp(v.ipAddress);
      const ageMs = v.viewedAt.getTime() - email.createdAt.getTime();
      const isFirstOrSingleRecipient =
        !isMultiRecipient || !v.recipientId || v.recipientId === firstRecipientId;
      const isSenderOpen = Boolean(
        normSenderIp &&
          normViewIp &&
          normSenderIp === normViewIp &&
          ageMs < selfOpenWindowMs &&
          isFirstOrSingleRecipient,
      );
      const category = classifyView({
        userAgent: v.userAgent,
        ipAddress: v.ipAddress,
        browser: v.browser,
        device: v.device,
        isSenderOpen,
      });
      return {
        viewedAt: v.viewedAt,
        // IP address omitted from response — stored for deduplication only
        userAgent: v.userAgent,
        city: v.city,
        region: v.region,
        country: v.country,
        browser: v.browser,
        os: v.os,
        device: v.device,
        category,
      };
    });

    const countedViews = classifiedViews.filter((v) =>
      isCountedOpen({
        userAgent: v.userAgent,
        ipAddress: 'known',
        browser: v.browser,
        device: v.device,
        isSenderOpen: v.category === 'sender',
      })
    );
    const directViews = countedViews.length;
    const proxyViews = classifiedViews.filter((v) => v.category === 'proxy').length;
    const applePrefetchViews = classifiedViews.filter((v) => v.category === 'apple_proxy').length;

    const documents = (email.documents ?? []).map((doc) => {
      const downloadsCount = doc.views.filter((v) => v.downloaded).length;
      const totalDurationSeconds = doc.links.reduce((sum, link) => {
        const linkViews = doc.views.filter((v) => v.linkId === link.id);
        const maxDuration = linkViews.reduce((max, v) => Math.max(max, v.durationSeconds), 0);
        return sum + maxDuration;
      }, 0);
      return {
        id: doc.id,
        filename: doc.filename,
        sizeBytes: doc.sizeBytes,
        viewsCount: doc.views.length,
        downloadsCount,
        totalDurationSeconds,
        perRecipient: doc.links.map((link) => {
          const linkViews = doc.views.filter((v) => v.linkId === link.id);
          const totalPages = linkViews.reduce((max, v) => Math.max(max, v.totalPages ?? 0), 0);
          const uniquePages = new Set(linkViews.flatMap((v) => v.viewedPages ?? []));
          const pagesViewedCount =
            uniquePages.size > 0
              ? uniquePages.size
              : linkViews.reduce((max, v) => Math.max(max, v.pagesViewedCount ?? 0), 0);
          return {
            recipientAddress: link.recipientAddress ?? null,
            viewsCount: linkViews.length,
            durationSeconds: linkViews.reduce((max, v) => Math.max(max, v.durationSeconds), 0),
            pagesViewedCount,
            totalPages,
            downloaded: linkViews.some((v) => v.downloaded),
            lastViewedAt: linkViews[0]?.viewedAt ?? null,
          };
        }),
      };
    });

    return NextResponse.json({
      id: email.id,
      subject: email.subject,
      sender: email.sender,
      recipient: email.recipient,
      totalViews: directViews,
      rawHits: email.views.length,
      confirmedViews: directViews,
      directViews,
      proxyViews,
      applePrefetchViews,
      uniqueIps: uniqueIps.size,
      lastView: countedViews[0]?.viewedAt || null,
      views: classifiedViews,
      documents,
    });
  } catch (error) {
    console.error('Error searching emails:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
