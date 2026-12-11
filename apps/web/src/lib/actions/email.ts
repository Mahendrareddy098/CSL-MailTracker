import { dbConnector } from '@/lib/db/connector';
import { getCurrentUser } from '@/lib/auth/session';
import { normalizeIp } from '@/lib/ua-parser';
import { redirect } from 'next/navigation';
import type { Email } from '@/lib/types';

export async function getDashboardData(): Promise<Email[]> {
  const user = await getCurrentUser();
  if (!user) redirect('/login');
  const rows = await dbConnector.getAllEmails(user.id);
  return rows.map(({ id, subject, recipient, sender, senderIp, deliveryMode, createdAt, recipients, views, clicks, documents }) => {
    const normSenderIp = normalizeIp(senderIp);
    return {
      id,
      subject,
      recipient,
      sender,
      deliveryMode,
      createdAt,
      recipients: (recipients || []).map((r) => ({
        id: r.id,
        address: r.address,
        type: r.type,
        deliveryStatus: r.deliveryStatus,
        trackingStatus: r.trackingStatus,
        sentAt: r.sentAt,
        deliveryError: r.deliveryError,
      })),
      views: views.map((v) => {
        const normViewIp = normalizeIp(v.ipAddress);
        const ageMs = new Date(v.viewedAt).getTime() - new Date(createdAt).getTime();
        const selfOpenWindowMs = deliveryMode === 'smtp' ? 5_000 : 60_000;
        const isFirstOrSingleRecipient =
          !recipients || recipients.length <= 1 || !v.recipientId || v.recipientId === recipients[0]?.id;
        return {
          id: v.id,
          viewedAt: v.viewedAt,
          ipAddress: v.ipAddress,
          userAgent: v.userAgent,
          city: v.city,
          region: v.region,
          country: v.country,
          browser: v.browser,
          os: v.os,
          device: v.device,
          isSenderOpen: Boolean(
            normSenderIp &&
              normViewIp &&
              normSenderIp === normViewIp &&
              ageMs < selfOpenWindowMs &&
              isFirstOrSingleRecipient,
          ),
          recipientId: v.recipientId,
          recipientAddress: v.recipient?.address ?? null,
        };
      }),
      clicks: clicks.map((c) => ({
        id: c.id,
        clickedAt: c.clickedAt,
        url: c.url,
        ipAddress: c.ipAddress,
        userAgent: c.userAgent,
        browser: c.browser,
        os: c.os,
        device: c.device,
        recipientId: c.recipientId,
        recipientAddress: c.recipient?.address ?? null,
      })),
      documents: (documents || []).map((doc) => ({
        id: doc.id,
        filename: doc.filename,
        contentType: doc.contentType,
        sizeBytes: doc.sizeBytes,
        links: doc.links.map((l) => ({
          id: l.id,
          recipientId: l.recipientId,
          recipientAddress: l.recipientAddress,
        })),
        views: doc.views.map((dv) => ({
          id: dv.id,
          linkId: dv.linkId,
          recipientId: dv.recipientId,
          viewedAt: dv.viewedAt,
          durationSeconds: dv.durationSeconds,
          pagesViewedCount: dv.pagesViewedCount,
          totalPages: dv.totalPages,
          viewedPages: dv.viewedPages,
          downloaded: dv.downloaded,
          downloadedAt: dv.downloadedAt,
          ipAddress: dv.ipAddress,
          browser: dv.browser,
          os: dv.os,
          device: dv.device,
        })),
      })),
    };
  });
}
