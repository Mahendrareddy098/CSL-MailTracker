import { getApiConfigSync, getApiConfig, isExtensionContextValid } from './storage';
import type { ApiRequestMessage, ApiResponse, GroupAttachmentPayload } from './messages';

function apiUrl(path: string): string {
  return `${getApiConfigSync().host}${path}`;
}

function sendToBackground<T>(message: ApiRequestMessage, timeoutMs = 8000): Promise<ApiResponse<T>> {
  if (!isExtensionContextValid()) {
    return Promise.resolve({
      ok: false,
      status: 0,
      error: 'Extension context invalidated — refresh Gmail tab (Ctrl+R)',
    });
  }
  return new Promise((resolve) => {
    let settled = false;
    const finish = (response: ApiResponse<T>) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(response);
    };
    const timer = setTimeout(() => {
      finish({ ok: false, status: 0, error: 'Background request timed out' });
    }, timeoutMs);

    try {
      chrome.runtime.sendMessage(message, (response?: ApiResponse<T>) => {
        const err = chrome.runtime.lastError;
        if (err) {
          finish({ ok: false, status: 0, error: err.message || 'Extension background error' });
          return;
        }
        if (!response) {
          finish({ ok: false, status: 0, error: 'No response from background service worker' });
          return;
        }
        finish(response);
      });
    } catch (err) {
      finish({
        ok: false,
        status: 0,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  });
}

export type RegisteredDocumentLink = {
  documentId: string;
  linkId: string;
  filename: string;
  sizeBytes: number;
  url: string;
};

export type RegisterEmailResponseData = {
  id: string | null;
  emailRecordId?: string;
  trackingAllowed?: boolean;
  trackingStatus?: 'TRACKED' | 'OPT_OUT';
  preferenceUrl?: string | null;
  preferenceFooterHtml?: string | null;
  documentLinks?: RegisteredDocumentLink[];
};

export type RegisterEmailResult =
  | { ok: true; data: RegisterEmailResponseData | RegisterEmailResponseData[] }
  | { ok: false; status: number; error: string };

export async function registerEmailDetailed(
  subject: string,
  recipient: string,
  sender: string,
  documentIds?: string[],
): Promise<RegisterEmailResult> {
  // Refresh cached host+token in content script so getPixelUrl/rewriteLinks use the freshest host.
  const cfg = await getApiConfig();
  const url = `${cfg.host}/api/emails`;
  console.log('[CSL] registerEmail -> POST', url, '| host:', cfg.host, '| hasToken:', Boolean(cfg.token));

  if (!cfg.token) {
    return {
      ok: false,
      status: 401,
      error: 'Not signed in — open the extension popup and sign in with Google.',
    };
  }

  const res = await sendToBackground<RegisterEmailResponseData | RegisterEmailResponseData[]>({
    type: 'CSL_REGISTER_EMAIL',
    payload: {
      subject,
      recipient,
      sender,
      ...(documentIds && documentIds.length > 0 ? { documentIds } : {}),
    },
  });

  if (res.ok && res.data) {
    const ids = Array.isArray(res.data)
      ? res.data.map((e) => e.id ?? e.emailRecordId ?? 'opt_out')
      : [res.data.id ?? res.data.emailRecordId ?? 'opt_out'];
    console.log('[CSL] registerEmail <- OK', ids);
    return { ok: true, data: res.data };
  }

  const rawError = 'error' in res ? res.error : 'Unknown error';
  const errorMsg =
    res.status === 401
      ? 'Session expired — sign in again from the extension popup.'
      : rawError;
  if (res.status > 0) {
    console.error('[CSL] registerEmail <- Error', res.status, errorMsg);
  } else {
    console.error('[CSL] registerEmail <- Network error', errorMsg, '| URL was:', url);
  }
  return { ok: false, status: res.status, error: errorMsg };
}

export async function registerEmail(subject: string, recipient: string, sender: string): Promise<{ id: string | null } | { id: string | null }[] | null> {
  const result = await registerEmailDetailed(subject, recipient, sender);
  return result.ok ? result.data : null;
}

export type UploadedDocument = {
  id: string;
  filename: string;
  contentType: string;
  sizeBytes: number;
};

export async function uploadDocument(
  file: GroupAttachmentPayload,
): Promise<UploadedDocument | null> {
  const res = await sendToBackground<UploadedDocument>(
    {
      type: 'CSL_UPLOAD_DOCUMENT',
      payload: file,
    },
    30000,
  );
  if (res.ok && res.data?.id) {
    return res.data;
  }
  console.warn('[CSL] uploadDocument failed:', 'error' in res ? res.error : res.status);
  return null;
}

export type GroupSendPayload = {
  subject: string;
  to: string[];
  cc: string[];
  bcc: string[];
  html: string;
  sender: string;
  idempotencyKey?: string;
  attachments?: GroupAttachmentPayload[];
  documentIds?: string[];
};

export type GroupSendResult =
  | {
      ok: true;
      emailId: string;
      sentCount: number;
      failedCount: number;
      partial: boolean;
      deliveryMode: 'smtp' | 'gmail_api';
      fallbackNotice: string | null;
      optedOutCount?: number;
    }
  | { ok: false; status: number; error: string };

export async function sendGroupEmail(payload: GroupSendPayload): Promise<GroupSendResult> {
  const cfg = await getApiConfig();
  console.log('[CSL] sendGroupEmail -> POST', `${cfg.host}/api/emails/send`, '| recipients:', payload.to.length + payload.cc.length + payload.bcc.length);

  const timeoutMs = payload.attachments && payload.attachments.length > 0 ? 120000 : 60000;
  const res = await sendToBackground<{
    emailId: string;
    sentCount: number;
    failedCount?: number;
    partial?: boolean;
    deliveryMode?: 'smtp' | 'gmail_api';
    fallbackNotice?: string | null;
    recipients?: { trackingStatus?: string }[];
  }>({
    type: 'CSL_SEND_GROUP_EMAIL',
    payload,
  }, timeoutMs);

  if (res.ok && res.data) {
    const optedOutCount = Array.isArray(res.data.recipients)
      ? res.data.recipients.filter((r) => r.trackingStatus === 'OPT_OUT').length
      : 0;
    console.log('[CSL] sendGroupEmail <- OK', res.data.emailId, '| sentCount:', res.data.sentCount, '| mode:', res.data.deliveryMode, '| optedOutCount:', optedOutCount);
    return {
      ok: true,
      emailId: res.data.emailId,
      sentCount: res.data.sentCount,
      failedCount: res.data.failedCount ?? 0,
      partial: Boolean(res.data.partial),
      deliveryMode: res.data.deliveryMode === 'smtp' ? 'smtp' : 'gmail_api',
      fallbackNotice: res.data.fallbackNotice ?? null,
      optedOutCount,
    };
  }

  const errorMsg = 'error' in res ? res.error : 'Unknown error';
  console.warn('[CSL] sendGroupEmail <-', res.status, errorMsg);
  return { ok: false, status: res.status, error: errorMsg };
}

export function getPixelUrl(emailId: string): string {
  return apiUrl(`/api/track/${emailId}.gif`);
}

export type TrackedDocumentSummary = {
  id: string;
  filename: string;
  sizeBytes: number;
  viewsCount: number;
  downloadsCount: number;
  totalDurationSeconds: number;
  perRecipient: {
    recipientAddress: string | null;
    viewsCount: number;
    durationSeconds: number;
    pagesViewedCount?: number;
    totalPages?: number;
    downloaded: boolean;
    lastViewedAt: string | null;
  }[];
};

export type TrackingData = {
  id: string;
  subject: string;
  sender: string;
  recipient: string;
  totalViews: number;
  applePrefetchViews?: number;
  uniqueIps: number;
  lastView: string | null;
  views: {
    viewedAt: string;
    ipAddress: string | null;
    userAgent: string | null;
    city?: string | null;
    region?: string | null;
    country?: string | null;
    browser?: string | null;
    os?: string | null;
    device?: string | null;
    category?: string | null;
  }[];
  documents?: TrackedDocumentSummary[];
};

export async function fetchTrackingData(
  subject: string,
  senderViewing = false,
): Promise<TrackingData | null> {
  const cfg = await getApiConfig();
  const url = `${cfg.host}/api/emails/search?subject=${encodeURIComponent(subject)}${senderViewing ? '&senderViewing=1' : ''}`;
  console.log('[CSL] fetchTrackingData ->', url, '| hasToken:', Boolean(cfg.token));

  const res = await sendToBackground<TrackingData | null>({
    type: 'CSL_FETCH_TRACKING_DATA',
    payload: { subject, senderViewing },
  });

  if (res.ok) {
    console.log('[CSL] fetchTrackingData <- OK views:', res.data?.totalViews);
    return res.data;
  }

  const errorMsg = 'error' in res ? res.error : 'Unknown error';
  if (res.status > 0) {
    console.warn('[CSL] fetchTrackingData <-', res.status);
  } else {
    console.error('[CSL] fetchTrackingData <- Network error', errorMsg, '| URL was:', url);
  }
  return null;
}

export async function deleteLatestTrackingView(emailId: string): Promise<boolean> {
  const res = await sendToBackground<{ deleted: number }>({
    type: 'CSL_DELETE_LATEST_VIEW',
    payload: { emailId },
  });
  return res.ok;
}

export type EmailStatus = { subject: string; viewCount: number };

export async function fetchAllTrackingStatuses(): Promise<EmailStatus[] | null> {
  const res = await sendToBackground<{ subject: string; views: { browser?: string | null }[] }[]>({
    type: 'CSL_FETCH_ALL_STATUSES',
  });
  if (!res.ok || !Array.isArray(res.data)) return null;
  return res.data.map((e) => ({
    subject: e.subject,
    viewCount: Array.isArray(e.views)
      ? e.views.filter((v) => v?.browser !== 'Sender proxy').length
      : 0,
  }));
}