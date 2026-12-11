const STORAGE_KEY = 'csl_mailsuite_enabled';
const TRACK_ATTACHMENTS_KEY = 'csl_track_attachments_v2';
const HOST_KEY = 'csl_mailsuite_host';
const BUILT_HOST_KEY = 'csl_mailsuite_built_host';
const TOKEN_KEY = 'csl_mailsuite_token';
const USER_KEY = 'csl_mailsuite_username';
const NOTIFY_ENABLED_KEY = 'csl_desktop_notifications_enabled';

const DEFAULT_HOST = normalizeHost(process.env.PLASMO_PUBLIC_API_URL || 'http://localhost:3000');

let cachedValue: boolean | null = null;
let cachedTrackAttachments: boolean | null = null;
let cachedHost: string | null = null;
let cachedToken: string | null = null;
let cachedUsername: string | null = null;

export function isExtensionContextValid(): boolean {
  try {
    return Boolean(typeof chrome !== 'undefined' && chrome.runtime?.id);
  } catch {
    return false;
  }
}

export async function getTrackingEnabled(): Promise<boolean> {
  if (!isExtensionContextValid()) return cachedValue ?? true;
  try {
    const result = await chrome.storage.local.get(STORAGE_KEY);
    cachedValue = result[STORAGE_KEY] === undefined ? true : Boolean(result[STORAGE_KEY]);
  } catch {
    return cachedValue ?? true;
  }
  return cachedValue;
}

export function getTrackingEnabledSync(): boolean {
  return cachedValue ?? true;
}

export async function setTrackingEnabled(enabled: boolean): Promise<void> {
  cachedValue = enabled;
  if (!isExtensionContextValid()) return;
  try {
    await chrome.storage.local.set({ [STORAGE_KEY]: enabled });
  } catch {
    // Context invalidated while tab stayed open across extension reload
  }
}

export async function getTrackAttachmentsEnabled(): Promise<boolean> {
  if (!isExtensionContextValid()) return cachedTrackAttachments ?? false;
  try {
    const result = await chrome.storage.local.get(TRACK_ATTACHMENTS_KEY);
    cachedTrackAttachments =
      result[TRACK_ATTACHMENTS_KEY] === undefined ? false : Boolean(result[TRACK_ATTACHMENTS_KEY]);
  } catch {
    return cachedTrackAttachments ?? false;
  }
  return cachedTrackAttachments;
}

export function getTrackAttachmentsEnabledSync(): boolean {
  return cachedTrackAttachments ?? false;
}

export async function setTrackAttachmentsEnabled(enabled: boolean): Promise<void> {
  cachedTrackAttachments = enabled;
  if (!isExtensionContextValid()) return;
  try {
    await chrome.storage.local.set({ [TRACK_ATTACHMENTS_KEY]: enabled });
  } catch {
    // Ignore invalidated context
  }
}

export async function getNotificationsEnabled(): Promise<boolean> {
  if (!isExtensionContextValid()) return true;
  try {
    const result = await chrome.storage.local.get(NOTIFY_ENABLED_KEY);
    return result[NOTIFY_ENABLED_KEY] === undefined ? true : Boolean(result[NOTIFY_ENABLED_KEY]);
  } catch {
    return true;
  }
}

export async function setNotificationsEnabled(enabled: boolean): Promise<void> {
  if (!isExtensionContextValid()) return;
  try {
    await chrome.storage.local.set({ [NOTIFY_ENABLED_KEY]: enabled });
  } catch {
    // Ignore invalidated context
  }
}

export type ApiConfig = {
  host: string;
  token: string;
  username: string;
};

export function normalizeHost(host: string): string {
  return host.trim().replace(/\/+$/, '');
}

export async function getApiConfig(): Promise<ApiConfig> {
  if (!isExtensionContextValid()) {
    return getApiConfigSync();
  }
  try {
    const result = await chrome.storage.local.get([HOST_KEY, BUILT_HOST_KEY, TOKEN_KEY, USER_KEY]);
    if (result[BUILT_HOST_KEY] !== DEFAULT_HOST) {
      cachedHost = DEFAULT_HOST;
      await chrome.storage.local.set({ [HOST_KEY]: DEFAULT_HOST, [BUILT_HOST_KEY]: DEFAULT_HOST });
    } else {
      cachedHost = result[HOST_KEY] ? normalizeHost(result[HOST_KEY]) : DEFAULT_HOST;
    }
    cachedToken = result[TOKEN_KEY] ?? '';
    cachedUsername = result[USER_KEY] ?? '';
  } catch (err) {
    console.warn('[CSL] getApiConfig fallback to cached config:', err);
  }
  return getApiConfigSync();
}

export function getApiConfigSync(): ApiConfig {
  return {
    host: cachedHost ?? DEFAULT_HOST,
    token: cachedToken ?? '',
    username: cachedUsername ?? '',
  };
}

/** Persist the server host (called before/after auth). */
export async function setHost(host: string): Promise<void> {
  const clean = normalizeHost(host) || DEFAULT_HOST;
  cachedHost = clean;
  await chrome.storage.local.set({ [HOST_KEY]: clean });
}

/** Persist the signed-in session (API token + username). */
export async function setSession(token: string, username: string): Promise<void> {
  cachedToken = token;
  cachedUsername = username;
  await chrome.storage.local.set({ [TOKEN_KEY]: token, [USER_KEY]: username });
}

export async function clearSession(): Promise<void> {
  cachedToken = '';
  cachedUsername = '';
  await chrome.storage.local.remove([TOKEN_KEY, USER_KEY]);
}

export function initStorageListener(onToggle: (enabled: boolean) => void): () => void {
  if (!isExtensionContextValid()) return () => {};
  const listener = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
    if (area !== 'local') return;
    if (changes[HOST_KEY]) {
      cachedHost = changes[HOST_KEY].newValue ? normalizeHost(changes[HOST_KEY].newValue) : DEFAULT_HOST;
    }
    if (changes[TOKEN_KEY]) cachedToken = changes[TOKEN_KEY].newValue ?? '';
    if (changes[USER_KEY]) cachedUsername = changes[USER_KEY].newValue ?? '';
    if (changes[STORAGE_KEY]) {
      cachedValue =
        changes[STORAGE_KEY].newValue === undefined ? true : Boolean(changes[STORAGE_KEY].newValue);
      onToggle(cachedValue);
    }
    if (changes[TRACK_ATTACHMENTS_KEY]) {
      cachedTrackAttachments =
        changes[TRACK_ATTACHMENTS_KEY].newValue === undefined
          ? false
          : Boolean(changes[TRACK_ATTACHMENTS_KEY].newValue);
    }
  };
  chrome.storage.onChanged.addListener(listener);
  return () => {
    try {
      chrome.storage.onChanged.removeListener(listener);
    } catch {
      // Ignore if context was invalidated
    }
  };
}

export async function loadInitialState(): Promise<boolean> {
  const [enabled, trackAttachments] = await Promise.all([
    getTrackingEnabled(),
    getTrackAttachmentsEnabled(),
    getApiConfig(),
  ]);
  cachedValue = enabled;
  cachedTrackAttachments = trackAttachments;
  return enabled;
}
