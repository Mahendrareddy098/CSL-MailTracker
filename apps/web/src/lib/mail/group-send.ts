import {
  buildPersonalizedSmtpMail,
  appendTrackingPixel,
  rewriteHtmlLinksForRecipient,
  normalizeEmailBodyHtml,
} from './smtp';
import {
  buildTrackedDocumentCardHtml,
  insertDocumentCardsBeforeSignature,
} from '../docs/storage';

const GROUP_SEND_CONCURRENCY = 1;

export type DeliveryMode = 'smtp' | 'gmail_api';

export type RecipientInput = {
  address: string;
  type: 'to' | 'cc' | 'bcc';
};

export type StoredRecipient = {
  id: string;
  address: string;
  type: string;
  deliveryStatus: string;
};

export type StoredGroupEmail = {
  id: string;
  deliveryMode: string;
  recipients: StoredRecipient[];
};

export type GroupSendDeps = {
  findByIdempotencyKey: (userId: string, key: string) => Promise<StoredGroupEmail | null>;
  createEmailWithRecipients: (data: {
    userId: string;
    subject: string;
    recipient: string;
    sender: string;
    senderIp: string | null;
    idempotencyKey: string | null;
    deliveryMode: DeliveryMode;
    recipients: RecipientInput[];
  }) => Promise<StoredGroupEmail>;
  markRecipientSent: (recipientId: string, messageId?: string | null) => Promise<unknown>;
  markRecipientFailed: (recipientId: string, errorMessage: string) => Promise<unknown>;
  sendSmtpMail?: (mailOptions: ReturnType<typeof buildPersonalizedSmtpMail>) => Promise<{ messageId?: string }>;
  sendGmailApiMail?: (params: {
    from: string;
    to: string;
    subject: string;
    html: string;
  }) => Promise<{ id?: string }>;
  attachDocuments?: (params: {
    userId: string;
    emailId: string;
    documentIds: string[];
    recipients: { id: string; address: string }[];
  }) => Promise<
    {
      documentId: string;
      filename: string;
      sizeBytes: number;
      recipientId: string | null;
      linkId: string;
    }[]
  >;
};

export type GroupAttachmentInput = {
  filename: string;
  contentType: string;
  contentBase64: string;
};

export type GroupSendRequest = {
  userId: string;
  subject: string;
  html: string;
  sender: string;
  fromName?: string | null;
  senderIp: string | null;
  publicHost: string;
  idempotencyKey: string | null;
  toList: string[];
  ccList: string[];
  bccList: string[];
  deliveryMode: DeliveryMode;
  attachments?: GroupAttachmentInput[];
  documentIds?: string[];
};

export type GroupSendOutcome = {
  emailId: string;
  sentCount: number;
  newlySentCount: number;
  alreadySentCount: number;
  failedCount: number;
  partial: boolean;
  deliveryMode: DeliveryMode;
  individualTracking: boolean;
  hasSharedReplyAllHeaders: boolean;
  fallbackNotice: string | null;
  failed: { address: string; error: string }[];
  recipients: { id: string; address: string; type: string; deliveryStatus: string }[];
  extraSentMessageIds?: string[];
};

export type PreparedGroupSend = {
  req: GroupSendRequest;
  email: StoredGroupEmail;
  effectiveMode: DeliveryMode;
  headerTo: string[];
  headerCc: string[];
  normalizedHtml: string;
  recipientLinksById: Map<string, string>;
  smtpAttachments?: { filename: string; content: Buffer; contentType: string }[];
};

const inFlightSends = new Map<string, Promise<GroupSendOutcome>>();

export function normalizeAddressList(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const result: string[] = [];
  for (const item of raw) {
    if (typeof item !== 'string') continue;
    const clean = item.trim().toLowerCase();
    if (!clean || !clean.includes('@') || seen.has(clean)) continue;
    seen.add(clean);
    result.push(clean);
  }
  return result;
}

export async function prepareGroupSend(
  req: GroupSendRequest,
  deps: Pick<GroupSendDeps, 'findByIdempotencyKey' | 'createEmailWithRecipients' | 'attachDocuments'> &
    Partial<Pick<GroupSendDeps, 'sendSmtpMail'>>,
): Promise<PreparedGroupSend> {
  const toSet = new Set(req.toList);
  const ccUnique = req.ccList.filter((a) => !toSet.has(a));
  const ccSet = new Set(ccUnique);
  const bccUnique = req.bccList.filter((a) => !toSet.has(a) && !ccSet.has(a));

  const recipientRecords: RecipientInput[] = [
    ...req.toList.map((address) => ({ address, type: 'to' as const })),
    ...ccUnique.map((address) => ({ address, type: 'cc' as const })),
    ...bccUnique.map((address) => ({ address, type: 'bcc' as const })),
  ];

  let email: StoredGroupEmail | null = null;
  if (req.idempotencyKey) {
    email = await deps.findByIdempotencyKey(req.userId, req.idempotencyKey);
  }

  if (!email) {
    email = await deps.createEmailWithRecipients({
      userId: req.userId,
      subject: req.subject,
      recipient: recipientRecords.map((r) => r.address).join(', '),
      sender: req.sender,
      senderIp: req.senderIp,
      idempotencyKey: req.idempotencyKey,
      deliveryMode: req.deliveryMode,
      recipients: recipientRecords,
    });
  }

  const effectiveMode: DeliveryMode =
    email.deliveryMode === 'smtp' && deps.sendSmtpMail
      ? 'smtp'
      : deps.sendSmtpMail && req.deliveryMode === 'smtp'
        ? 'smtp'
        : 'gmail_api';

  // Preserve original header To/Cc derived from the parent recipient records so
  // retries use the exact same header set even if client payload differed slightly.
  const headerTo = email.recipients.filter((r) => r.type === 'to').map((r) => r.address);
  const headerCc = email.recipients.filter((r) => r.type === 'cc').map((r) => r.address);

  const normalizedHtml = normalizeEmailBodyHtml(req.html);
  const cleanHost = req.publicHost.replace(/\/+$/, '');
  const recipientLinksById = new Map<string, string>();
  if (req.documentIds && req.documentIds.length > 0 && deps.attachDocuments) {
    const docLinks = await deps.attachDocuments({
      userId: req.userId,
      emailId: email.id,
      documentIds: req.documentIds,
      recipients: email.recipients.map((r) => ({ id: r.id, address: r.address })),
    });
    for (const rec of email.recipients) {
      const linksForRec = docLinks.filter((l) => l.recipientId === rec.id);
      if (linksForRec.length > 0) {
        const cardsHtml = linksForRec
          .map((l) =>
            buildTrackedDocumentCardHtml({
              filename: l.filename,
              sizeBytes: l.sizeBytes,
              url: `${cleanHost}/d/${l.linkId}`,
            }),
          )
          .join('');
        recipientLinksById.set(rec.id, cardsHtml);
      }
    }
  }
  const smtpAttachments =
    effectiveMode === 'smtp' && req.attachments && req.attachments.length > 0
      ? req.attachments.map((att) => ({
          filename: att.filename,
          content: Buffer.from(att.contentBase64, 'base64'),
          contentType: att.contentType || 'application/octet-stream',
        }))
      : undefined;

  return {
    req,
    email,
    effectiveMode,
    headerTo,
    headerCc,
    normalizedHtml,
    recipientLinksById,
    smtpAttachments,
  };
}

export async function executeGroupSend(
  req: GroupSendRequest,
  deps: GroupSendDeps,
): Promise<GroupSendOutcome> {
  const lockKey = req.idempotencyKey ? `${req.userId}::${req.idempotencyKey}` : null;
  if (lockKey) {
    const active = inFlightSends.get(lockKey);
    if (active) {
      return active;
    }
  }

  const run = executeGroupSendInternal(req, deps);
  if (!lockKey) return run;

  inFlightSends.set(lockKey, run);
  try {
    return await run;
  } finally {
    inFlightSends.delete(lockKey);
  }
}

async function executeGroupSendInternal(
  req: GroupSendRequest,
  deps: GroupSendDeps,
): Promise<GroupSendOutcome> {
  const prepared = await prepareGroupSend(req, deps);
  return deliverPreparedGroupSend(prepared, deps);
}

export async function deliverPreparedGroupSend(
  prepared: PreparedGroupSend,
  deps: Pick<GroupSendDeps, 'markRecipientSent' | 'markRecipientFailed' | 'sendSmtpMail' | 'sendGmailApiMail'>,
): Promise<GroupSendOutcome> {
  const { req, email, effectiveMode, headerTo, headerCc, normalizedHtml, recipientLinksById, smtpAttachments } = prepared;

  const deliverOne = async (
    rec: StoredRecipient,
  ): Promise<{
    alreadySent?: boolean;
    newlySent?: boolean;
    smtpMessageId?: string | null;
    failure?: { address: string; error: string };
    status: { id: string; address: string; type: string; deliveryStatus: string };
  }> => {
    if (rec.deliveryStatus === 'sent') {
      return {
        alreadySent: true,
        status: {
          id: rec.id,
          address: rec.address,
          type: rec.type,
          deliveryStatus: 'sent',
        },
      };
    }

    try {
      let messageId: string | null = null;
      let smtpMessageId: string | null = null;

      if (effectiveMode === 'smtp' && deps.sendSmtpMail) {
        const recCardsHtml = recipientLinksById.get(rec.id) || '';
        const recHtml = recCardsHtml
          ? insertDocumentCardsBeforeSignature(normalizedHtml, recCardsHtml)
          : normalizedHtml;
        const mailOptions = buildPersonalizedSmtpMail({
          from: req.sender,
          fromName: req.fromName,
          envelopeRecipient: rec.address,
          to: headerTo,
          cc: headerCc,
          subject: req.subject,
          html: recHtml,
          publicHost: req.publicHost,
          trackingId: rec.id,
          attachments: smtpAttachments,
        });
        const info = await deps.sendSmtpMail(mailOptions);
        messageId = info?.messageId || mailOptions.messageId;
        smtpMessageId = messageId;
      } else if (deps.sendGmailApiMail) {
        const recCardsHtml = recipientLinksById.get(rec.id) || '';
        const recHtml = recCardsHtml
          ? insertDocumentCardsBeforeSignature(normalizedHtml, recCardsHtml)
          : normalizedHtml;
        const rewritten = rewriteHtmlLinksForRecipient(recHtml, req.publicHost, rec.id);
        const trackedHtml = appendTrackingPixel(rewritten, req.publicHost, rec.id);
        const sent = await deps.sendGmailApiMail({
          from: req.sender,
          to: rec.address,
          subject: req.subject,
          html: trackedHtml,
        });
        messageId = sent?.id ?? null;
      } else {
        throw new Error('No mail transport available for group delivery.');
      }

      await deps.markRecipientSent(rec.id, messageId);
      return {
        newlySent: true,
        smtpMessageId,
        status: {
          id: rec.id,
          address: rec.address,
          type: rec.type,
          deliveryStatus: 'sent',
        },
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      await deps.markRecipientFailed(rec.id, msg).catch(() => {});
      return {
        failure: { address: rec.address, error: msg },
        status: {
          id: rec.id,
          address: rec.address,
          type: rec.type,
          deliveryStatus: 'failed',
        },
      };
    }
  };

  const results = new Array<Awaited<ReturnType<typeof deliverOne>>>(email.recipients.length);
  let nextIdx = 0;
  const hasNativeAttachments = Boolean(smtpAttachments && smtpAttachments.length > 0);
  const workerCount = hasNativeAttachments
    ? Math.min(2, Math.max(1, email.recipients.length))
    : Math.min(GROUP_SEND_CONCURRENCY, Math.max(1, email.recipients.length));
  await Promise.all(
    Array.from({ length: workerCount }, async () => {
      while (nextIdx < email.recipients.length) {
        const idx = nextIdx++;
        results[idx] = await deliverOne(email.recipients[idx]);
      }
    }),
  );

  let alreadySentCount = 0;
  let newlySentCount = 0;
  const newlySentSmtpMessageIds: string[] = [];
  const failed: { address: string; error: string }[] = [];
  const finalStatuses: { id: string; address: string; type: string; deliveryStatus: string }[] = [];

  for (const res of results) {
    if (res.alreadySent) alreadySentCount += 1;
    if (res.newlySent) {
      newlySentCount += 1;
      if (res.smtpMessageId) newlySentSmtpMessageIds.push(res.smtpMessageId);
    }
    if (res.failure) failed.push(res.failure);
    finalStatuses.push(res.status);
  }

  const extraSentMessageIds =
    alreadySentCount > 0 ? newlySentSmtpMessageIds : newlySentSmtpMessageIds.slice(1);

  const sentCount = alreadySentCount + newlySentCount;
  const fallbackNotice =
    effectiveMode === 'gmail_api'
      ? 'Sent via Gmail API fallback (SMTP not configured in Settings): each recipient received an individualized tracked copy without shared To/Cc Reply-All headers.'
      : null;

  return {
    emailId: email.id,
    sentCount,
    newlySentCount,
    alreadySentCount,
    failedCount: failed.length,
    partial: sentCount > 0 && failed.length > 0,
    deliveryMode: effectiveMode,
    individualTracking: true,
    hasSharedReplyAllHeaders: effectiveMode === 'smtp',
    fallbackNotice,
    failed,
    recipients: finalStatuses,
    extraSentMessageIds,
  };
}
