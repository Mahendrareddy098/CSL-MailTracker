const DEFAULT_TTL_MS = 10_000;
const senderViewingGuard = new Map<string, { expiresAt: number; remaining: number }>();

function pruneExpired(now: number): void {
  for (const [id, entry] of senderViewingGuard) {
    if (entry.expiresAt <= now || entry.remaining <= 0) {
      senderViewingGuard.delete(id);
    }
  }
}

/**
 * Mark an email as currently being viewed by its sender in Gmail so the
 * single immediate image-proxy fetch triggered by the sender's Sent view is
 * classified as Proxy rather than a recipient Direct open.
 */
export function markSenderViewing(emailId: string, ttlMs: number = DEFAULT_TTL_MS): void {
  const now = Date.now();
  pruneExpired(now);
  // Single-use entry: overwriting ensures duplicate sidebar searches do not swallow recipient opens.
  senderViewingGuard.set(emailId, { expiresAt: now + ttlMs, remaining: 1 });
}

export function isSenderViewingActive(emailId: string): boolean {
  const entry = senderViewingGuard.get(emailId);
  if (!entry) return false;
  if (Date.now() > entry.expiresAt || entry.remaining <= 0) {
    senderViewingGuard.delete(emailId);
    return false;
  }
  return true;
}

export function consumeSenderViewing(emailId: string): boolean {
  const entry = senderViewingGuard.get(emailId);
  if (!entry) return false;
  if (Date.now() > entry.expiresAt || entry.remaining <= 0) {
    senderViewingGuard.delete(emailId);
    return false;
  }
  entry.remaining -= 1;
  if (entry.remaining <= 0) {
    senderViewingGuard.delete(emailId);
  }
  return true;
}
