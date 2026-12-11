import { headers } from 'next/headers';
import { notFound } from 'next/navigation';
import { dbConnector } from '@/lib/db/connector';
import { deleteDocumentFile, documentStorageService, formatBytes } from '@/lib/docs/storage';
import { getViewDetails, isProxyUserAgent } from '@/lib/tracking/view-details';
import { isGoogleScannerIp } from '@/lib/ua-parser';
import { DocumentViewer } from '@/components/document-viewer';

export const dynamic = 'force-dynamic';

async function evaluateAndLogOpen(params: {
  link: NonNullable<Awaited<ReturnType<typeof dbConnector.getDocumentLinkByToken>>>;
  rawIp?: string;
  ua: string;
  isPreviewFlag: boolean;
}) {
  const { link, rawIp, ua, isPreviewFlag } = params;
  const isPrefetch = isProxyUserAgent(ua) || isGoogleScannerIp(rawIp);
  const isTrackingDisabled =
    link.trackingDisabled || link.recipient?.trackingStatus === 'OPT_OUT';
  const isSenderPreview = isPreviewFlag;

  let viewId: string | null = null;
  if (!isSenderPreview && !isPrefetch && !isTrackingDisabled) {
    const details = getViewDetails(ua);
    const created = await dbConnector
      .logDocumentView({
        documentId: link.document.id,
        linkId: link.id,
        recipientId: link.recipientId,
        ipAddress: rawIp,
        userAgent: ua,
        ...details,
      })
      .catch(() => null);
    viewId = created?.id ?? null;
  }
  return { isSenderPreview, viewId };
}

export default async function DocumentViewerPage({
  params,
  searchParams,
}: {
  params: Promise<{ token: string }>;
  searchParams: Promise<{ preview?: string }>;
}) {
  const { token } = await params;
  const resolvedSearch = await searchParams;
  const isPreviewFlag = resolvedSearch?.preview === '1';
  const link = await dbConnector.getDocumentLinkByToken(token);
  if (!link || !link.document) {
    notFound();
  }

  if (documentStorageService.isExpired(link.document.createdAt)) {
    await Promise.all([
      deleteDocumentFile(link.document.storagePath, link.document.id),
      dbConnector.deleteDocumentById(link.document.id),
    ]).catch(() => {});
    return (
      <div className="min-h-screen flex items-center justify-center p-6">
        <div className="max-w-md w-full rounded-2xl border border-border bg-card/85 backdrop-blur-xl p-6 text-center space-y-2 shadow-xl">
          <h1 className="text-base font-semibold text-foreground">Document Expired</h1>
          <p className="text-xs text-muted-foreground leading-relaxed">
            Hosted documents on CSL Eyes are retained for a maximum of 30 days and have now been removed from the server.
          </p>
        </div>
      </div>
    );
  }

  const hdrs = await headers();
  const rawIp =
    hdrs.get('x-forwarded-for')?.split(',')[0]?.trim() ||
    hdrs.get('x-real-ip') ||
    undefined;
  const ua = hdrs.get('user-agent') || 'unknown';
  const { isSenderPreview, viewId } = await evaluateAndLogOpen({ link, rawIp, ua, isPreviewFlag });

  return (
    <DocumentViewer
      token={link.id}
      viewId={viewId}
      filename={link.document.filename}
      contentType={link.document.contentType}
      sizeLabel={formatBytes(link.document.sizeBytes)}
      subject={link.email?.subject ?? null}
      isSenderPreview={isSenderPreview}
    />
  );
}
