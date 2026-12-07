import crypto from 'node:crypto';
import nodemailer from 'nodemailer';
import { decryptSecret } from '../auth/crypto';

export type GmailTransportOptions = {
  pool?: boolean;
  maxConnections?: number;
  socketTimeoutMs?: number;
};

export function createGmailTransporter(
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

export function createUserTransporter(
  smtpUser: string,
  smtpPassEnc: string,
  options: GmailTransportOptions = {},
) {
  const pass = decryptSecret(smtpPassEnc);
  return createGmailTransporter(smtpUser, pass, options);
}

const transporterPoolCache = new Map<string, ReturnType<typeof createUserTransporter>>();

export function getCachedUserTransporter(smtpUser: string, smtpPassEnc: string) {
  const keyHash = crypto.createHash('sha256').update(smtpPassEnc).digest('hex').slice(0, 16);
  const cacheKey = `${smtpUser}::${keyHash}`;
  const existing = transporterPoolCache.get(cacheKey);
  if (existing) {
    return existing;
  }

  for (const [oldKey, oldTransport] of transporterPoolCache) {
    if (oldKey.startsWith(`${smtpUser}::`)) {
      oldTransport.close();
      transporterPoolCache.delete(oldKey);
    }
  }

  const transport = createUserTransporter(smtpUser, smtpPassEnc, { pool: true });
  transporterPoolCache.set(cacheKey, transport);
  return transport;
}

/**
 * Returns a redacted structural preview of the start of compose HTML (replacing
 * text characters with 'x') so leading layout tags/entities can be diagnosed safely.
 */
export function summarizeHtmlLeadingStructure(html: string, maxLen = 220): string {
  return html
    .slice(0, maxLen)
    .replace(/>([^<]+)</g, (_m, txt: string) => `>${txt.replace(/[A-Za-z0-9]/g, 'x')}<`)
    .replace(/^([^<]+)/, (_m, txt: string) => txt.replace(/[A-Za-z0-9]/g, 'x'));
}

/**
 * Wraps bare plain-text HTTP/HTTPS URLs outside HTML tags and existing <a> elements
 * into real <a> anchors so directly-pasted links are tracked even if the sender did
 * not press Space/Enter before clicking Send.
 */
export function linkifyPlainTextUrls(html: string): string {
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

/**
 * Rewrites absolute HTTP/HTTPS `<a href="...">` links inside HTML for a specific
 * recipient tracking token, preserving `mailto:`, `#`, hosted `/d/` doc links, and
 * already-rewritten URLs.
 */
export function rewriteHtmlLinksForRecipient(html: string, host: string, trackingId: string): string {
  const cleanHost = host.replace(/\/+$/, '');
  const linkedHtml = linkifyPlainTextUrls(html);
  return linkedHtml.replace(
    /(<a\b[^>]*?\bhref\s*=\s*)(["'])([^"']+)\2([^>]*>)/gi,
    (full, prefix: string, quote: string, href: string, suffix: string) => {
      const trimmed = href.trim();
      if (!trimmed || trimmed.startsWith('mailto:') || trimmed.startsWith('#')) {
        return full;
      }
      if (trimmed.includes('/api/track/click/') || trimmed.startsWith(`${cleanHost}/d/`)) {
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

export function appendTrackingPixel(html: string, host: string, trackingId: string): string {
  const cleanHost = host.replace(/\/+$/, '');
  const pixel = `<img src="${cleanHost}/api/track/${trackingId}.gif" width="1" height="1" alt="" style="position:absolute;width:1px;height:1px;overflow:hidden;opacity:0.01;pointer-events:none;" />`;
  return `${html}${pixel}`;
}

function sanitizeHeaderValue(value: string): string {
  return value.replace(/[\r\n]+/g, ' ').trim();
}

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
};

const LEADING_GAP_RE = /^(?:\s|&nbsp;|&#160;|<br\b[^>]*\/?>)+/i;
const EMPTY_WRAPPER_RE = /^<(div|p|span|font|b|i|u|strong|em)\b[^>]*>(?:\s|&nbsp;|&#160;|<br\b[^>]*\/?>)*<\/\1>/i;
const SINGLE_OPEN_WRAPPER_RE = /^<(div|p|span|font|b|i|u|strong|em)\b[^>]*>/i;

function stripLeadingIndentBlockquotes(html: string): string {
  let out = html;
  let guard = 0;
  while (guard < 5) {
    guard += 1;
    const openMatch = out.match(/^<blockquote\b([^>]*)>/i);
    if (!openMatch) break;
    const attrs = openMatch[1] || '';
    // Only unwrap Gmail editor's borderless indent blockquote (`margin: 0 0 0 40px; border: none`),
    // never real reply quotes (`gmail_quote` or `border-left`).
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

/**
 * Strips accidental empty leading <br>, &nbsp;, nested empty wrapper lines,
 * and accidental borderless leading indent blockquotes from Gmail compose HTML
 * while leaving message body, real reply quotes, and signatures untouched.
 */
export function normalizeEmailBodyHtml(html: string): string {
  let cleaned = stripLeadingIndentBlockquotes(html);
  let changed = true;
  let guard = 0;

  while (changed && guard < 40) {
    changed = false;
    guard += 1;

    const unwrapped = stripLeadingIndentBlockquotes(cleaned);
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

    // Walk inside leading wrapper open tags (e.g. <div dir="ltr"><div><br></div>...)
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

/**
 * Builds per-recipient Nodemailer options:
 * - Preserves full original To / Cc headers so Reply All works normally
 * - Never includes Bcc addresses in any visible MIME header
 * - Restricts SMTP RCPT TO (`envelope.to`) to a single recipient
 * - Embeds that recipient's unique tracking pixel and rewritten links
 */
export function buildPersonalizedSmtpMail(params: PersonalizedSmtpParams) {
  const safeFrom = sanitizeHeaderValue(params.from);
  const safeFromName = params.fromName ? sanitizeHeaderValue(params.fromName) : '';
  const safeEnvelopeRecipient = sanitizeHeaderValue(params.envelopeRecipient);
  const safeTo = params.to.map(sanitizeHeaderValue).filter(Boolean);
  const safeCc = params.cc.map(sanitizeHeaderValue).filter(Boolean);
  const safeSubject = sanitizeHeaderValue(params.subject);

  const normalizedHtml = normalizeEmailBodyHtml(params.html);
  const rewritten = rewriteHtmlLinksForRecipient(normalizedHtml, params.publicHost, params.trackingId);
  const trackedHtml = appendTrackingPixel(rewritten, params.publicHost, params.trackingId);
  const msgDomain = safeFrom.includes('@') ? safeFrom.split('@')[1] : 'localhost';
  const messageId = `<csl-${sanitizeHeaderValue(params.trackingId)}-${crypto.randomUUID().slice(0, 8)}@${msgDomain}>`;

  return {
    messageId,
    from: safeFromName ? { name: safeFromName, address: safeFrom } : safeFrom,
    to: safeTo.length > 0 ? safeTo : (safeCc.length === 0 ? [safeFrom] : undefined),
    cc: safeCc.length > 0 ? safeCc : undefined,
    subject: safeSubject,
    html: trackedHtml,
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
