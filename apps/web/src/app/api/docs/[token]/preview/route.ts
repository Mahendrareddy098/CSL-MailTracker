import { NextRequest, NextResponse } from 'next/server';
import { dbConnector } from '@/lib/db/connector';
import { deleteDocumentFile, documentStorageService, readDocumentBytes } from '@/lib/docs/storage';
import { renderDocumentPreview } from '@/lib/docs/preview';

export const dynamic = 'force-dynamic';

export async function GET(
  _request: NextRequest,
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

    const bytes = await readDocumentBytes(link.document.storagePath, link.document.id);
    const preview = await renderDocumentPreview(
      bytes,
      link.document.filename,
      link.document.contentType,
    );

    return NextResponse.json(preview, {
      status: 200,
      headers: {
        'Cache-Control': 'private, no-store',
      },
    });
  } catch (err) {
    console.error('[API] GET /api/docs/[token]/preview <- Error:', err);
    return NextResponse.json({ error: 'Could not render preview' }, { status: 500 });
  }
}
