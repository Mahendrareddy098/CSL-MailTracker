import { normalizeHost } from './storage';

const SKIP_HEADERS = {
  'Content-Type': 'application/json',
  'ngrok-skip-browser-warning': 'true',
  'X-Pinggy-No-Screen': 'true',
};

export type AuthResult =
  | { ok: true; token: string; username: string }
  | { ok: false; error: string };

async function authRequest(host: string, path: string, username: string, password: string): Promise<AuthResult> {
  const base = normalizeHost(host);
  try {
    const res = await fetch(`${base}${path}`, {
      method: 'POST',
      headers: SKIP_HEADERS,
      body: JSON.stringify({ username, password }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      return { ok: false, error: data?.error || `Request failed (${res.status})` };
    }
    if (!data?.apiToken) {
      return { ok: false, error: 'Server did not return an API token' };
    }
    return { ok: true, token: data.apiToken, username: data.user?.username || username };
  } catch {
    return { ok: false, error: 'Could not reach the server. Check the URL and try again.' };
  }
}

export function login(host: string, username: string, password: string): Promise<AuthResult> {
  return authRequest(host, '/api/auth/login', username, password);
}

export function register(host: string, username: string, password: string): Promise<AuthResult> {
  return authRequest(host, '/api/auth/register', username, password);
}

const GOOGLE_AUTH_TIMEOUT_MS = 120_000;
let inFlightGoogleAuth: Promise<AuthResult> | null = null;

function formatGoogleAuthError(rawMessage: string): string {
  const lower = rawMessage.toLowerCase();
  if (lower.includes('only one web auth flow')) {
    return 'A Google sign-in window is already open. Complete or close it, then try again.';
  }
  if (lower.includes('did not approve') || lower.includes('cancel') || lower.includes('closed')) {
    return 'Google sign-in was cancelled.';
  }
  if (lower.includes('timed out')) {
    return 'Google sign-in timed out. Please try again.';
  }
  return rawMessage || 'Google sign-in failed.';
}

function launchGoogleFlow(startUrl: string, timeoutMs = GOOGLE_AUTH_TIMEOUT_MS): Promise<string> {
  return new Promise((resolve, reject) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      reject(new Error('Google sign-in timed out. Please try again.'));
    }, timeoutMs);

    try {
      chrome.identity.launchWebAuthFlow(
        { url: startUrl, interactive: true },
        (callbackUrl) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);

          const err = chrome.runtime.lastError;
          if (err) {
            reject(new Error(formatGoogleAuthError(err.message || 'Google sign-in was cancelled.')));
            return;
          }
          if (!callbackUrl) {
            reject(new Error('Google sign-in did not return a callback URL.'));
            return;
          }
          resolve(callbackUrl);
        },
      );
    } catch (err) {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        const msg = err instanceof Error ? err.message : String(err);
        reject(new Error(formatGoogleAuthError(msg)));
      }
    }
  });
}

/**
 * Executes the single-flight Google OAuth web auth flow and code exchange.
 * Intended to run inside the extension background worker so popup closure
 * cannot orphan or duplicate an active `chrome.identity.launchWebAuthFlow`.
 */
export async function executeGoogleWebAuthFlow(host: string): Promise<AuthResult> {
  const base = normalizeHost(host);
  try {
    const extensionRedirect = chrome.identity.getRedirectURL('google');
    const startUrl =
      `${base}/api/auth/google/start?mode=extension&extensionRedirect=${encodeURIComponent(extensionRedirect)}`;

    const callbackUrl = await launchGoogleFlow(startUrl);
    const parsed = new URL(callbackUrl);
    const oauthError = parsed.searchParams.get('error');
    if (oauthError) {
      return { ok: false, error: formatGoogleAuthError(oauthError) };
    }

    const code = parsed.searchParams.get('code');
    if (!code) {
      return { ok: false, error: 'Google sign-in did not return an authorization code.' };
    }

    const res = await fetch(`${base}/api/auth/google/exchange`, {
      method: 'POST',
      headers: SKIP_HEADERS,
      body: JSON.stringify({ code }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      return { ok: false, error: data?.error || `Google exchange failed (${res.status})` };
    }
    if (!data?.apiToken) {
      return { ok: false, error: 'Server did not return an API token.' };
    }

    const displayIdentity =
      data.user?.email || data.user?.username || data.user?.name || 'Google user';
    return { ok: true, token: data.apiToken, username: displayIdentity };
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Google sign-in failed.';
    return { ok: false, error: formatGoogleAuthError(message) };
  }
}

function sendGoogleSignInToBackground(host: string): Promise<AuthResult> {
  return new Promise((resolve) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      resolve({ ok: false, error: 'Google sign-in timed out. Please try again.' });
    }, GOOGLE_AUTH_TIMEOUT_MS + 5000);

    try {
      chrome.runtime.sendMessage(
        { type: 'CSL_GOOGLE_SIGN_IN', payload: { host } },
        (response?: { ok: boolean; data?: { token: string; username: string }; error?: string }) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);

          const err = chrome.runtime.lastError;
          if (err) {
            resolve({ ok: false, error: formatGoogleAuthError(err.message || 'Background auth error') });
            return;
          }
          if (!response) {
            resolve({ ok: false, error: 'No response from extension background worker.' });
            return;
          }
          if (response.ok && response.data) {
            resolve({ ok: true, token: response.data.token, username: response.data.username });
            return;
          }
          resolve({ ok: false, error: formatGoogleAuthError(response.error || 'Google sign-in failed.') });
        },
      );
    } catch (err) {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        const msg = err instanceof Error ? err.message : String(err);
        resolve({ ok: false, error: formatGoogleAuthError(msg) });
      }
    }
  });
}

export function loginWithGoogle(host: string): Promise<AuthResult> {
  if (inFlightGoogleAuth) {
    return inFlightGoogleAuth;
  }

  const base = normalizeHost(host);
  inFlightGoogleAuth = (async () => {
    try {
      return await sendGoogleSignInToBackground(base);
    } finally {
      inFlightGoogleAuth = null;
    }
  })();

  return inFlightGoogleAuth;
}

export async function fetchAccountStatus(
  host: string,
  token: string,
): Promise<{ gmailSendEnabled: boolean; smtpConfigured: boolean } | null> {
  const base = normalizeHost(host);
  if (!token) return null;

  try {
    const res = await fetch(`${base}/api/auth/me`, {
      method: 'GET',
      headers: {
        ...SKIP_HEADERS,
        Authorization: `Bearer ${token}`,
      },
    });
    if (!res.ok) return null;
    const data = await res.json().catch(() => ({}));
    return {
      gmailSendEnabled: Boolean(data?.user?.gmailSendEnabled),
      smtpConfigured: Boolean(data?.user?.smtpConfigured),
    };
  } catch {
    return null;
  }
}

export async function getAuthenticatedDashboardUrl(
  host: string,
  token: string,
  returnTo = '/overview',
): Promise<string> {
  const base = normalizeHost(host);
  const fallback = `${base}${returnTo}`;
  if (!token) return fallback;

  try {
    const res = await fetch(`${base}/api/auth/dashboard-link`, {
      method: 'POST',
      headers: {
        ...SKIP_HEADERS,
        Authorization: `Bearer ${token}`,
      },
    });
    if (!res.ok) return fallback;
    const data = await res.json().catch(() => ({}));
    if (!data?.code) return fallback;
    return `${base}/api/auth/dashboard-login?code=${encodeURIComponent(data.code)}&returnTo=${encodeURIComponent(returnTo)}`;
  } catch {
    return fallback;
  }
}
