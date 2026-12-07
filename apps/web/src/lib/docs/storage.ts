import fs from 'node:fs/promises';
import path from 'node:path';

const STORAGE_DIR = path.join(process.cwd(), '.csl-documents');

function assertSafeDocId(docId: string): string {
  const clean = docId.trim();
  if (!/^[a-zA-Z0-9_-]{4,64}$/.test(clean)) {
    throw new Error('Invalid document identifier');
  }
  return clean;
}

export function sanitizeDocumentFilename(raw: string): string {
  const cleaned = raw
    .replace(/[\r\n"\\/]+/g, '_')
    .replace(/\.{2,}/g, '.')
    .trim()
    .slice(0, 180);
  return cleaned || 'document';
}

export async function saveDocumentBytes(docId: string, bytes: Buffer): Promise<string> {
  const safeId = assertSafeDocId(docId);
  await fs.mkdir(STORAGE_DIR, { recursive: true });
  const filePath = path.join(STORAGE_DIR, safeId);
  await fs.writeFile(filePath, bytes);
  return filePath;
}

export async function readDocumentBytes(storagePath: string, docId: string): Promise<Buffer> {
  const safeId = assertSafeDocId(docId);
  const resolvedBase = path.resolve(STORAGE_DIR);
  const resolvedTarget = path.resolve(storagePath || path.join(STORAGE_DIR, safeId));
  if (!resolvedTarget.startsWith(resolvedBase)) {
    throw new Error('Invalid document storage path');
  }
  return fs.readFile(resolvedTarget);
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1).replace(/\.0$/, '')} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1).replace(/\.0$/, '')} MB`;
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function buildTrackedDocumentCardHtml(params: {
  filename: string;
  sizeBytes: number;
  url: string;
}): string {
  const safeName = escapeHtml(params.filename);
  const sizeLabel = escapeHtml(formatBytes(params.sizeBytes));
  const safeUrl = escapeHtml(params.url);
  return `<div style="margin:10px 0 6px 0;"><a href="${safeUrl}" target="_blank" rel="noopener noreferrer" style="display:inline-block;padding:10px 14px;border:1px solid #dadce0;border-radius:8px;background:#f8f9fa;color:#1a73e8;text-decoration:none;font-family:Roboto,Arial,sans-serif;font-size:13px;font-weight:500;">&#128196; ${safeName} <span style="color:#5f6368;font-weight:400;font-size:12px;">(${sizeLabel} &middot; View document)</span></a></div>`;
}

/**
 * Inserts rendered tracked document cards right before the Gmail signature
 * block (if present), or appends them at the end of the compose body HTML.
 */
export function insertDocumentCardsBeforeSignature(html: string, cardsHtml: string): string {
  if (!cardsHtml) return html;
  const sigMatch = html.match(
    /(<span\b[^>]*class="[^"]*gmail_signature_prefix[^"]*"|<div\b[^>]*class="[^"]*gmail_signature[^"]*"|<div\b[^>]*data-smartmail="gmail_signature")/i,
  );
  if (sigMatch && typeof sigMatch.index === 'number') {
    const idx = sigMatch.index;
    return `${html.slice(0, idx)}${cardsHtml}${html.slice(idx)}`;
  }
  return `${html}${cardsHtml}`;
}
