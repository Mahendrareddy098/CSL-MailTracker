import { prisma } from './client';

function normalizeIp(ip: string | null | undefined): string | null {
  if (!ip) return null;
  const normalized = ip.trim().toLowerCase().replace(/^\[|\]$/g, '');
  return normalized.startsWith('::ffff:') ? normalized.slice(7) : normalized;
}

function isLocalIp(ip: string | null): boolean {
  const value = normalizeIp(ip);
  if (!value) return false;
  return value === '::1'
    || value === 'localhost'
    || value.startsWith('127.')
    || value.startsWith('10.')
    || value.startsWith('192.168.')
    || /^172\.(1[6-9]|2\d|3[01])\./.test(value)
    || value.startsWith('fc')
    || value.startsWith('fd')
    || value.startsWith('fe80:');
}

function hideSenderViews<T extends { senderIp: string | null; createdAt: Date; views: { ipAddress: string | null; viewedAt: Date }[] }>(email: T): T {
  const senderIp = normalizeIp(email.senderIp);
  if (!senderIp) return email;
  const SUPPRESS_WINDOW_MS = 60_000;
  return {
    ...email,
    views: email.views.filter((view) => {
      if (normalizeIp(view.ipAddress) !== senderIp) return true;
      // Only suppress the view if it happened within 60 s of email creation
      // (the compose-preview window). Real recipients who share the sender's IP
      // will still be counted after that window.
      const age = view.viewedAt.getTime() - email.createdAt.getTime();
      return age >= SUPPRESS_WINDOW_MS;
    }),
  };
}

export const dbConnector = {
  async createEmail(data: { userId: string; subject: string; recipient: string; sender: string; senderIp?: string | null }) {
    return prisma.email.create({ data });
  },

  async createEmailWithRecipients(data: {
    userId: string;
    subject: string;
    recipient: string;
    sender: string;
    senderIp?: string | null;
    idempotencyKey?: string | null;
    deliveryMode?: string;
    recipients: { address: string; type: 'to' | 'cc' | 'bcc' }[];
  }) {
    return prisma.email.create({
      data: {
        userId: data.userId,
        subject: data.subject,
        recipient: data.recipient,
        sender: data.sender,
        senderIp: data.senderIp,
        idempotencyKey: data.idempotencyKey ?? null,
        deliveryMode: data.deliveryMode ?? 'shared_pixel',
        recipients: {
          create: data.recipients.map((r) => ({ address: r.address, type: r.type })),
        },
      },
      include: { recipients: { orderBy: { createdAt: 'asc' } } },
    });
  },

  async findEmailByIdempotencyKey(userId: string, idempotencyKey: string) {
    return prisma.email.findFirst({
      where: { userId, idempotencyKey },
      include: { recipients: { orderBy: { createdAt: 'asc' } } },
    });
  },

  async markRecipientSent(recipientId: string, messageId?: string | null) {
    return prisma.emailRecipient.update({
      where: { id: recipientId },
      data: {
        deliveryStatus: 'sent',
        sentAt: new Date(),
        messageId: messageId ?? null,
        deliveryError: null,
      },
    });
  },

  async markRecipientFailed(recipientId: string, errorMessage: string) {
    return prisma.emailRecipient.update({
      where: { id: recipientId },
      data: {
        deliveryStatus: 'failed',
        deliveryError: errorMessage.slice(0, 500),
      },
    });
  },

  async getEmailById(id: string) {
    return prisma.email.findUnique({
      where: { id },
      include: {
        recipients: { orderBy: { createdAt: 'asc' } },
        views: { include: { recipient: { select: { address: true } } } },
        clicks: { include: { recipient: { select: { address: true } } } },
      },
    });
  },

  async getEmailRecipientById(id: string) {
    return prisma.emailRecipient.findUnique({
      where: { id },
      include: { email: true },
    });
  },

  /** Returns emails belonging to a specific user only. */
  async getAllEmails(userId: string) {
    const emails = await prisma.email.findMany({
      where: { userId },
      include: {
        recipients: { orderBy: { createdAt: 'asc' } },
        views: { include: { recipient: { select: { address: true } } } },
        clicks: { include: { recipient: { select: { address: true } } } },
        documents: {
          orderBy: { createdAt: 'asc' },
          include: {
            links: true,
            views: { orderBy: { viewedAt: 'desc' } },
          },
        },
      },
      orderBy: { createdAt: 'desc' },
    });
    return emails.map(hideSenderViews);
  },

  /** Searches emails scoped to a specific user (prefers exact subject match). */
  async searchEmails(userId: string, subject: string) {
    const include = {
      recipients: { orderBy: { createdAt: 'asc' as const } },
      views: {
        orderBy: { viewedAt: 'desc' as const },
        include: { recipient: { select: { address: true } } },
      },
      clicks: {
        orderBy: { clickedAt: 'desc' as const },
        include: { recipient: { select: { address: true } } },
      },
    };

    let emails = await prisma.email.findMany({
      where: {
        userId,
        subject: { equals: subject, mode: 'insensitive' },
      },
      include,
      orderBy: { createdAt: 'desc' },
      take: 1,
    });

    if (emails.length === 0) {
      emails = await prisma.email.findMany({
        where: {
          userId,
          subject: { contains: subject, mode: 'insensitive' },
        },
        include,
        orderBy: { createdAt: 'desc' },
        take: 1,
      });
    }

    return emails.map(hideSenderViews);
  },

  async markViewAsSenderProxy(viewId: string) {
    return prisma.viewLog.update({
      where: { id: viewId },
      data: { browser: 'Sender proxy', os: 'Proxy', device: 'Image proxy' },
    });
  },

  /** Returns email statuses scoped to a specific user. */
  async getEmailStatuses(userId: string) {
    // Fetch views so we can apply the same sender-suppression logic as
    // getAllEmails, rather than using _count which counts raw DB rows.
    const emails = await prisma.email.findMany({
      where: { userId },
      select: {
        subject: true,
        createdAt: true,
        senderIp: true,
        views: { select: { ipAddress: true, viewedAt: true } },
      },
      orderBy: { createdAt: 'desc' },
    });
    return emails.map((e) => {
      const filtered = hideSenderViews(e);
      return { subject: e.subject, _count: { views: filtered.views.length } };
    });
  },

  async logEmailView(
    emailId: string,
    data: {
      recipientId?: string;
      ipAddress?: string;
      userAgent?: string;
      city?: string;
      region?: string;
      country?: string;
      browser?: string;
      os?: string;
      device?: string;
    }
  ) {
    return prisma.viewLog.create({
      data: { emailId, ...data },
    });
  },

  async logEmailClick(
    emailId: string,
    data: {
      recipientId?: string;
      url: string;
      ipAddress?: string;
      userAgent?: string;
      browser?: string;
      os?: string;
      device?: string;
    }
  ) {
    return prisma.clickLog.create({
      data: { emailId, ...data },
    });
  },

  async deleteRecentViews(emailId: string, since: Date) {
    return prisma.viewLog.deleteMany({
      where: {
        emailId,
        viewedAt: { gte: since },
      },
    });
  },

  // --- Users & sessions ---

  async createUser(data: { username: string; passwordHash: string; apiToken: string }) {
    return prisma.user.create({ data });
  },

  async getUserByUsername(username: string) {
    return prisma.user.findUnique({ where: { username } });
  },

  async getUserById(id: string) {
    return prisma.user.findUnique({ where: { id } });
  },

  async findOrCreateGoogleUser(data: {
    googleSub: string;
    email: string;
    name?: string | null;
    avatarUrl?: string | null;
    googleRefreshTokenEnc?: string | null;
    googleScope?: string | null;
    fallbackPasswordHash: string;
    apiToken: string;
  }) {
    const cleanEmail = data.email.trim().toLowerCase();
    const bySub = await prisma.user.findFirst({ where: { googleSub: data.googleSub } });
    if (bySub) {
      return prisma.user.update({
        where: { id: bySub.id },
        data: {
          email: cleanEmail,
          name: data.name ?? bySub.name,
          avatarUrl: data.avatarUrl ?? bySub.avatarUrl,
          googleRefreshTokenEnc: data.googleRefreshTokenEnc ?? bySub.googleRefreshTokenEnc,
          googleScope: data.googleScope ?? bySub.googleScope,
        },
      });
    }

    const byEmail = await prisma.user.findFirst({
      where: {
        OR: [
          { email: { equals: cleanEmail, mode: 'insensitive' } },
          { username: { equals: cleanEmail, mode: 'insensitive' } },
        ],
      },
    });
    if (byEmail) {
      return prisma.user.update({
        where: { id: byEmail.id },
        data: {
          googleSub: data.googleSub,
          email: cleanEmail,
          name: data.name ?? byEmail.name,
          avatarUrl: data.avatarUrl ?? byEmail.avatarUrl,
          googleRefreshTokenEnc: data.googleRefreshTokenEnc ?? byEmail.googleRefreshTokenEnc,
          googleScope: data.googleScope ?? byEmail.googleScope,
        },
      });
    }

    return prisma.user.create({
      data: {
        username: cleanEmail,
        email: cleanEmail,
        googleSub: data.googleSub,
        name: data.name ?? null,
        avatarUrl: data.avatarUrl ?? null,
        googleRefreshTokenEnc: data.googleRefreshTokenEnc ?? null,
        googleScope: data.googleScope ?? null,
        passwordHash: data.fallbackPasswordHash,
        apiToken: data.apiToken,
      },
    });
  },

  async getUserByApiToken(apiToken: string) {
    return prisma.user.findUnique({ where: { apiToken } });
  },

  async getDefaultUser() {
    return prisma.user.findFirst({
      orderBy: { createdAt: 'asc' },
      select: { id: true, username: true },
    });
  },

  async getUserSmtpConfig(userId: string) {
    return prisma.user.findUnique({
      where: { id: userId },
      select: { smtpUser: true, smtpPassEnc: true },
    });
  },

  async getUserGmailOAuthConfig(userId: string) {
    return prisma.user.findUnique({
      where: { id: userId },
      select: { email: true, name: true, googleRefreshTokenEnc: true, googleScope: true },
    });
  },

  async clearUserGmailOAuthTokens(userId: string) {
    return prisma.user.update({
      where: { id: userId },
      data: { googleRefreshTokenEnc: null, googleScope: null },
      select: { id: true },
    });
  },

  async updateUserSmtpConfig(userId: string, smtpUser: string, smtpPassEnc: string) {
    return prisma.user.update({
      where: { id: userId },
      data: { smtpUser, smtpPassEnc },
      select: { smtpUser: true },
    });
  },

  async clearUserSmtpConfig(userId: string) {
    return prisma.user.update({
      where: { id: userId },
      data: { smtpUser: null, smtpPassEnc: null },
      select: { smtpUser: true },
    });
  },

  async createSession(data: { token: string; userId: string; expiresAt: Date }) {
    return prisma.session.create({ data });
  },

  async getSessionWithUser(token: string) {
    return prisma.session.findUnique({
      where: { token },
      include: { user: true },
    });
  },

  async deleteSession(token: string) {
    return prisma.session.deleteMany({ where: { token } });
  },

  // --- Tracked documents ---

  async createDocument(data: {
    id: string;
    userId: string;
    filename: string;
    contentType: string;
    sizeBytes: number;
    storagePath: string;
  }) {
    return prisma.document.create({ data });
  },

  async attachDocumentsAndCreateLinks(params: {
    userId: string;
    emailId: string;
    documentIds: string[];
    recipients: { id: string; address: string }[];
  }) {
    if (params.documentIds.length === 0) return [];
    const docs = await prisma.document.findMany({
      where: {
        id: { in: params.documentIds },
        userId: params.userId,
      },
    });
    if (docs.length === 0) return [];

    await prisma.document.updateMany({
      where: {
        id: { in: docs.map((d) => d.id) },
        userId: params.userId,
      },
      data: { emailId: params.emailId },
    });

    const createdLinks: {
      documentId: string;
      filename: string;
      sizeBytes: number;
      recipientId: string | null;
      recipientAddress: string | null;
      linkId: string;
    }[] = [];

    for (const doc of docs) {
      if (params.recipients.length === 0) {
        const existingShared = await prisma.documentLink.findFirst({
          where: { documentId: doc.id, emailId: params.emailId, recipientId: null },
        });
        const link =
          existingShared ??
          (await prisma.documentLink.create({
            data: {
              documentId: doc.id,
              emailId: params.emailId,
              recipientId: null,
              recipientAddress: null,
            },
          }));
        createdLinks.push({
          documentId: doc.id,
          filename: doc.filename,
          sizeBytes: doc.sizeBytes,
          recipientId: null,
          recipientAddress: null,
          linkId: link.id,
        });
      } else {
        for (const rec of params.recipients) {
          const link = await prisma.documentLink.upsert({
            where: {
              documentId_recipientId: {
                documentId: doc.id,
                recipientId: rec.id,
              },
            },
            create: {
              documentId: doc.id,
              emailId: params.emailId,
              recipientId: rec.id,
              recipientAddress: rec.address,
            },
            update: {
              emailId: params.emailId,
              recipientAddress: rec.address,
            },
          });
          createdLinks.push({
            documentId: doc.id,
            filename: doc.filename,
            sizeBytes: doc.sizeBytes,
            recipientId: rec.id,
            recipientAddress: rec.address,
            linkId: link.id,
          });
        }
      }
    }

    return createdLinks;
  },

  async getDocumentLinkByToken(token: string) {
    return prisma.documentLink.findUnique({
      where: { id: token },
      include: {
        document: true,
        email: {
          select: {
            id: true,
            userId: true,
            subject: true,
            sender: true,
            senderIp: true,
            createdAt: true,
          },
        },
        recipient: { select: { id: true, address: true } },
      },
    });
  },

  async logDocumentView(data: {
    documentId: string;
    linkId: string;
    recipientId?: string | null;
    ipAddress?: string;
    userAgent?: string;
    browser?: string;
    os?: string;
    device?: string;
  }) {
    return prisma.documentView.create({
      data: {
        documentId: data.documentId,
        linkId: data.linkId,
        recipientId: data.recipientId ?? null,
        ipAddress: data.ipAddress,
        userAgent: data.userAgent,
        browser: data.browser,
        os: data.os,
        device: data.device,
      },
    });
  },

  async updateDocumentViewDuration(viewId: string, linkId: string, durationSeconds: number) {
    const existing = await prisma.documentView.findFirst({
      where: { id: viewId, linkId },
      select: { id: true, durationSeconds: true },
    });
    if (!existing) return null;
    const bounded = Math.max(existing.durationSeconds, Math.min(Math.round(durationSeconds), 86_400));
    return prisma.documentView.update({
      where: { id: existing.id },
      data: { durationSeconds: bounded },
    });
  },

  async markDocumentDownloaded(params: {
    linkId: string;
    documentId: string;
    recipientId?: string | null;
    viewId?: string | null;
    ipAddress?: string;
    userAgent?: string;
    browser?: string;
    os?: string;
    device?: string;
  }) {
    if (params.viewId) {
      const existing = await prisma.documentView.findFirst({
        where: { id: params.viewId, linkId: params.linkId },
        select: { id: true },
      });
      if (existing) {
        return prisma.documentView.update({
          where: { id: existing.id },
          data: { downloaded: true, downloadedAt: new Date() },
        });
      }
    }

    const recent = await prisma.documentView.findFirst({
      where: {
        linkId: params.linkId,
        viewedAt: { gte: new Date(Date.now() - 30 * 60_000) },
      },
      orderBy: { viewedAt: 'desc' },
      select: { id: true },
    });

    if (recent) {
      return prisma.documentView.update({
        where: { id: recent.id },
        data: { downloaded: true, downloadedAt: new Date() },
      });
    }

    return prisma.documentView.create({
      data: {
        documentId: params.documentId,
        linkId: params.linkId,
        recipientId: params.recipientId ?? null,
        downloaded: true,
        downloadedAt: new Date(),
        ipAddress: params.ipAddress,
        userAgent: params.userAgent,
        browser: params.browser,
        os: params.os,
        device: params.device,
      },
    });
  },
};
