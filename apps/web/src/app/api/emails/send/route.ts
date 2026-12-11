import { NextRequest, NextResponse } from 'next/server';
import { dbConnector } from '@/lib/db/connector';
import { requireApiUser, isAuthResponse } from '@/lib/auth/api-auth';
import { decryptSecret } from '@/lib/auth/crypto';
import {
  createUserTransporter,
  getCachedUserTransporter,
  normalizeEmailBodyHtml,
  summarizeHtmlLeadingStructure,
} from '@/lib/mail/smtp';
import { cleanupExtraSentCopiesViaImap } from '@/lib/mail/imap-cleanup';
import {
  GmailOAuthError,
  hasGmailSendScope,
  refreshGoogleAccessToken,
  sendViaGmailApi,
} from '@/lib/mail/gmail-api';
import {
  buildPreparedCleanSentArchive,
  deliverPreparedGroupSend,
  normalizeAddressList,
  prepareGroupSend,
} from '@/lib/mail/group-send';
import {
  buildTrackingPreferenceUrl,
  checkTrackingEligibilityBatch,
  createPreferenceToken,
} from '@/lib/tracking/preferences';

export const dynamic = 'force-dynamic';

const MAX_GROUP_RECIPIENTS = 50;
const MAX_GROUP_ATTACHMENTS = 10;
const MAX_TOTAL_ATTACHMENT_BYTES = 12 * 1024 * 1024;

type ValidatedAttachment = {
  filename: string;
  contentType: string;
  contentBase64: string;
};

function parseAttachments(raw: unknown): { ok: true; items: ValidatedAttachment[] } | { ok: false; error: string } {
  if (!Array.isArray(raw) || raw.length === 0) return { ok: true, items: [] };
  if (raw.length > MAX_GROUP_ATTACHMENTS) {
    return { ok: false, error: `Up to ${MAX_GROUP_ATTACHMENTS} attachments are supported per group send` };
  }

  let totalBytes = 0;
  const items: ValidatedAttachment[] = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') continue;
    const obj = entry as Record<string, unknown>;
    const rawName = typeof obj.filename === 'string' ? obj.filename : 'attachment';
    const filename = rawName.replace(/[\r\n"\\/]+/g, '_').trim().slice(0, 180) || 'attachment';
    const contentType =
      typeof obj.contentType === 'string' && obj.contentType.trim()
        ? obj.contentType.replace(/[\r\n]+/g, '').trim().slice(0, 120)
        : 'application/octet-stream';
    const contentBase64 = typeof obj.contentBase64 === 'string' ? obj.contentBase64.trim() : '';
    if (!contentBase64) continue;

    const approxBytes = Math.floor((contentBase64.length * 3) / 4);
    totalBytes += approxBytes;
    if (totalBytes > MAX_TOTAL_ATTACHMENT_BYTES) {
      return { ok: false, error: 'Total attachments exceed 12 MB limit for group SMTP send' };
    }
    items.push({ filename, contentType, contentBase64 });
  }
  return { ok: true, items };
}

function resolvePublicHost(request: NextRequest, bodyHost: unknown): string {
  if (typeof bodyHost === 'string' && /^https?:\/\//i.test(bodyHost.trim())) {
    return bodyHost.trim().replace(/\/+$/, '');
  }
  const fwdProto = request.headers.get('x-forwarded-proto')?.split(',')[0]?.trim();
  const fwdHost = request.headers.get('x-forwarded-host')?.split(',')[0]?.trim();
  if (fwdHost) {
    return `${fwdProto || 'https'}://${fwdHost}`.replace(/\/+$/, '');
  }
  return request.nextUrl.origin.replace(/\/+$/, '');
}

const inFlightBackgroundKeys = new Set<string>();

export async function POST(request: NextRequest) {
  try {
    const auth = await requireApiUser(request);
    if (isAuthResponse(auth)) return auth;

    const [smtpCfg, gmailCfg] = await Promise.all([
      dbConnector.getUserSmtpConfig(auth.id),
      dbConnector.getUserGmailOAuthConfig(auth.id),
    ]);
    const hasSmtp = Boolean(smtpCfg?.smtpUser && smtpCfg?.smtpPassEnc);
    const hasGmailOAuth = Boolean(
      gmailCfg?.googleRefreshTokenEnc && hasGmailSendScope(gmailCfg.googleScope),
    );

    if (!hasSmtp && !hasGmailOAuth) {
      return NextResponse.json(
        {
          error: 'GMAIL_SEND_NOT_CONFIGURED',
          message:
            'Configure SMTP in Settings (for shared Reply-All headers + individual tracking) or authorize Gmail Send in the extension popup.',
        },
        { status: 412 },
      );
    }

    const body = await request.json().catch(() => ({}));
    const subject = typeof body.subject === 'string' && body.subject.trim()
      ? body.subject.trim()
      : '(No subject)';
    const html = typeof body.html === 'string' ? body.html : '';
    const sender = hasSmtp && smtpCfg?.smtpUser
      ? smtpCfg.smtpUser
      : typeof body.sender === 'string' && body.sender.includes('@')
        ? body.sender.trim()
        : gmailCfg?.email || auth.username;

    const idempotencyKey =
      typeof body.idempotencyKey === 'string' && body.idempotencyKey.trim()
        ? body.idempotencyKey.trim().slice(0, 128)
        : null;

    const toList = normalizeAddressList(body.to);
    const toSet = new Set(toList);
    const ccList = normalizeAddressList(body.cc).filter((a) => !toSet.has(a));
    const ccSet = new Set(ccList);
    const bccList = normalizeAddressList(body.bcc).filter((a) => !toSet.has(a) && !ccSet.has(a));
    const totalRecipients = toList.length + ccList.length + bccList.length;

    if (totalRecipients === 0) {
      return NextResponse.json({ error: 'No valid recipients provided' }, { status: 400 });
    }
    if (totalRecipients > MAX_GROUP_RECIPIENTS) {
      return NextResponse.json(
        { error: `Group tracking supports up to ${MAX_GROUP_RECIPIENTS} recipients per send` },
        { status: 400 },
      );
    }

    const parsedAttachments = parseAttachments(body.attachments);
    if (!parsedAttachments.ok) {
      return NextResponse.json({ error: parsedAttachments.error }, { status: 400 });
    }
    const documentIds = Array.isArray(body.documentIds)
      ? body.documentIds.filter((id: unknown): id is string => typeof id === 'string' && id.trim().length > 0).slice(0, MAX_GROUP_ATTACHMENTS)
      : [];
    if (parsedAttachments.items.length > 0 && !hasSmtp) {
      return NextResponse.json(
        {
          error: 'SMTP_REQUIRED_FOR_ATTACHMENTS',
          message: 'Configure SMTP in Settings to send file attachments with per-recipient tracking.',
        },
        { status: 412 },
      );
    }

    const senderIp =
      request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
      request.headers.get('x-real-ip') ||
      null;
    const publicHost = resolvePublicHost(request, body.host);

    let gmailAccessToken: string | null = null;
    if (!hasSmtp && gmailCfg?.googleRefreshTokenEnc) {
      try {
        gmailAccessToken = await refreshGoogleAccessToken(gmailCfg.googleRefreshTokenEnc);
      } catch (err) {
        if (err instanceof GmailOAuthError && err.revoked) {
          await dbConnector.clearUserGmailOAuthTokens(auth.id);
        }
        return NextResponse.json(
          {
            error: 'GMAIL_SEND_REVOKED',
            message: err instanceof Error ? err.message : 'Please reconnect Google in the extension popup.',
          },
          { status: 412 },
        );
      }
    }

    const hasNativeAttachments = parsedAttachments.items.length > 0;
    const dedicatedAttachmentTransporter =
      hasSmtp && hasNativeAttachments && smtpCfg?.smtpUser && smtpCfg?.smtpPassEnc
        ? createUserTransporter(smtpCfg.smtpUser, smtpCfg.smtpPassEnc, {
            pool: true,
            maxConnections: 2,
            socketTimeoutMs: 120_000,
          })
        : null;
    const transporter =
      dedicatedAttachmentTransporter ??
      (hasSmtp && smtpCfg?.smtpUser && smtpCfg?.smtpPassEnc
        ? getCachedUserTransporter(smtpCfg.smtpUser, smtpCfg.smtpPassEnc)
        : null);

    console.log(
      '[API] POST /api/emails/send HTML prefix:',
      summarizeHtmlLeadingStructure(html),
      '| normalized:',
      summarizeHtmlLeadingStructure(normalizeEmailBodyHtml(html)),
    );

    const sendSmtpMail = transporter
      ? async (mailOptions: Parameters<typeof transporter.sendMail>[0]) => {
          const info = await transporter.sendMail(mailOptions);
          return { messageId: info?.messageId };
        }
      : undefined;
    const sendGmailApiMail = gmailAccessToken
      ? async (params: { from: string; to: string; subject: string; html: string }) =>
          sendViaGmailApi({ accessToken: gmailAccessToken, ...params })
      : undefined;

    const prepared = await prepareGroupSend(
      {
        userId: auth.id,
        subject,
        html,
        sender,
        fromName: gmailCfg?.name ?? null,
        senderIp,
        publicHost,
        idempotencyKey,
        toList,
        ccList,
        bccList,
        deliveryMode: hasSmtp ? 'smtp' : 'gmail_api',
        attachments: parsedAttachments.items,
        documentIds,
      },
      {
        findByIdempotencyKey: dbConnector.findEmailByIdempotencyKey,
        createEmailWithRecipients: dbConnector.createEmailWithRecipients,
        attachDocuments: dbConnector.attachDocumentsAndCreateLinks,
        checkEligibilityBatch: checkTrackingEligibilityBatch,
        issuePreferenceUrl: async (recipientEmail: string, host: string) => {
          const issued = await createPreferenceToken(recipientEmail);
          return buildTrackingPreferenceUrl(host, issued.rawToken);
        },
        sendSmtpMail,
      },
    );

    const pendingRecipients = prepared.email.recipients.filter((r) => r.deliveryStatus !== 'sent');
    const bgLockKey = idempotencyKey ? `${auth.id}::${idempotencyKey}` : null;

    if (pendingRecipients.length > 0 && (!bgLockKey || !inFlightBackgroundKeys.has(bgLockKey))) {
      if (bgLockKey) inFlightBackgroundKeys.add(bgLockKey);
      const imapUser = smtpCfg?.smtpUser;
      const imapPassEnc = smtpCfg?.smtpPassEnc;

      void (async () => {
        try {
          const outcome = await deliverPreparedGroupSend(prepared, {
            markRecipientSent: dbConnector.markRecipientSent,
            markRecipientFailed: dbConnector.markRecipientFailed,
            sendSmtpMail,
            sendGmailApiMail,
          });
          console.log(
            '[API] POST /api/emails/send <- Sent',
            outcome.sentCount,
            'of',
            outcome.recipients.length,
            '(newly:',
            outcome.newlySentCount,
            'already:',
            outcome.alreadySentCount,
            ') via',
            outcome.deliveryMode,
            'for email:',
            outcome.emailId,
          );
          if (
            outcome.deliveryMode === 'smtp' &&
            outcome.allSentSmtpMessageIds &&
            outcome.allSentSmtpMessageIds.length > 0 &&
            imapUser &&
            imapPassEnc
          ) {
            const imapPass = decryptSecret(imapPassEnc);
            const cleanArchive = await buildPreparedCleanSentArchive(prepared).catch(() => null);
            const res = await cleanupExtraSentCopiesViaImap({
              user: imapUser,
              pass: imapPass,
              extraMessageIds: outcome.extraSentMessageIds ?? [],
              ...(cleanArchive
                ? {
                    cleanSentArchive: {
                      ...cleanArchive,
                      allSentMessageIds: outcome.allSentSmtpMessageIds,
                    },
                  }
                : {}),
            });
            console.log('[API] IMAP Sent cleanup:', res);
          }
        } catch (err) {
          console.error('[API] Background group delivery failed:', prepared.email.id, err);
        } finally {
          if (bgLockKey) inFlightBackgroundKeys.delete(bgLockKey);
          dedicatedAttachmentTransporter?.close();
        }
      })();
    } else {
      dedicatedAttachmentTransporter?.close();
    }

    const fallbackNotice =
      prepared.effectiveMode === 'gmail_api'
        ? 'Sent via Gmail API fallback (SMTP not configured in Settings): each recipient received an individualized tracked copy without shared To/Cc Reply-All headers.'
        : null;

    return NextResponse.json(
      {
        emailId: prepared.email.id,
        sentCount: prepared.email.recipients.length,
        newlySentCount: pendingRecipients.length,
        alreadySentCount: prepared.email.recipients.length - pendingRecipients.length,
        failedCount: 0,
        partial: false,
        queued: pendingRecipients.length > 0,
        deliveryMode: prepared.effectiveMode,
        individualTracking: true,
        hasSharedReplyAllHeaders: prepared.effectiveMode === 'smtp',
        fallbackNotice,
        failed: [],
        recipients: prepared.email.recipients.map((r) => ({
          id: r.id,
          address: r.address,
          type: r.type,
          deliveryStatus: r.deliveryStatus === 'sent' ? 'sent' : 'pending',
          trackingStatus: r.trackingStatus === 'OPT_OUT' ? 'OPT_OUT' : 'TRACKED',
        })),
      },
      { status: 201 },
    );
  } catch (error) {
    console.error('[API] POST /api/emails/send <- Error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
