import { decryptSecret } from '@/lib/auth/crypto';
import { getGoogleOAuthConfig } from '@/lib/auth/google';

export const GMAIL_SEND_SCOPE = 'https://www.googleapis.com/auth/gmail.send';

export class GmailOAuthError extends Error {
  readonly revoked: boolean;

  constructor(message: string, revoked = false) {
    super(message);
    this.revoked = revoked;
  }
}

export function hasGmailSendScope(scope: string | null | undefined): boolean {
  if (!scope) return false;
  return scope.split(/\s+/).includes(GMAIL_SEND_SCOPE);
}

function sanitizeHeaderValue(value: string): string {
  return value.replace(/[\r\n]+/g, ' ').trim();
}

function encodeRfc2047Subject(subject: string): string {
  const clean = sanitizeHeaderValue(subject);
  return `=?UTF-8?B?${Buffer.from(clean, 'utf8').toString('base64')}?=`;
}

function wrapBase64(b64: string): string {
  return b64.match(/.{1,76}/g)?.join('\r\n') ?? '';
}

/**
 * Builds a base64url-encoded RFC-2822 MIME email targeting a single recipient
 * (`To: <to>`) so Gmail API `users.messages.send` delivers only to that user
 * with their own isolated tracking pixel and rewritten links.
 */
export function buildRawGmailMime(params: {
  from: string;
  to: string;
  replyTo?: string[];
  subject: string;
  html: string;
}): string {
  const safeFrom = sanitizeHeaderValue(params.from);
  const safeTo = sanitizeHeaderValue(params.to);
  const safeReplyTo = (params.replyTo ?? [])
    .map(sanitizeHeaderValue)
    .filter((addr) => addr && addr.includes('@'));
  const encodedSubject = encodeRfc2047Subject(params.subject);
  const bodyBase64 = wrapBase64(Buffer.from(params.html, 'utf8').toString('base64'));

  const headers = [
    `From: ${safeFrom}`,
    `To: ${safeTo}`,
    ...(safeReplyTo.length > 0 ? [`Reply-To: ${safeReplyTo.join(', ')}`] : []),
    `Subject: ${encodedSubject}`,
    'MIME-Version: 1.0',
    'Content-Type: text/html; charset="UTF-8"',
    'Content-Transfer-Encoding: base64',
  ];

  const rawMime = `${headers.join('\r\n')}\r\n\r\n${bodyBase64}\r\n`;
  return Buffer.from(rawMime, 'utf8').toString('base64url');
}

export async function refreshGoogleAccessToken(googleRefreshTokenEnc: string): Promise<string> {
  const config = getGoogleOAuthConfig();
  if (!config) {
    throw new GmailOAuthError('Google OAuth is not configured on the server.', false);
  }

  let refreshToken: string;
  try {
    refreshToken = decryptSecret(googleRefreshTokenEnc);
  } catch {
    throw new GmailOAuthError('Stored Gmail OAuth token could not be decrypted. Please reconnect Google.', true);
  }

  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: config.clientId,
      client_secret: config.clientSecret,
      refresh_token: refreshToken,
      grant_type: 'refresh_token',
    }),
  });

  const payload = (await res.json().catch(() => ({}))) as {
    access_token?: string;
    error?: string;
    error_description?: string;
  };

  if (!res.ok || !payload.access_token) {
    const isRevoked = payload.error === 'invalid_grant' || res.status === 400 || res.status === 401;
    throw new GmailOAuthError(
      payload.error_description || payload.error || `Failed to refresh Gmail access token (${res.status})`,
      isRevoked,
    );
  }

  return payload.access_token;
}

export async function sendViaGmailApi(params: {
  accessToken: string;
  from: string;
  to: string;
  replyTo?: string[];
  subject: string;
  html: string;
}): Promise<{ id: string }> {
  const raw = buildRawGmailMime({
    from: params.from,
    to: params.to,
    replyTo: params.replyTo,
    subject: params.subject,
    html: params.html,
  });

  const res = await fetch('https://gmail.googleapis.com/gmail/v1/users/me/messages/send', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${params.accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ raw }),
  });

  const data = (await res.json().catch(() => ({}))) as {
    id?: string;
    error?: { code?: number; message?: string; status?: string };
  };

  if (!res.ok || !data.id) {
    const msg = data.error?.message || `Gmail API send failed (${res.status})`;
    const isAuthError = res.status === 401 || res.status === 403;
    throw new GmailOAuthError(msg, isAuthError);
  }

  return { id: data.id };
}
