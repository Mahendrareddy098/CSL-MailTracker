import type { ViewCategory } from './ua-parser';

export type { ViewCategory };

export type EmailRecipient = {
  id: string;
  address: string;
  type: string;
  deliveryStatus?: string;
  trackingStatus?: string;
  sentAt?: Date | null;
  deliveryError?: string | null;
};

export type StatusFilter = 'all' | 'tracked' | 'opt_out';

export type ViewLog = {
  id: string;
  viewedAt: Date;
  ipAddress: string | null;
  userAgent: string | null;
  city?: string | null;
  region?: string | null;
  country?: string | null;
  browser?: string | null;
  os?: string | null;
  device?: string | null;
  isSenderOpen?: boolean;
  recipientId?: string | null;
  recipientAddress?: string | null;
};

export type ClickLog = {
  id: string;
  clickedAt: Date;
  url: string;
  ipAddress: string | null;
  userAgent: string | null;
  browser?: string | null;
  os?: string | null;
  device?: string | null;
  recipientId?: string | null;
  recipientAddress?: string | null;
};

export type EmailDocumentView = {
  id: string;
  linkId: string;
  recipientId: string | null;
  viewedAt: Date;
  durationSeconds: number;
  pagesViewedCount?: number;
  totalPages?: number;
  viewedPages?: number[];
  downloaded: boolean;
  downloadedAt: Date | null;
  ipAddress: string | null;
  browser: string | null;
  os: string | null;
  device: string | null;
};

export type EmailDocumentLink = {
  id: string;
  recipientId: string | null;
  recipientAddress: string | null;
};

export type EmailDocument = {
  id: string;
  filename: string;
  contentType: string;
  sizeBytes: number;
  links: EmailDocumentLink[];
  views: EmailDocumentView[];
};

export type Email = {
  id: string;
  subject: string;
  recipient: string;
  sender: string;
  deliveryMode?: string;
  createdAt: Date;
  recipients?: EmailRecipient[];
  views: ViewLog[];
  clicks: ClickLog[];
  documents?: EmailDocument[];
};

export type SortKey = 'createdAt' | 'views' | 'subject' | 'recipient';
export type SortDir = 'asc' | 'desc';

export type DashboardStats = {
  totalEmails: number;
  totalViews: number;
  confirmedViews: number;
  proxyViews: number;
  senderViews: number;
  unknownViews: number;
  totalClicks: number;
  uniqueIps: number;
  avgViewsPerEmail: number;
  viewsToday: number;
  confirmedViewsToday: number;
  emailsToday: number;
};

export type IpGroup = {
  ip: string;
  recipientAddress?: string | null;
  views: ViewLog[];
  lastSeen: Date;
  userAgent: string;
  browser?: string | null;
  hasSenderOpen: boolean;
};
