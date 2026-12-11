import fs from 'node:fs/promises';
import path from 'node:path';

export const MAX_DOCUMENT_RETENTION_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;

function resolveRetentionDays(): number {
  const raw = Number(process.env.DOCUMENT_RETENTION_DAYS);
  if (!Number.isFinite(raw) || raw <= 0) return MAX_DOCUMENT_RETENTION_DAYS;
  return Math.min(MAX_DOCUMENT_RETENTION_DAYS, Math.max(1, Math.floor(raw)));
}

export type RecipientDocumentLinkInput = {
  documentId: string;
  filename: string;
  sizeBytes: number;
  linkId: string;
};

/**
 * Encapsulates tracked document disk persistence, 30-day max retention checks,
 * HTML card rendering, and link rewriting helpers.
 */
export class DocumentStorageService {
  private readonly storageDir: string;
  private readonly retentionDays: number;

  constructor(
    storageDir: string = process.env.DOCS_STORAGE_DIR || path.join(process.cwd(), '.csl-documents'),
    retentionDays: number = resolveRetentionDays(),
  ) {
    this.storageDir = path.resolve(storageDir);
    this.retentionDays = Math.min(MAX_DOCUMENT_RETENTION_DAYS, Math.max(1, retentionDays));
  }

  getRetentionDays(): number {
    return this.retentionDays;
  }

  getCutoffDate(now: Date = new Date()): Date {
    return new Date(now.getTime() - this.retentionDays * DAY_MS);
  }

  getExpiresAt(createdAt: Date): Date {
    return new Date(createdAt.getTime() + this.retentionDays * DAY_MS);
  }

  isExpired(createdAt: Date, now: Date = new Date()): boolean {
    return now.getTime() - createdAt.getTime() >= this.retentionDays * DAY_MS;
  }

  assertSafeDocId(docId: string): string {
    const clean = docId.trim();
    if (!/^[a-zA-Z0-9_-]{4,64}$/.test(clean)) {
      throw new Error('Invalid document identifier');
    }
    return clean;
  }

  sanitizeFilename(raw: string): string {
    const cleaned = raw
      .replace(/[\r\n"\\/]+/g, '_')
      .replace(/\.{2,}/g, '.')
      .trim()
      .slice(0, 180);
    return cleaned || 'document';
  }

  private resolveSafePath(storagePath: string, docId: string): string {
    const safeId = this.assertSafeDocId(docId);
    const resolvedTarget = path.resolve(storagePath || path.join(this.storageDir, safeId));
    if (!resolvedTarget.startsWith(this.storageDir)) {
      throw new Error('Invalid document storage path');
    }
    return resolvedTarget;
  }

  async saveBytes(docId: string, bytes: Buffer): Promise<string> {
    const safeId = this.assertSafeDocId(docId);
    await fs.mkdir(this.storageDir, { recursive: true });
    const filePath = path.join(this.storageDir, safeId);
    await fs.writeFile(filePath, bytes);
    return filePath;
  }

  async readBytes(storagePath: string, docId: string): Promise<Buffer> {
    const target = this.resolveSafePath(storagePath, docId);
    return fs.readFile(target);
  }

  async deleteFile(storagePath: string, docId: string): Promise<void> {
    try {
      const target = this.resolveSafePath(storagePath, docId);
      await fs.unlink(target);
    } catch (err) {
      const code = (err as NodeJS.ErrnoException)?.code;
      if (code !== 'ENOENT') {
        console.warn('[Docs] Failed removing expired file:', docId, err);
      }
    }
  }

  formatBytes(bytes: number): string {
    if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1).replace(/\.0$/, '')} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(1).replace(/\.0$/, '')} MB`;
  }

  private escapeHtml(text: string): string {
    return text
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  buildTrackedCardHtml(params: {
    filename: string;
    sizeBytes: number;
    url: string;
  }): string {
    const safeName = this.escapeHtml(params.filename);
    const sizeLabel = this.escapeHtml(this.formatBytes(params.sizeBytes));
    const safeUrl = this.escapeHtml(params.url);
    return `<div style="margin:10px 0 6px 0;"><a href="${safeUrl}" target="_blank" rel="noopener noreferrer" style="display:inline-block;padding:10px 14px;border:1px solid #dadce0;border-radius:8px;background:#f8f9fa;color:#1a73e8;text-decoration:none;font-family:Roboto,Arial,sans-serif;font-size:13px;font-weight:500;">&#128196; ${safeName} <span style="color:#5f6368;font-weight:400;font-size:12px;">(${sizeLabel} &middot; View document)</span></a></div>`;
  }

  insertCardsBeforeSignature(html: string, cardsHtml: string): string {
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

  applyTrackedLinksToHtml(
    html: string,
    links: RecipientDocumentLinkInput[],
    publicHost: string,
    options?: { querySuffix?: string },
  ): string {
    if (links.length === 0) return html;
    const cleanHost = publicHost.replace(/\/+$/, '');
    const querySuffix = options?.querySuffix ?? '';
    let out = html;
    const unplacedCards: string[] = [];

    for (const link of links) {
      const targetUrl = `${cleanHost}/d/${link.linkId}${querySuffix}`;
      const cardHtml = this.buildTrackedCardHtml({
        filename: link.filename,
        sizeBytes: link.sizeBytes,
        url: targetUrl,
      });
      const escapedDocId = link.documentId.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const cardContainerRe = new RegExp(
        `<div\\b[^>]*data-csl-doc-id=["']${escapedDocId}["'][^>]*>(?:(?!<\\/div>)[\\s\\S])*?<\\/div>`,
        'gi',
      );
      if (cardContainerRe.test(out)) {
        out = out.replace(cardContainerRe, cardHtml);
        continue;
      }

      const pendingAnchorHrefRe = new RegExp(
        `(<a\\b[^>]*?\\bhref\\s*=\\s*)(["'])([^"']*\\/d\\/${escapedDocId}(?:\\?[^"']*)?)\\2`,
        'gi',
      );
      if (pendingAnchorHrefRe.test(out)) {
        out = out.replace(pendingAnchorHrefRe, `$1$2${targetUrl}$2`);
        continue;
      }

      unplacedCards.push(cardHtml);
    }

    if (unplacedCards.length > 0) {
      out = this.insertCardsBeforeSignature(out, unplacedCards.join(''));
    }
    return out;
  }
}

export const documentStorageService = new DocumentStorageService();

export const sanitizeDocumentFilename = (raw: string) =>
  documentStorageService.sanitizeFilename(raw);
export const saveDocumentBytes = (docId: string, bytes: Buffer) =>
  documentStorageService.saveBytes(docId, bytes);
export const readDocumentBytes = (storagePath: string, docId: string) =>
  documentStorageService.readBytes(storagePath, docId);
export const deleteDocumentFile = (storagePath: string, docId: string) =>
  documentStorageService.deleteFile(storagePath, docId);
export const formatBytes = (bytes: number) =>
  documentStorageService.formatBytes(bytes);
export const buildTrackedDocumentCardHtml = (params: {
  filename: string;
  sizeBytes: number;
  url: string;
}) => documentStorageService.buildTrackedCardHtml(params);
export const insertDocumentCardsBeforeSignature = (html: string, cardsHtml: string) =>
  documentStorageService.insertCardsBeforeSignature(html, cardsHtml);
export const applyTrackedDocumentLinksToHtml = (
  html: string,
  links: RecipientDocumentLinkInput[],
  publicHost: string,
  options?: { querySuffix?: string },
) => documentStorageService.applyTrackedLinksToHtml(html, links, publicHost, options);
