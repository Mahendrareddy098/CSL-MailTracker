import crypto from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { requireApiUser, isAuthResponse } from '@/lib/auth/api-auth';
import { dbConnector } from '@/lib/db/connector';
import {
  documentStorageService,
  MAX_DOCUMENT_RETENTION_DAYS,
  sanitizeDocumentFilename,
  saveDocumentBytes,
} from '@/lib/docs/storage';

export const dynamic = 'force-dynamic';

const MAX_DOCUMENT_BYTES = 15 * 1024 * 1024;

export async function POST(request: NextRequest) {
  try {
    const auth = await requireApiUser(request);
    if (isAuthResponse(auth)) return auth;

    const body = await request.json().catch(() => ({}));
    const rawFilename = typeof body.filename === 'string' ? body.filename : '';
    const rawContentType = typeof body.contentType === 'string' ? body.contentType : 'application/octet-stream';
    const rawBase64 = typeof body.contentBase64 === 'string' ? body.contentBase64.trim() : '';

    if (!rawFilename || !rawBase64) {
      return NextResponse.json({ error: 'Missing filename or file content' }, { status: 400 });
    }

    const bytes = Buffer.from(rawBase64, 'base64');
    if (bytes.length === 0) {
      return NextResponse.json({ error: 'Uploaded file is empty' }, { status: 400 });
    }
    if (bytes.length > MAX_DOCUMENT_BYTES) {
      return NextResponse.json({ error: 'Document exceeds 15 MB limit' }, { status: 413 });
    }

    const id = `doc_${crypto.randomBytes(10).toString('base64url')}`;
    const filename = sanitizeDocumentFilename(rawFilename);
    const contentType = rawContentType.replace(/[\r\n]+/g, '').trim().slice(0, 120) || 'application/octet-stream';
    const storagePath = await saveDocumentBytes(id, bytes);

    const doc = await dbConnector.createDocument({
      id,
      userId: auth.id,
      filename,
      contentType,
      sizeBytes: bytes.length,
      storagePath,
    });

    console.log('[API] POST /api/documents <- Stored tracked document:', doc.id, filename, doc.sizeBytes);

    return NextResponse.json(
      {
        id: doc.id,
        filename: doc.filename,
        contentType: doc.contentType,
        sizeBytes: doc.sizeBytes,
        retentionDays: MAX_DOCUMENT_RETENTION_DAYS,
        expiresAt: documentStorageService.getExpiresAt(doc.createdAt).toISOString(),
      },
      { status: 201 },
    );
  } catch (err) {
    console.error('[API] POST /api/documents <- Error:', err);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
