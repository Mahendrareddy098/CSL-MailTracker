export type ProxyKind = 'gmail' | 'outlook' | 'apple';
export type ViewCategory = 'confirmed' | 'apple_proxy' | 'proxy' | 'sender' | 'unknown';

export function normalizeIp(ip: string | null | undefined): string | null {
  if (!ip) return null;
  const normalized = ip.trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (!normalized || normalized === 'unknown') return null;
  return normalized.startsWith('::ffff:') ? normalized.slice(7) : normalized;
}

function parseIpv4Octets(ip: string | null | undefined): [number, number, number, number] | null {
  const norm = normalizeIp(ip);
  if (!norm) return null;
  const parts = norm.split('.');
  if (parts.length !== 4) return null;
  const nums = parts.map((p) => (/^\d{1,3}$/.test(p) ? Number(p) : -1));
  if (nums.some((n) => n < 0 || n > 255)) return null;
  return [nums[0], nums[1], nums[2], nums[3]];
}

/**
 * Googlebot / Gmail delivery-scanner IP range (`66.249.64.0/19`).
 * Automated Google link/security scanners frequently fetch tracking pixels
 * immediately on inbound delivery while sending a generic desktop Chrome UA.
 */
export function isGoogleScannerIp(ip: string | null | undefined): boolean {
  const octets = parseIpv4Octets(ip);
  if (!octets) return false;
  const [a, b, c] = octets;
  return a === 66 && b === 249 && c >= 64 && c <= 95;
}

/**
 * Known Google proxy & mail-scanner IP ranges (`66.249.64.0/19`, `74.125.0.0/16`,
 * `64.233.160.0/19`, `209.85.128.0/17`), used as a backup signal when Google
 * fetches images without the `GoogleImageProxy` User-Agent token.
 */
export function isGoogleProxyIp(ip: string | null | undefined): boolean {
  if (isGoogleScannerIp(ip)) return true;
  const octets = parseIpv4Octets(ip);
  if (!octets) return false;
  const [a, b, c] = octets;
  if (a === 74 && b === 125) return true;
  if (a === 64 && b === 233 && c >= 160 && c <= 191) return true;
  if (a === 209 && b === 85 && c >= 128 && c <= 255) return true;
  return false;
}

/** Apple Inc. owns 17.0.0.0/8, used by Apple Mail Privacy Protection relays. */
export function isAppleMppIp(ip: string | null | undefined): boolean {
  const octets = parseIpv4Octets(ip);
  return Boolean(octets && octets[0] === 17);
}

export function isAppleProxy(ua: string): boolean {
  if (!ua) return false;
  const trimmed = ua.trim();
  return /AppleMailProxy/i.test(trimmed) || trimmed === 'Mozilla/5.0';
}

export function isGmailProxy(ua: string): boolean {
  if (!ua) return false;
  return /GoogleImageProxy/i.test(ua) || /ggpht\.com/i.test(ua);
}

export function isOutlookProxy(ua: string): boolean {
  if (!ua) return false;
  return (
    /OutlookImageProxy/i.test(ua) ||
    /ms-office/i.test(ua) ||
    /microsoft.*proxy/i.test(ua) ||
    /^microsoft/i.test(ua.trim()) ||
    /olb\.prod/i.test(ua) ||
    /wx\.office/i.test(ua) ||
    /office365.*proxy/i.test(ua) ||
    (/outlook/i.test(ua) && /microsoft/i.test(ua))
  );
}

export function getProxyKind(ua: string): ProxyKind | null {
  if (isGmailProxy(ua)) return 'gmail';
  if (isOutlookProxy(ua)) return 'outlook';
  if (isAppleProxy(ua)) return 'apple';
  return null;
}

export function parseBrowser(ua: string): string {
  if (!ua || ua === 'unknown') return 'Unknown';
  // Proxy / bot detections come first so they are never misattributed to a real browser
  if (isGmailProxy(ua)) return 'Gmail proxy';
  if (isOutlookProxy(ua)) return 'Outlook proxy';
  if (isAppleProxy(ua)) return 'Apple Mail proxy';
  if (ua.includes('Edg/')) return 'Edge';
  if (ua.includes('OPR/') || ua.includes('Opera')) return 'Opera';
  if (ua.includes('Firefox/')) return 'Firefox';
  if (ua.includes('CriOS/')) return 'Chrome iOS';
  if (ua.includes('Chrome/')) return 'Chrome';
  if (ua.includes('Safari/') && !ua.includes('Chrome')) return 'Safari';
  return 'Unknown';
}

export function parseOS(ua: string): string {
  if (!ua || ua === 'unknown') return 'Unknown';
  if (isGmailProxy(ua)) return 'Proxy';
  if (isOutlookProxy(ua)) return 'Microsoft proxy';
  if (isAppleProxy(ua)) return 'Apple proxy';
  if (ua.includes('Windows NT 10') || ua.includes('Windows NT 11')) return 'Windows 10/11';
  if (ua.includes('Windows NT 6.3')) return 'Windows 8.1';
  if (ua.includes('Windows NT 6.1')) return 'Windows 7';
  if (ua.includes('Windows')) return 'Windows';
  if (ua.includes('iPhone') || ua.includes('iPad') || ua.includes('iPod')) return 'iOS';
  if (ua.includes('Mac OS X')) return 'macOS';
  if (ua.includes('Android')) return 'Android';
  if (ua.includes('Linux')) return 'Linux';
  return 'Unknown';
}

export function parseDevice(ua: string): string {
  if (!ua || ua === 'unknown') return 'Unknown';
  if (isProxyUserAgent(ua)) return 'Image proxy';
  if (ua.includes('iPhone') || (ua.includes('Android') && ua.includes('Mobile'))) return 'Mobile';
  if (ua.includes('iPad') || ua.includes('Tablet')) return 'Tablet';
  if (/Windows|Macintosh|Mac OS X|Linux|CrOS/i.test(ua)) return 'Desktop';
  return 'Unknown';
}

/** Returns true when a user-agent string belongs to a known image-proxy service. */
export function isProxyUserAgent(ua: string): boolean {
  return isGmailProxy(ua) || isOutlookProxy(ua) || isAppleProxy(ua);
}

/**
 * Classifies a view event into one of five mutually exclusive categories:
 * - `proxy`: sender-triggered or pre-fetch proxy hit (`browser === 'Sender proxy'`)
 * - `sender`: possible sender self-open (requester IP matches sender IP)
 * - `apple_proxy`: Apple Mail Privacy Protection automated pre-fetch (excluded from Opens)
 * - `unknown`: missing IP or unrecognized/unknown user agent
 * - `confirmed`: recipient open (direct client open or verified client Gmail/Outlook proxy open)
 */
export function classifyView(view: {
  userAgent?: string | null;
  ipAddress?: string | null;
  browser?: string | null;
  device?: string | null;
  isSenderOpen?: boolean;
}): ViewCategory {
  if (view.browser === 'Sender proxy') {
    return 'proxy';
  }
  if (view.isSenderOpen) {
    return 'sender';
  }
  const ua = view.userAgent || '';
  if (isAppleProxy(ua) || view.browser === 'Apple Mail proxy') {
    return 'apple_proxy';
  }
  if (
    isProxyUserAgent(ua) ||
    view.device === 'Image proxy' ||
    view.browser === 'Gmail proxy' ||
    view.browser === 'Outlook proxy'
  ) {
    return 'confirmed';
  }
  const hasIp = Boolean(normalizeIp(view.ipAddress));
  const browser = parseBrowser(ua);
  if (!hasIp || !ua || ua === 'unknown' || browser === 'Unknown') {
    return 'unknown';
  }
  return 'confirmed';
}

/**
 * Returns true when a view counts as a real client open (`confirmed`).
 * Sender-triggered proxy hits (`Sender proxy`), sender-IP hits (`sender`),
 * and unknown hits (`unknown`) are excluded.
 */
export function isCountedOpen(view: {
  userAgent?: string | null;
  ipAddress?: string | null;
  browser?: string | null;
  device?: string | null;
  isSenderOpen?: boolean;
}): boolean {
  return classifyView(view) === 'confirmed';
}

/** Classify a URL as 'document', 'link', or 'unknown'. */
export function classifyUrl(url: string): 'document' | 'link' {
  try {
    const u = new URL(url);
    const h = u.hostname.toLowerCase();
    const p = u.pathname.toLowerCase();
    if (
      p.startsWith('/d/') ||
      h === 'docs.google.com' ||
      h === 'drive.google.com' ||
      h === 'sheets.google.com' ||
      h === 'slides.google.com' ||
      h === 'forms.google.com' ||
      h === '1drv.ms' ||
      h === 'dropbox.com' ||
      h.endsWith('.dropbox.com') ||
      h === 'box.com' ||
      h.endsWith('.box.com') ||
      h === 'notion.so' ||
      h.endsWith('.notion.so') ||
      h.endsWith('.notion.site') ||
      h === 'figma.com' ||
      h.endsWith('.figma.com') ||
      h === 'canva.com' ||
      h.endsWith('.canva.com') ||
      h === 'workdrive.zoho.com' ||
      h.endsWith('.sharepoint.com') ||
      h.endsWith('.onedrive.com') ||
      h === 'onedrive.live.com' ||
      p.endsWith('.pdf') ||
      p.endsWith('.docx') ||
      p.endsWith('.doc') ||
      p.endsWith('.xlsx') ||
      p.endsWith('.xls') ||
      p.endsWith('.pptx') ||
      p.endsWith('.ppt') ||
      p.endsWith('.csv') ||
      p.endsWith('.rtf') ||
      p.endsWith('.odt') ||
      p.endsWith('.ods') ||
      p.endsWith('.odp')
    ) return 'document';
  } catch {
    // invalid url — treat as link
  }
  return 'link';
}

export function formatRelativeTime(date: Date): string {
  const now = new Date();
  const diff = now.getTime() - new Date(date).getTime();
  const minutes = Math.floor(diff / 60000);
  const hours = Math.floor(diff / 3600000);
  const days = Math.floor(diff / 86400000);

  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes}m ago`;
  if (hours < 24) return `${hours}h ago`;
  if (days < 7) return `${days}d ago`;
  return new Date(date).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}