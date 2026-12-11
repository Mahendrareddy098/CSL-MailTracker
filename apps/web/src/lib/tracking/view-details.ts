import { isAppleProxy, isGmailProxy, isOutlookProxy, isProxyUserAgent } from '@/lib/ua-parser';

/**
 * Derives view metadata from the User-Agent string only.
 * IP-based geolocation (ipwho.is) has been removed: it sent every visitor's IP
 * to a third-party service and provided no meaningful privacy controls.
 */

type ViewDetails = {
  browser: string;
  os: string;
  device: string;
};

export { isProxyUserAgent };

function parseBrowser(ua: string): string {
  if (isGmailProxy(ua)) return 'Gmail proxy';
  if (isOutlookProxy(ua)) return 'Outlook proxy';
  if (isAppleProxy(ua)) return 'Apple Mail proxy';
  if (/Edg\//.test(ua)) return 'Edge';
  if (/Firefox\//.test(ua)) return 'Firefox';
  if (/CriOS\//.test(ua)) return 'Chrome iOS';
  if (/Chrome\//.test(ua)) return 'Chrome';
  if (/Safari\//.test(ua)) return 'Safari';
  return 'Unknown browser';
}

function parseOs(ua: string): string {
  if (isGmailProxy(ua)) return 'Proxy';
  if (isOutlookProxy(ua)) return 'Microsoft proxy';
  if (isAppleProxy(ua)) return 'Apple proxy';
  if (/Windows NT 10/i.test(ua)) return 'Windows';
  if (/Mac OS X/i.test(ua)) return 'macOS';
  if (/Android/i.test(ua)) return 'Android';
  if (/iPhone|iPad|iPod/i.test(ua)) return 'iOS';
  if (/Linux/i.test(ua)) return 'Linux';
  return 'Unknown OS';
}

function parseDevice(ua: string): string {
  if (isProxyUserAgent(ua)) return 'Image proxy';
  if (/iPad|Tablet/i.test(ua)) return 'Tablet';
  if (/Mobi|Android|iPhone|iPod/i.test(ua)) return 'Mobile';
  return 'Desktop';
}

export function getViewDetails(ua: string): ViewDetails {
  return {
    browser: parseBrowser(ua),
    os: parseOs(ua),
    device: parseDevice(ua),
  };
}