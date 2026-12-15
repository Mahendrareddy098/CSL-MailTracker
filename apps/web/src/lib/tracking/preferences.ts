import crypto from 'node:crypto';
import { prisma } from '../db/client';

export type TrackingPreferenceStatus = 'OPT_OUT' | 'OPT_IN';

export type TrackingEligibilityResult = {
  email: string;
  trackingAllowed: boolean;
  status: TrackingPreferenceStatus;
};

export type StoredPreferenceRecord = {
  id: string;
  email: string;
  status: string;
  optedOutAt: Date | null;
  optedInAt: Date | null;
};

export type StoredPreferenceToken = {
  id: string;
  tokenHash: string;
  email: string;
  expiresAt: Date;
  usedAt: Date | null;
};

export type PreferenceStoreDeps = {
  findOptOutByEmail: (email: string) => Promise<StoredPreferenceRecord | null>;
  findOptOutsByEmails: (emails: string[]) => Promise<StoredPreferenceRecord[]>;
  upsertOptOut: (params: {
    email: string;
    status: TrackingPreferenceStatus;
    now: Date;
  }) => Promise<StoredPreferenceRecord>;
  createTokenRecord: (params: {
    tokenHash: string;
    email: string;
    expiresAt: Date;
  }) => Promise<{ id: string }>;
  findTokenByHash: (tokenHash: string) => Promise<StoredPreferenceToken | null>;
  touchTokenUsedAt: (tokenHash: string, now: Date) => Promise<unknown>;
};

const defaultStoreDeps: PreferenceStoreDeps = {
  findOptOutByEmail: (email) =>
    prisma.globalTrackingOptOut.findUnique({ where: { email } }),
  findOptOutsByEmails: (emails) =>
    prisma.globalTrackingOptOut.findMany({ where: { email: { in: emails } } }),
  upsertOptOut: ({ email, status, now }) =>
    prisma.globalTrackingOptOut.upsert({
      where: { email },
      create: {
        email,
        status,
        optedOutAt: status === 'OPT_OUT' ? now : null,
        optedInAt: status === 'OPT_IN' ? now : null,
      },
      update: {
        status,
        ...(status === 'OPT_OUT' ? { optedOutAt: now } : { optedInAt: now }),
      },
    }),
  createTokenRecord: ({ tokenHash, email, expiresAt }) =>
    prisma.trackingPreferenceToken.create({
      data: { tokenHash, email, expiresAt },
      select: { id: true },
    }),
  findTokenByHash: (tokenHash) =>
    prisma.trackingPreferenceToken.findUnique({ where: { tokenHash } }),
  touchTokenUsedAt: (tokenHash, now) =>
    prisma.trackingPreferenceToken.update({
      where: { tokenHash },
      data: { usedAt: now },
    }),
};

const TOKEN_TTL_MS = 90 * 24 * 60 * 60 * 1000;
const CSRF_TTL_MS = 60 * 60 * 1000;
const RATE_LIMIT_WINDOW_MS = 60_000;
const RATE_LIMIT_MAX = 25;

const globalForPrefState = globalThis as unknown as {
  __cslPrefRateLimitMap?: Map<string, { count: number; windowStart: number }>;
  __cslConsumedCsrfNonces?: Map<string, number>;
};

export const PREF_CSRF_COOKIE_NAME = 'csl_pref_csrf';

/**
 * Encapsulates global recipient opt-out/opt-in state, token issuance & validation,
 * fail-closed tracking eligibility verification, CSRF protection, and rate limiting.
 */
export class TrackingPreferenceService {
  private readonly rateLimitMap =
    globalForPrefState.__cslPrefRateLimitMap ??
    (globalForPrefState.__cslPrefRateLimitMap = new Map());
  private readonly consumedCsrfNonces =
    globalForPrefState.__cslConsumedCsrfNonces ??
    (globalForPrefState.__cslConsumedCsrfNonces = new Map());

  normalizeEmail(raw: string): string {
    return raw.trim().toLowerCase();
  }

  isValidEmail(raw: string): boolean {
    const clean = this.normalizeEmail(raw);
    return clean.length > 3 && clean.length <= 255 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clean);
  }

  hashToken(rawToken: string): string {
    return crypto.createHash('sha256').update(rawToken).digest('hex');
  }

  private getSigningSecret(): string {
    return (
      process.env.AUTH_SECRET ||
      process.env.SMTP_ENCRYPTION_KEY ||
      process.env.DATABASE_URL ||
      'csl-eyes-pref-local-secret'
    );
  }

  private escapeHtml(text: string): string {
    return text
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  buildPreferenceUrl(publicHost: string, rawToken: string): string {
    const cleanHost = publicHost.replace(/\/+$/, '');
    return `${cleanHost}/tracking-preferences?token=${encodeURIComponent(rawToken)}`;
  }

  buildFooterHtml(preferenceUrl: string): string {
    const safeUrl = this.escapeHtml(preferenceUrl);
    return `<div data-csl-pref-footer="true" style="margin-top:18px;padding-top:10px;border-top:1px solid #e5e7eb;font-family:Roboto,Arial,sans-serif;font-size:11px;line-height:1.45;color:#6b7280;"><p style="margin:0;">Sender notified with CSL Eyes - <a href="${safeUrl}" target="_blank" rel="noopener noreferrer" style="color:#4f46e5;text-decoration:underline;font-weight:500;">Manage Preferences</a></p></div>`;
  }

  appendFooterHtml(html: string, preferenceUrl: string): string {
    if (!preferenceUrl) return html;
    if (/data-csl-pref-footer=["']true["']/i.test(html) || /\/tracking-preferences\?token=/i.test(html)) {
      return html;
    }
    return `${html}${this.buildFooterHtml(preferenceUrl)}`;
  }

  async createToken(
    email: string,
    deps: Pick<PreferenceStoreDeps, 'createTokenRecord'> = defaultStoreDeps,
    ttlMs: number = TOKEN_TTL_MS,
  ): Promise<{ rawToken: string; tokenHash: string; expiresAt: Date }> {
    const cleanEmail = this.normalizeEmail(email);
    if (!this.isValidEmail(cleanEmail)) {
      throw new Error('Invalid recipient email address for preference token');
    }
    const rawToken = crypto.randomBytes(32).toString('base64url');
    const tokenHash = this.hashToken(rawToken);
    const expiresAt = new Date(Date.now() + ttlMs);
    await deps.createTokenRecord({ tokenHash, email: cleanEmail, expiresAt });
    return { rawToken, tokenHash, expiresAt };
  }

  async validateToken(
    rawToken: string,
    deps: Pick<PreferenceStoreDeps, 'findTokenByHash'> = defaultStoreDeps,
  ): Promise<
    | { valid: true; email: string; tokenHash: string; expiresAt: Date }
    | { valid: false; reason: 'invalid' | 'expired' }
  > {
    const clean = typeof rawToken === 'string' ? rawToken.trim() : '';
    if (!/^[A-Za-z0-9_-]{24,128}$/.test(clean)) {
      return { valid: false, reason: 'invalid' };
    }
    const tokenHash = this.hashToken(clean);
    const record = await deps.findTokenByHash(tokenHash);
    if (!record) {
      return { valid: false, reason: 'invalid' };
    }
    if (record.expiresAt.getTime() <= Date.now()) {
      return { valid: false, reason: 'expired' };
    }
    return {
      valid: true,
      email: this.normalizeEmail(record.email),
      tokenHash,
      expiresAt: record.expiresAt,
    };
  }

  async getStatus(
    email: string,
    deps: Pick<PreferenceStoreDeps, 'findOptOutByEmail'> = defaultStoreDeps,
  ): Promise<{
    email: string;
    status: TrackingPreferenceStatus;
    optedOutAt: Date | null;
    optedInAt: Date | null;
  }> {
    const cleanEmail = this.normalizeEmail(email);
    const record = await deps.findOptOutByEmail(cleanEmail);
    const status: TrackingPreferenceStatus =
      record?.status === 'OPT_OUT' ? 'OPT_OUT' : 'OPT_IN';
    return {
      email: cleanEmail,
      status,
      optedOutAt: record?.optedOutAt ?? null,
      optedInAt: record?.optedInAt ?? null,
    };
  }

  async listAllRecords(userId?: string) {
    let scopedEmails: string[] | null = null;
    if (userId) {
      const [recipientRows, emailRows] = await Promise.all([
        prisma.emailRecipient.findMany({
          where: { email: { userId } },
          select: { address: true },
          distinct: ['address'],
        }),
        prisma.email.findMany({
          where: { userId },
          select: { recipient: true },
        }),
      ]);
      const addrSet = new Set<string>();
      for (const row of recipientRows) {
        const clean = this.normalizeEmail(row.address);
        if (clean) addrSet.add(clean);
      }
      for (const row of emailRows) {
        for (const part of row.recipient.split(',')) {
          const clean = this.normalizeEmail(part);
          if (clean) addrSet.add(clean);
        }
      }
      scopedEmails = [...addrSet];
      if (scopedEmails.length === 0) {
        return {
          records: [],
          summary: { total: 0, optedOut: 0, optedIn: 0 },
        };
      }
    }

    const rows = await prisma.globalTrackingOptOut.findMany({
      where: scopedEmails ? { email: { in: scopedEmails } } : undefined,
      orderBy: [{ updatedAt: 'desc' }, { createdAt: 'desc' }],
    });
    let optedOut = 0;
    let optedIn = 0;
    for (const r of rows) {
      if (r.status === 'OPT_OUT') optedOut += 1;
      else optedIn += 1;
    }
    return {
      records: rows.map((r) => ({
        id: r.id,
        email: r.email,
        status: r.status === 'OPT_OUT' ? ('OPT_OUT' as const) : ('OPT_IN' as const),
        optedOutAt: r.optedOutAt,
        optedInAt: r.optedInAt,
        createdAt: r.createdAt,
        updatedAt: r.updatedAt,
      })),
      summary: {
        total: rows.length,
        optedOut,
        optedIn,
      },
    };
  }

  async setStatus(
    email: string,
    status: TrackingPreferenceStatus,
    deps: Pick<PreferenceStoreDeps, 'upsertOptOut'> = defaultStoreDeps,
  ): Promise<{
    email: string;
    status: TrackingPreferenceStatus;
    optedOutAt: Date | null;
    optedInAt: Date | null;
  }> {
    const cleanEmail = this.normalizeEmail(email);
    if (!this.isValidEmail(cleanEmail)) {
      throw new Error('Invalid email address');
    }
    const now = new Date();
    const updated = await deps.upsertOptOut({ email: cleanEmail, status, now });
    return {
      email: updated.email,
      status: updated.status === 'OPT_OUT' ? 'OPT_OUT' : 'OPT_IN',
      optedOutAt: updated.optedOutAt,
      optedInAt: updated.optedInAt,
    };
  }

  /** Fail-closed eligibility check for a single recipient email. */
  async checkEligibility(
    email: string,
    deps: Pick<PreferenceStoreDeps, 'findOptOutByEmail'> = defaultStoreDeps,
  ): Promise<TrackingEligibilityResult> {
    const cleanEmail = this.normalizeEmail(email);
    if (!this.isValidEmail(cleanEmail)) {
      return { email: cleanEmail, trackingAllowed: false, status: 'OPT_OUT' };
    }
    try {
      const record = await deps.findOptOutByEmail(cleanEmail);
      const optedOut = record?.status === 'OPT_OUT';
      return {
        email: cleanEmail,
        trackingAllowed: !optedOut,
        status: optedOut ? 'OPT_OUT' : 'OPT_IN',
      };
    } catch (err) {
      console.error('[Prefs] DB error verifying tracking preference (fail-closed):', err);
      return { email: cleanEmail, trackingAllowed: false, status: 'OPT_OUT' };
    }
  }

  /** Fail-closed batch eligibility check evaluating every normalized address independently. */
  async checkEligibilityBatch(
    emails: string[],
    deps: Pick<PreferenceStoreDeps, 'findOptOutsByEmails'> = defaultStoreDeps,
  ): Promise<Map<string, TrackingEligibilityResult>> {
    const normalized = [...new Set(emails.map((e) => this.normalizeEmail(e)).filter((e) => this.isValidEmail(e)))];
    const map = new Map<string, TrackingEligibilityResult>();
    if (normalized.length === 0) return map;

    try {
      const rows = await deps.findOptOutsByEmails(normalized);
      const byEmail = new Map(rows.map((r) => [this.normalizeEmail(r.email), r.status]));
      for (const addr of normalized) {
        const optedOut = byEmail.get(addr) === 'OPT_OUT';
        map.set(addr, {
          email: addr,
          trackingAllowed: !optedOut,
          status: optedOut ? 'OPT_OUT' : 'OPT_IN',
        });
      }
      return map;
    } catch (err) {
      console.error('[Prefs] DB error verifying batch tracking preferences (fail-closed):', err);
      for (const addr of normalized) {
        map.set(addr, { email: addr, trackingAllowed: false, status: 'OPT_OUT' });
      }
      return map;
    }
  }

  issueCsrfPair(tokenHash: string): { csrfToken: string; cookieValue: string } {
    const nonce = crypto.randomBytes(16).toString('hex');
    const expiresAt = Date.now() + CSRF_TTL_MS;
    const payload = `${tokenHash}.${nonce}.${expiresAt}`;
    const sig = crypto.createHmac('sha256', this.getSigningSecret()).update(payload).digest('hex');
    return {
      csrfToken: nonce,
      cookieValue: `${payload}.${sig}`,
    };
  }

  verifyCsrfPair(
    tokenHash: string,
    headerToken: string | null,
    cookieValue: string | null,
  ): { ok: true } | { ok: false; reason: string } {
    if (!headerToken || !cookieValue) {
      return { ok: false, reason: 'missing-csrf' };
    }
    const parts = cookieValue.split('.');
    if (parts.length !== 4) return { ok: false, reason: 'malformed-csrf' };
    const [cookieHash, nonce, expStr, sigHex] = parts;
    if (!cookieHash || !nonce || !expStr || !sigHex) {
      return { ok: false, reason: 'malformed-csrf' };
    }
    if (cookieHash !== tokenHash) {
      return { ok: false, reason: 'csrf-token-mismatch' };
    }
    const expiresAt = Number(expStr);
    if (!Number.isFinite(expiresAt) || expiresAt <= Date.now()) {
      return { ok: false, reason: 'csrf-expired' };
    }

    const payload = `${cookieHash}.${nonce}.${expStr}`;
    const expectedSig = crypto.createHmac('sha256', this.getSigningSecret()).update(payload).digest('hex');
    const sigBuf = Buffer.from(sigHex, 'hex');
    const expBuf = Buffer.from(expectedSig, 'hex');
    if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
      return { ok: false, reason: 'invalid-csrf-sig' };
    }

    const hdrBuf = Buffer.from(headerToken, 'utf8');
    const nonceBuf = Buffer.from(nonce, 'utf8');
    if (hdrBuf.length !== nonceBuf.length || !crypto.timingSafeEqual(hdrBuf, nonceBuf)) {
      return { ok: false, reason: 'csrf-header-mismatch' };
    }

    const now = Date.now();
    for (const [k, exp] of this.consumedCsrfNonces) {
      if (exp <= now) this.consumedCsrfNonces.delete(k);
    }
    if (this.consumedCsrfNonces.has(nonce)) {
      return { ok: false, reason: 'csrf-replay' };
    }
    this.consumedCsrfNonces.set(nonce, expiresAt);
    return { ok: true };
  }

  checkRateLimit(
    bucketKey: string,
    maxRequests: number = RATE_LIMIT_MAX,
    windowMs: number = RATE_LIMIT_WINDOW_MS,
  ): boolean {
    const now = Date.now();
    const existing = this.rateLimitMap.get(bucketKey);
    if (!existing || now - existing.windowStart > windowMs) {
      this.rateLimitMap.set(bucketKey, { count: 1, windowStart: now });
      return false;
    }
    existing.count += 1;
    return existing.count > maxRequests;
  }
}

export const trackingPreferenceService = new TrackingPreferenceService();

export const normalizeOptOutEmail = (raw: string) => trackingPreferenceService.normalizeEmail(raw);
export const isValidEmailAddress = (raw: string) => trackingPreferenceService.isValidEmail(raw);
export const hashPreferenceToken = (rawToken: string) => trackingPreferenceService.hashToken(rawToken);
export const buildTrackingPreferenceUrl = (publicHost: string, rawToken: string) =>
  trackingPreferenceService.buildPreferenceUrl(publicHost, rawToken);
export const buildTrackingPreferenceFooterHtml = (preferenceUrl: string) =>
  trackingPreferenceService.buildFooterHtml(preferenceUrl);
export const appendTrackingPreferenceFooter = (html: string, preferenceUrl: string) =>
  trackingPreferenceService.appendFooterHtml(html, preferenceUrl);
export const createPreferenceToken = (
  email: string,
  deps?: Pick<PreferenceStoreDeps, 'createTokenRecord'>,
  ttlMs?: number,
) => trackingPreferenceService.createToken(email, deps, ttlMs);
export const validatePreferenceToken = (
  rawToken: string,
  deps?: Pick<PreferenceStoreDeps, 'findTokenByHash'>,
) => trackingPreferenceService.validateToken(rawToken, deps);
export const getPreferenceStatus = (
  email: string,
  deps?: Pick<PreferenceStoreDeps, 'findOptOutByEmail'>,
) => trackingPreferenceService.getStatus(email, deps);
export const listGlobalOptOutRecords = (userId?: string) =>
  trackingPreferenceService.listAllRecords(userId);
export const setPreferenceStatus = (
  email: string,
  status: TrackingPreferenceStatus,
  deps?: Pick<PreferenceStoreDeps, 'upsertOptOut'>,
) => trackingPreferenceService.setStatus(email, status, deps);
export const checkTrackingEligibility = (
  email: string,
  deps?: Pick<PreferenceStoreDeps, 'findOptOutByEmail'>,
) => trackingPreferenceService.checkEligibility(email, deps);
export const checkTrackingEligibilityBatch = (
  emails: string[],
  deps?: Pick<PreferenceStoreDeps, 'findOptOutsByEmails'>,
) => trackingPreferenceService.checkEligibilityBatch(emails, deps);
export const issuePrefCsrfPair = (tokenHash: string) => trackingPreferenceService.issueCsrfPair(tokenHash);
export const verifyPrefCsrfPair = (
  tokenHash: string,
  headerToken: string | null,
  cookieValue: string | null,
) => trackingPreferenceService.verifyCsrfPair(tokenHash, headerToken, cookieValue);
export const checkPreferenceRateLimit = (
  bucketKey: string,
  maxRequests?: number,
  windowMs?: number,
) => trackingPreferenceService.checkRateLimit(bucketKey, maxRequests, windowMs);
