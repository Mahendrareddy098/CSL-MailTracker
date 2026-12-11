import { executeGoogleWebAuthFlow, getAuthenticatedDashboardUrl } from './lib/auth';
import type { ApiRequestMessage, ApiResponse } from './lib/messages';
import {
  clearSession,
  getApiConfig,
  getNotificationsEnabled,
  setHost,
  setSession,
} from './lib/storage';

const BASE_HEADERS: Record<string, string> = {
  Accept: 'application/json',
  'ngrok-skip-browser-warning': 'true',
  'X-Pinggy-No-Screen': 'true',
};

const NOTIFY_ALARM_NAME = 'csl-notify-poll';
const NOTIFY_LAST_SINCE_KEY = 'csl_notify_last_since';
const NOTIFY_SEEN_IDS_KEY = 'csl_notify_seen_ids';
const NOTIFY_TARGETS_KEY = 'csl_notify_targets';

type SenderActivityEvent = {
  id: string;
  kind: 'open' | 'doc_view' | 'doc_download' | 'click';
  emailId: string;
  subject: string;
  recipient: string;
  detail: string;
  occurredAt: string;
};

type NotificationTarget = {
  emailId: string;
  host: string;
};

/**
 * Manages Chrome MV3 alarm polling, desktop notification rendering, and click
 * navigation directly to the matching email inside the CSL dashboard.
 */
class SenderNotificationService {
  private pollInFlight: Promise<void> | null = null;

  ensureAlarm(): void {
    try {
      chrome.alarms.create(NOTIFY_ALARM_NAME, {
        delayInMinutes: 0.5,
        periodInMinutes: 0.5,
      });
    } catch (err) {
      console.warn('[CSL-BG] Unable to create notification alarm:', err);
    }
  }

  private resolveNotificationIconUrl(): string {
    const icons = chrome.runtime.getManifest().icons ?? {};
    const path = icons['128'] || icons['48'] || icons['32'] || icons['16'] || 'assets/icon.png';
    return chrome.runtime.getURL(path);
  }

  private formatNotificationCopy(ev: SenderActivityEvent): { title: string; message: string } {
    const subject = ev.subject || 'Tracked Email';
    switch (ev.kind) {
      case 'doc_download':
        return {
          title: `Document Downloaded · ${subject}`,
          message: `${ev.recipient} downloaded ${ev.detail}`,
        };
      case 'doc_view':
        return {
          title: `Document Viewed · ${subject}`,
          message: `${ev.recipient} opened ${ev.detail}`,
        };
      case 'click':
        return {
          title: `Link Clicked · ${subject}`,
          message: `${ev.recipient} clicked ${ev.detail}`,
        };
      case 'open':
      default:
        return {
          title: `Email Opened · ${subject}`,
          message: `${ev.recipient} opened via ${ev.detail}`,
        };
    }
  }

  async pollAndNotify(): Promise<void> {
    if (this.pollInFlight) return this.pollInFlight;
    this.pollInFlight = this.runPoll().finally(() => {
      this.pollInFlight = null;
    });
    return this.pollInFlight;
  }

  private async runPoll(): Promise<void> {
    const [enabled, cfg, state] = await Promise.all([
      getNotificationsEnabled(),
      getApiConfig(),
      chrome.storage.local.get([NOTIFY_LAST_SINCE_KEY, NOTIFY_SEEN_IDS_KEY, NOTIFY_TARGETS_KEY]),
    ]);

    if (!enabled || !cfg.token) return;

    const lastSince =
      typeof state[NOTIFY_LAST_SINCE_KEY] === 'string' && state[NOTIFY_LAST_SINCE_KEY]
        ? state[NOTIFY_LAST_SINCE_KEY]
        : null;

    // Seed watermark on initial run without flooding historical notifications.
    if (!lastSince) {
      await chrome.storage.local.set({ [NOTIFY_LAST_SINCE_KEY]: new Date().toISOString() });
      return;
    }

    let res: Response;
    try {
      res = await fetch(
        `${cfg.host}/api/emails/events?since=${encodeURIComponent(lastSince)}`,
        {
          method: 'GET',
          headers: {
            ...BASE_HEADERS,
            Authorization: `Bearer ${cfg.token}`,
          },
        },
      );
    } catch {
      return;
    }

    if (res.status === 401) {
      await clearSession();
      return;
    }
    if (!res.ok) return;

    const payload = (await res.json().catch(() => null)) as {
      events?: SenderActivityEvent[];
      serverTime?: string;
    } | null;
    if (!payload) return;

    const seenList: string[] = Array.isArray(state[NOTIFY_SEEN_IDS_KEY])
      ? state[NOTIFY_SEEN_IDS_KEY]
      : [];
    const seenSet = new Set(seenList);
    const targets: Record<string, NotificationTarget> =
      state[NOTIFY_TARGETS_KEY] && typeof state[NOTIFY_TARGETS_KEY] === 'object'
        ? { ...state[NOTIFY_TARGETS_KEY] }
        : {};

    const events = Array.isArray(payload.events) ? payload.events : [];
    const iconUrl = this.resolveNotificationIconUrl();

    for (const ev of events.slice(0, 5)) {
      if (!ev?.id || !ev?.emailId || seenSet.has(ev.id)) continue;
      seenSet.add(ev.id);

      const notifId = `csl-${ev.id}-${Date.now()}`;
      const copy = this.formatNotificationCopy(ev);
      targets[notifId] = { emailId: ev.emailId, host: cfg.host };

      try {
        chrome.notifications.create(
          notifId,
          {
            type: 'basic',
            iconUrl,
            title: copy.title,
            message: copy.message,
            contextMessage: 'Click to open in CSL - MailTracker',
            priority: 1,
          },
          () => {
            if (chrome.runtime.lastError) {
              console.warn('[CSL-BG] Notification create failed:', chrome.runtime.lastError.message);
            }
          },
        );
      } catch (err) {
        console.warn('[CSL-BG] Notification create error:', err);
      }
    }

    // Keep bounded history in chrome.storage.local
    const trimmedSeen = Array.from(seenSet).slice(-80);
    const targetEntries = Object.entries(targets).slice(-40);
    const nextSince =
      events.length > 0
        ? events[events.length - 1].occurredAt
        : payload.serverTime || new Date().toISOString();

    await chrome.storage.local.set({
      [NOTIFY_LAST_SINCE_KEY]: nextSince,
      [NOTIFY_SEEN_IDS_KEY]: trimmedSeen,
      [NOTIFY_TARGETS_KEY]: Object.fromEntries(targetEntries),
    });
  }

  async handleNotificationClick(notificationId: string): Promise<void> {
    const [stored, cfg] = await Promise.all([
      chrome.storage.local.get(NOTIFY_TARGETS_KEY),
      getApiConfig(),
    ]);
    const targets: Record<string, NotificationTarget> =
      stored[NOTIFY_TARGETS_KEY] && typeof stored[NOTIFY_TARGETS_KEY] === 'object'
        ? stored[NOTIFY_TARGETS_KEY]
        : {};

    const target = targets[notificationId];
    if (target?.emailId) {
      const host = target.host || cfg.host;
      const returnTo = `/emails?emailId=${encodeURIComponent(target.emailId)}`;
      const url = await getAuthenticatedDashboardUrl(host, cfg.token, returnTo);
      await chrome.tabs.create({ url });
      delete targets[notificationId];
      await chrome.storage.local.set({ [NOTIFY_TARGETS_KEY]: targets });
    }

    try {
      chrome.notifications.clear(notificationId, () => {});
    } catch {
      // Ignore notification clear errors
    }
  }

  async clearNotificationTarget(notificationId: string): Promise<void> {
    const stored = await chrome.storage.local.get(NOTIFY_TARGETS_KEY);
    const targets: Record<string, NotificationTarget> =
      stored[NOTIFY_TARGETS_KEY] && typeof stored[NOTIFY_TARGETS_KEY] === 'object'
        ? stored[NOTIFY_TARGETS_KEY]
        : {};
    if (targets[notificationId]) {
      delete targets[notificationId];
      await chrome.storage.local.set({ [NOTIFY_TARGETS_KEY]: targets });
    }
  }
}

/**
 * Coordinates extension API calls, OAuth login deduplication, and runtime message dispatch.
 */
class ExtensionBackgroundService {
  private inFlightGoogleSignIn: Promise<ApiResponse<{ token: string; username: string }>> | null = null;

  constructor(private readonly notifier: SenderNotificationService) {}

  async handleGoogleSignIn(host: string): Promise<ApiResponse<{ token: string; username: string }>> {
    if (this.inFlightGoogleSignIn) {
      return this.inFlightGoogleSignIn;
    }

    this.inFlightGoogleSignIn = (async () => {
      try {
        await setHost(host);
        const result = await executeGoogleWebAuthFlow(host);
        if (result.ok === false) {
          return { ok: false, status: 400, error: result.error };
        }
        await setSession(result.token, result.username);
        await chrome.storage.local.set({ [NOTIFY_LAST_SINCE_KEY]: new Date().toISOString() });
        this.notifier.ensureAlarm();
        return {
          ok: true,
          status: 200,
          data: { token: result.token, username: result.username },
        };
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        return { ok: false, status: 0, error: msg };
      } finally {
        this.inFlightGoogleSignIn = null;
      }
    })();

    return this.inFlightGoogleSignIn;
  }

  async apiFetch<T>(
    label: string,
    path: string,
    init: { method?: string; body?: string; contentType?: string } = {},
  ): Promise<ApiResponse<T>> {
    const cfg = await getApiConfig();
    const url = `${cfg.host}${path}`;
    const method = init.method ?? 'GET';

    console.log(`[CSL-BG] ${label} -> ${method} ${url} | hasToken: ${Boolean(cfg.token)}`);

    const headers: Record<string, string> = { ...BASE_HEADERS };
    if (init.contentType) {
      headers['Content-Type'] = init.contentType;
    }
    if (cfg.token) {
      headers['Authorization'] = `Bearer ${cfg.token}`;
    }

    try {
      const res = await fetch(url, {
        method,
        headers,
        body: init.body,
      });

      if (res.status === 401) {
        await clearSession();
        console.error('[CSL - MailTracker] Session expired or invalid. Sign in again from the extension popup.');
      }

      if (!res.ok) {
        const errorText = await res.text().catch(() => '');
        console.error(`[CSL-BG] ${label} <- Error ${res.status}`, errorText.slice(0, 200));
        return {
          ok: false,
          status: res.status,
          error: errorText || `HTTP ${res.status}`,
        };
      }

      const data = (await res.json()) as T;
      return { ok: true, status: res.status, data };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      console.error(`[CSL-BG] ${label} <- Network error`, err, '| URL was:', url);
      return { ok: false, status: 0, error: message };
    }
  }

  async handleMessage(message: ApiRequestMessage): Promise<ApiResponse<unknown>> {
    switch (message.type) {
      case 'CSL_REGISTER_EMAIL': {
        const cfg = await getApiConfig();
        const { subject, recipient, sender, documentIds } = message.payload;
        return this.apiFetch('registerEmail', '/api/emails', {
          method: 'POST',
          contentType: 'application/json',
          body: JSON.stringify({
            subject,
            recipient,
            sender,
            host: cfg.host,
            ...(documentIds && documentIds.length > 0 ? { documentIds } : {}),
          }),
        });
      }
      case 'CSL_UPLOAD_DOCUMENT': {
        return this.apiFetch('uploadDocument', '/api/documents', {
          method: 'POST',
          contentType: 'application/json',
          body: JSON.stringify(message.payload),
        });
      }
      case 'CSL_SEND_GROUP_EMAIL': {
        const cfg = await getApiConfig();
        return this.apiFetch('sendGroupEmail', '/api/emails/send', {
          method: 'POST',
          contentType: 'application/json',
          body: JSON.stringify({ ...message.payload, host: cfg.host }),
        });
      }
      case 'CSL_FETCH_TRACKING_DATA': {
        const { subject, senderViewing } = message.payload;
        void this.notifier.pollAndNotify();
        return this.apiFetch(
          'fetchTrackingData',
          `/api/emails/search?subject=${encodeURIComponent(subject)}${senderViewing ? '&senderViewing=1' : ''}`,
        );
      }
      case 'CSL_DELETE_LATEST_VIEW': {
        const { emailId } = message.payload;
        return this.apiFetch(
          'deleteLatestTrackingView',
          `/api/emails/${encodeURIComponent(emailId)}/views/latest`,
          { method: 'DELETE' },
        );
      }
      case 'CSL_FETCH_ALL_STATUSES': {
        void this.notifier.pollAndNotify();
        return this.apiFetch('fetchAllTrackingStatuses', '/api/emails');
      }
      case 'CSL_GOOGLE_SIGN_IN': {
        return this.handleGoogleSignIn(message.payload.host);
      }
    }
  }
}

const notifier = new SenderNotificationService();
const backgroundService = new ExtensionBackgroundService(notifier);

console.log('[CSL-BG] Service worker initialized');

// Register all MV3 event listeners synchronously at top level.
chrome.runtime.onInstalled.addListener(() => {
  notifier.ensureAlarm();
});

chrome.runtime.onStartup.addListener(() => {
  notifier.ensureAlarm();
  void notifier.pollAndNotify();
});

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === NOTIFY_ALARM_NAME) {
    void notifier.pollAndNotify();
  }
});

chrome.notifications.onClicked.addListener((notificationId) => {
  void notifier.handleNotificationClick(notificationId);
});

chrome.notifications.onClosed.addListener((notificationId) => {
  void notifier.clearNotificationTarget(notificationId);
});

chrome.runtime.onMessage.addListener((message: ApiRequestMessage, _sender, sendResponse) => {
  if (!message || typeof message.type !== 'string' || !message.type.startsWith('CSL_')) {
    return false;
  }

  backgroundService
    .handleMessage(message)
    .then((response) => sendResponse(response))
    .catch((err) => {
      const msg = err instanceof Error ? err.message : String(err);
      sendResponse({ ok: false, status: 0, error: msg } satisfies ApiResponse<never>);
    });

  return true;
});

notifier.ensureAlarm();
