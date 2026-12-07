import { headers } from 'next/headers';
import { notFound } from 'next/navigation';
import { dbConnector } from '@/lib/db/connector';
import { formatBytes } from '@/lib/docs/storage';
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
  const isSenderPreview = isPreviewFlag;

  let viewId: string | null = null;
  if (!isSenderPreview && !isPrefetch) {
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
