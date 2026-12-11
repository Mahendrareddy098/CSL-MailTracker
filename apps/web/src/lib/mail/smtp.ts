import crypto from 'node:crypto';
import nodemailer, { type Transporter } from 'nodemailer';
import { decryptSecret } from '../auth/crypto';
import { appendTrackingPreferenceFooter } from '../tracking/preferences';

export type GmailTransportOptions = {
  pool?: boolean;
  maxConnections?: number;
  socketTimeoutMs?: number;
};

export type SmtpAttachment = {
  filename: string;
  content: Buffer;
  contentType?: string;
};

export type PersonalizedSmtpParams = {
  from: string;
  fromName?: string | null;
  envelopeRecipient: string;
  to: string[];
  cc: string[];
  subject: string;
  html: string;
  publicHost: string;
  trackingId: string;
  attachments?: SmtpAttachment[];
  disableTracking?: boolean;
  preferenceFooterUrl?: string | null;
};

export type CleanSentArchiveParams = {
  emailId: string;
  from: string;
  fromName?: string | null;
  to: string[];
  cc: string[];
  bcc: string[];
  subject: string;
  html: string;
  attachments?: SmtpAttachment[];
};

const LEADING_GAP_RE = /^(?:\s|&nbsp;|&#160;|<br\b[^>]*\/?>)+/i;
const EMPTY_WRAPPER_RE = /^<(div|p|span|font|b|i|u|strong|em)\b[^>]*>(?:\s|&nbsp;|&#160;|<br\b[^>]*\/?>)*<\/\1>/i;
const SINGLE_OPEN_WRAPPER_RE = /^<(div|p|span|font|b|i|u|strong|em)\b[^>]*>/i;

/**
 * Encapsulates Gmail SMTP transport pooling, HTML normalization, link/pixel injection,
 * multipart plain-text rendering, and Sent-folder archive MIME serialization.
 */
export class SmtpMailService {
  private readonly transporterPoolCache = new Map<string, Transporter>();

  createGmailTransporter(
    smtpUser: string,
    appPassword: string,
    options: GmailTransportOptions = {},
  ) {
    return nodemailer.createTransport({
      host: 'smtp.gmail.com',
      port: 465,
      secure: true,
      connectionTimeout: 15_000,
      greetingTimeout: 15_000,
      socketTimeout: options.socketTimeoutMs ?? 120_000,
      ...(options.pool
        ? {
            pool: true,
            maxConnections: options.maxConnections ?? 1,
            maxMessages: 50,
          }
        : {}),
      auth: {
        user: smtpUser,
        pass: appPassword,
      },
    });
  }

  createUserTransporter(
    smtpUser: string,
    smtpPassEnc: string,
    options: GmailTransportOptions = {},
  ) {
    const pass = decryptSecret(smtpPassEnc);
    return this.createGmailTransporter(smtpUser, pass, options);
  }

  getCachedUserTransporter(smtpUser: string, smtpPassEnc: string) {
    const keyHash = crypto.createHash('sha256').update(smtpPassEnc).digest('hex').slice(0, 16);
    const cacheKey = `${smtpUser}::${keyHash}`;
    const existing = this.transporterPoolCache.get(cacheKey);
    if (existing) {
      return existing;
    }

    for (const [oldKey, oldTransport] of this.transporterPoolCache) {
      if (oldKey.startsWith(`${smtpUser}::`)) {
        oldTransport.close();
        this.transporterPoolCache.delete(oldKey);
      }
    }

    const transport = this.createUserTransporter(smtpUser, smtpPassEnc, { pool: true });
    this.transporterPoolCache.set(cacheKey, transport);
    return transport;
  }

  summarizeLeadingStructure(html: string, maxLen = 220): string {
    return html
      .slice(0, maxLen)
      .replace(/>([^<]+)</g, (_m, txt: string) => `>${txt.replace(/[A-Za-z0-9]/g, 'x')}<`)
      .replace(/^([^<]+)/, (_m, txt: string) => txt.replace(/[A-Za-z0-9]/g, 'x'));
  }

  linkifyPlainTextUrls(html: string): string {
    const parts = html.split(/(<a\b[^>]*>[\s\S]*?<\/a>|<[^>]+>)/gi);
    for (let i = 0; i < parts.length; i += 2) {
      const segment = parts[i];
      if (!segment || !/https?:\/\//i.test(segment)) continue;
      parts[i] = segment.replace(/https?:\/\/[^\s<>"')]+/gi, (raw) => {
        const clean = raw.replace(/[.,;:!?]+$/, '');
        const trailing = raw.slice(clean.length);
        if (!clean) return raw;
        return `<a href="${clean}">${clean}</a>${trailing}`;
      });
    }
    return parts.join('');
  }

  rewriteLinksForRecipient(html: string, host: string, trackingId: string): string {
    const cleanHost = host.replace(/\/+$/, '');
    const linkedHtml = this.linkifyPlainTextUrls(html);
    return linkedHtml.replace(
      /(<a\b[^>]*?\bhref\s*=\s*)(["'])([^"']+)\2([^>]*>)/gi,
      (full, prefix: string, quote: string, href: string, suffix: string) => {
        const trimmed = href.trim();
        if (!trimmed || trimmed.startsWith('mailto:') || trimmed.startsWith('#')) {
          return full;
        }
        if (
          trimmed.includes('/api/track/click/') ||
          trimmed.startsWith(`${cleanHost}/d/`) ||
          trimmed.includes('/tracking-preferences')
        ) {
          return full;
        }
        try {
          const parsed = new URL(trimmed);
          if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
            return full;
          }
          const trackedUrl = `${cleanHost}/api/track/click/${trackingId}?url=${encodeURIComponent(trimmed)}`;
          const cleanSuffix = suffix.replace(/\s+data-saferedirecturl\s*=\s*(["'])[^"']*\1/gi, '');
          return `${prefix}${quote}${trackedUrl}${quote}${cleanSuffix}`;
        } catch {
          return full;
        }
      },
    );
  }

  appendPixel(html: string, host: string, trackingId: string): string {
    const cleanHost = host.replace(/\/+$/, '');
    const pixel = `<img src="${cleanHost}/api/track/${trackingId}.gif" width="1" height="1" alt="" style="display:block;width:1px;height:1px;border:0;outline:none;" />`;
    return `${html}${pixel}`;
  }

  private sanitizeHeaderValue(value: string): string {
    return value.replace(/[\r\n]+/g, ' ').trim();
  }

  private stripLeadingIndentBlockquotes(html: string): string {
    let out = html;
    let guard = 0;
    while (guard < 5) {
      guard += 1;
      const openMatch = out.match(/^<blockquote\b([^>]*)>/i);
      if (!openMatch) break;
      const attrs = openMatch[1] || '';
      if (/gmail_quote/i.test(attrs) || !/border\s*:\s*none/i.test(attrs)) {
        break;
      }

      const tokenRe = /<\/?blockquote\b[^>]*>/gi;
      tokenRe.lastIndex = openMatch[0].length;
      let depth = 1;
      let closeStart = -1;
      let closeEnd = -1;
      let tok: RegExpExecArray | null;
      while ((tok = tokenRe.exec(out)) !== null) {
        if (tok[0].startsWith('</')) {
          depth -= 1;
          if (depth === 0) {
            closeStart = tok.index;
            closeEnd = tok.index + tok[0].length;
            break;
          }
        } else {
          depth += 1;
        }
      }
      if (closeStart === -1) break;
      out = `${out.slice(openMatch[0].length, closeStart)}${out.slice(closeEnd)}`;
    }
    return out;
  }

  normalizeBodyHtml(html: string): string {
    let cleaned = this.stripLeadingIndentBlockquotes(html);
    let changed = true;
    let guard = 0;

    while (changed && guard < 40) {
      changed = false;
      guard += 1;

      const unwrapped = this.stripLeadingIndentBlockquotes(cleaned);
      if (unwrapped !== cleaned) {
        cleaned = unwrapped;
        changed = true;
        continue;
      }

      const strippedTop = cleaned.replace(LEADING_GAP_RE, '').replace(EMPTY_WRAPPER_RE, '');
      if (strippedTop !== cleaned) {
        cleaned = strippedTop;
        changed = true;
        continue;
      }

      const openTags: { name: string; start: number; end: number }[] = [];
      let cursor = 0;
      while (cursor < cleaned.length) {
        const sub = cleaned.slice(cursor);
        const m = sub.match(SINGLE_OPEN_WRAPPER_RE);
        if (!m) break;
        openTags.push({ name: m[1].toLowerCase(), start: cursor, end: cursor + m[0].length });
        cursor += m[0].length;
      }

      if (openTags.length > 0) {
        const rest = cleaned.slice(cursor);
        const trimmedRest = rest.replace(LEADING_GAP_RE, '').replace(EMPTY_WRAPPER_RE, '');
        if (trimmedRest !== rest) {
          cleaned = cleaned.slice(0, cursor) + trimmedRest;
          changed = true;
          continue;
        }

        const lastOpen = openTags[openTags.length - 1];
        const closeMatch = rest.match(new RegExp(`^<\\/${lastOpen.name}>`, 'i'));
        if (closeMatch) {
          cleaned = cleaned.slice(0, lastOpen.start) + rest.slice(closeMatch[0].length);
          changed = true;
        }
      }
    }

    return cleaned;
  }

  htmlToPlainText(html: string): string {
    return html
      .replace(/<img\b[^>]*>/gi, '')
      .replace(/<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi, (_m, href: string, text: string) => {
        const label = text.replace(/<[^>]+>/g, '').trim();
        return label && label !== href ? `${label} (${href})` : href;
      })
      .replace(/<\s*br\s*\/?>/gi, '\n')
      .replace(/<\/(p|div|li|tr|h[1-6]|blockquote)>/gi, '\n')
      .replace(/<[^>]+>/g, '')
      .replace(/&nbsp;|&#160;/gi, ' ')
      .replace(/&amp;/gi, '&')
      .replace(/&lt;/gi, '<')
      .replace(/&gt;/gi, '>')
      .replace(/&quot;/gi, '"')
      .replace(/&#39;/g, "'")
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  }

  buildPersonalizedMail(params: PersonalizedSmtpParams) {
    const safeFrom = this.sanitizeHeaderValue(params.from);
    const safeFromName = params.fromName ? this.sanitizeHeaderValue(params.fromName) : '';
    const safeEnvelopeRecipient = this.sanitizeHeaderValue(params.envelopeRecipient);
    const safeTo = params.to.map((v) => this.sanitizeHeaderValue(v)).filter(Boolean);
    const safeCc = params.cc.map((v) => this.sanitizeHeaderValue(v)).filter(Boolean);
    const safeSubject = this.sanitizeHeaderValue(params.subject);

    const normalizedHtml = this.normalizeBodyHtml(params.html);
    const bodyWithPref = params.preferenceFooterUrl
      ? appendTrackingPreferenceFooter(normalizedHtml, params.preferenceFooterUrl)
      : normalizedHtml;
    const finalHtml = params.disableTracking
      ? bodyWithPref
      : this.appendPixel(
          this.rewriteLinksForRecipient(bodyWithPref, params.publicHost, params.trackingId),
          params.publicHost,
          params.trackingId,
        );
    const msgDomain = safeFrom.includes('@') ? safeFrom.split('@')[1] : 'localhost';
    const messageId = `<csl-${this.sanitizeHeaderValue(params.trackingId)}-${crypto.randomUUID().slice(0, 8)}@${msgDomain}>`;
    const plainText = this.htmlToPlainText(finalHtml);

    return {
      messageId,
      from: safeFromName ? { name: safeFromName, address: safeFrom } : safeFrom,
      to: safeTo.length > 0 ? safeTo : (safeCc.length === 0 ? [safeFrom] : undefined),
      cc: safeCc.length > 0 ? safeCc : undefined,
      subject: safeSubject,
      text: plainText,
      html: finalHtml,
      ...(params.attachments && params.attachments.length > 0
        ? {
            attachments: params.attachments.map((att) => ({
              filename: att.filename,
              content: att.content,
              contentType: att.contentType || 'application/octet-stream',
            })),
          }
        : {}),
      envelope: {
        from: safeFrom,
        to: [safeEnvelopeRecipient],
      },
    };
  }

  async buildCleanSentArchiveRawMime(
    params: CleanSentArchiveParams,
  ): Promise<{ messageId: string; rawMime: Buffer }> {
    const safeFrom = this.sanitizeHeaderValue(params.from);
    const safeFromName = params.fromName ? this.sanitizeHeaderValue(params.fromName) : '';
    const safeTo = params.to.map((v) => this.sanitizeHeaderValue(v)).filter(Boolean);
    const safeCc = params.cc.map((v) => this.sanitizeHeaderValue(v)).filter(Boolean);
    const safeBcc = params.bcc.map((v) => this.sanitizeHeaderValue(v)).filter(Boolean);
    const safeSubject = this.sanitizeHeaderValue(params.subject);
    const msgDomain = safeFrom.includes('@') ? safeFrom.split('@')[1] : 'localhost';
    const messageId = `<csl-sent-${this.sanitizeHeaderValue(params.emailId)}@${msgDomain}>`;

    const composer = nodemailer.createTransport({
      streamTransport: true,
      newline: 'windows',
      buffer: true,
    });

    const info = await composer.sendMail({
      messageId,
      from: safeFromName ? { name: safeFromName, address: safeFrom } : safeFrom,
      to: safeTo.length > 0 ? safeTo : (safeCc.length === 0 ? [safeFrom] : undefined),
      cc: safeCc.length > 0 ? safeCc : undefined,
      bcc: safeBcc.length > 0 ? safeBcc : undefined,
      subject: safeSubject,
      html: this.normalizeBodyHtml(params.html),
      ...(params.attachments && params.attachments.length > 0
        ? {
            attachments: params.attachments.map((att) => ({
              filename: att.filename,
              content: att.content,
              contentType: att.contentType || 'application/octet-stream',
            })),
          }
        : {}),
    });

    const rawMime = Buffer.isBuffer(info.message)
      ? info.message
      : Buffer.from(String(info.message || ''), 'utf8');

    return { messageId, rawMime };
  }
}

export const smtpMailService = new SmtpMailService();

export const createGmailTransporter = (
  smtpUser: string,
  appPassword: string,
  options?: GmailTransportOptions,
) => smtpMailService.createGmailTransporter(smtpUser, appPassword, options);

export const createUserTransporter = (
  smtpUser: string,
  smtpPassEnc: string,
  options?: GmailTransportOptions,
) => smtpMailService.createUserTransporter(smtpUser, smtpPassEnc, options);

export const getCachedUserTransporter = (smtpUser: string, smtpPassEnc: string) =>
  smtpMailService.getCachedUserTransporter(smtpUser, smtpPassEnc);

export const summarizeHtmlLeadingStructure = (html: string, maxLen?: number) =>
  smtpMailService.summarizeLeadingStructure(html, maxLen);

export const linkifyPlainTextUrls = (html: string) =>
  smtpMailService.linkifyPlainTextUrls(html);

export const rewriteHtmlLinksForRecipient = (html: string, host: string, trackingId: string) =>
  smtpMailService.rewriteLinksForRecipient(html, host, trackingId);

export const appendTrackingPixel = (html: string, host: string, trackingId: string) =>
  smtpMailService.appendPixel(html, host, trackingId);

export const normalizeEmailBodyHtml = (html: string) =>
  smtpMailService.normalizeBodyHtml(html);

export const buildPersonalizedSmtpMail = (params: PersonalizedSmtpParams) =>
  smtpMailService.buildPersonalizedMail(params);

export const buildCleanSentArchiveRawMime = (params: CleanSentArchiveParams) =>
  smtpMailService.buildCleanSentArchiveRawMime(params);
