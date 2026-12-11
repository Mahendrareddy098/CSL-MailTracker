import { NextRequest, NextResponse } from 'next/server';
import { dbConnector } from '@/lib/db/connector';
import { deleteDocumentFile, documentStorageService, readDocumentBytes } from '@/lib/docs/storage';
import { getViewDetails, isProxyUserAgent } from '@/lib/tracking/view-details';
import { isGoogleScannerIp } from '@/lib/ua-parser';

export const dynamic = 'force-dynamic';

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ token: string }> },
) {
  try {
    const { token } = await params;
    const link = await dbConnector.getDocumentLinkByToken(token);
    if (!link || !link.document) {
      return NextResponse.json({ error: 'Document not found' }, { status: 404 });
    }
    if (documentStorageService.isExpired(link.document.createdAt)) {
      await Promise.all([
        deleteDocumentFile(link.document.storagePath, link.document.id),
        dbConnector.deleteDocumentById(link.document.id),
      ]).catch(() => {});
      return NextResponse.json(
        { error: 'This document has expired (30-day retention limit reached).' },
        { status: 410 },
      );
    }

    const download = request.nextUrl.searchParams.get('download') === '1';
    const isSenderPreview = request.nextUrl.searchParams.get('preview') === '1';
    const viewId = request.nextUrl.searchParams.get('viewId');
    const rawIp =
      request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
      request.headers.get('x-real-ip') ||
      undefined;
    const ua = request.headers.get('user-agent') || 'unknown';
    const isPrefetch = isProxyUserAgent(ua) || isGoogleScannerIp(rawIp);
    const isTrackingDisabled =
      link.trackingDisabled || link.recipient?.trackingStatus === 'OPT_OUT';

    if (download && !isSenderPreview && !isPrefetch && !isTrackingDisabled) {
      const details = getViewDetails(ua);
      await dbConnector
        .markDocumentDownloaded({
          linkId: link.id,
          documentId: link.document.id,
          recipientId: link.recipientId,
          viewId,
          ipAddress: rawIp,
          userAgent: ua,
          ...details,
        })
        .catch((err) => console.warn('[API] markDocumentDownloaded error:', err));
    }

    const bytes = await readDocumentBytes(link.document.storagePath, link.document.id);
    const safeFilename = link.document.filename.replace(/["\r\n]/g, '_');
    const disposition = download ? `attachment; filename="${safeFilename}"` : `inline; filename="${safeFilename}"`;

    return new NextResponse(new Uint8Array(bytes), {
      status: 200,
      headers: {
        'Content-Type': link.document.contentType || 'application/octet-stream',
        'Content-Disposition': disposition,
        'Content-Length': String(bytes.length),
        'Cache-Control': 'private, no-store',
        'X-Content-Type-Options': 'nosniff',
        'X-Frame-Options': 'SAMEORIGIN',
        'Content-Security-Policy': "frame-ancestors 'self'",
      },
    });
  } catch (err) {
    console.error('[API] GET /api/docs/[token]/file <- Error:', err);
    return NextResponse.json({ error: 'Could not read document' }, { status: 500 });
  }
}
