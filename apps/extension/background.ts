import { clearSession, getApiConfig, setHost, setSession } from './lib/storage';
import { executeGoogleWebAuthFlow } from './lib/auth';
import type { ApiRequestMessage, ApiResponse } from './lib/messages';

console.log('[CSL-BG] Service worker initialized');

let inFlightGoogleSignIn: Promise<ApiResponse<{ token: string; username: string }>> | null = null;

async function handleGoogleSignIn(host: string): Promise<ApiResponse<{ token: string; username: string }>> {
  if (inFlightGoogleSignIn) {
    return inFlightGoogleSignIn;
  }

  inFlightGoogleSignIn = (async () => {
    try {
      await setHost(host);
      const result = await executeGoogleWebAuthFlow(host);
      if (result.ok === false) {
        return { ok: false, status: 400, error: result.error };
      }
      await setSession(result.token, result.username);
      return {
        ok: true,
        status: 200,
        data: { token: result.token, username: result.username },
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return { ok: false, status: 0, error: msg };
    } finally {
      inFlightGoogleSignIn = null;
    }
  })();

  return inFlightGoogleSignIn;
}

const BASE_HEADERS: Record<string, string> = {
  Accept: 'application/json',
  'ngrok-skip-browser-warning': 'true',
  'X-Pinggy-No-Screen': 'true',
};

async function apiFetch<T>(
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

async function handleMessage(message: ApiRequestMessage): Promise<ApiResponse<unknown>> {
  switch (message.type) {
    case 'CSL_REGISTER_EMAIL': {
      const cfg = await getApiConfig();
      const { subject, recipient, sender, documentIds } = message.payload;
      return apiFetch('registerEmail', '/api/emails', {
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
      return apiFetch('uploadDocument', '/api/documents', {
        method: 'POST',
        contentType: 'application/json',
        body: JSON.stringify(message.payload),
      });
    }
    case 'CSL_SEND_GROUP_EMAIL': {
      const cfg = await getApiConfig();
      return apiFetch('sendGroupEmail', '/api/emails/send', {
        method: 'POST',
        contentType: 'application/json',
        body: JSON.stringify({ ...message.payload, host: cfg.host }),
      });
    }
    case 'CSL_FETCH_TRACKING_DATA': {
      const { subject, senderViewing } = message.payload;
      return apiFetch(
        'fetchTrackingData',
        `/api/emails/search?subject=${encodeURIComponent(subject)}${senderViewing ? '&senderViewing=1' : ''}`,
      );
    }
    case 'CSL_DELETE_LATEST_VIEW': {
      const { emailId } = message.payload;
      return apiFetch(
        'deleteLatestTrackingView',
        `/api/emails/${encodeURIComponent(emailId)}/views/latest`,
        { method: 'DELETE' },
      );
    }
    case 'CSL_FETCH_ALL_STATUSES': {
      return apiFetch('fetchAllTrackingStatuses', '/api/emails');
    }
    case 'CSL_GOOGLE_SIGN_IN': {
      return handleGoogleSignIn(message.payload.host);
    }
  }
}

chrome.runtime.onMessage.addListener((message: ApiRequestMessage, _sender, sendResponse) => {
  if (!message || typeof message.type !== 'string' || !message.type.startsWith('CSL_')) {
    return false;
  }

  handleMessage(message)
    .then((response) => sendResponse(response))
    .catch((err) => {
      const msg = err instanceof Error ? err.message : String(err);
      sendResponse({ ok: false, status: 0, error: msg } satisfies ApiResponse<never>);
    });

  return true;
});
