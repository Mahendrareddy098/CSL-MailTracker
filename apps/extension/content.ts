import type { PlasmoCSConfig } from 'plasmo';
import { getTrackingEnabled, getTrackingEnabledSync, setTrackingEnabled, initStorageListener, loadInitialState, getApiConfigSync, isExtensionContextValid } from './lib/storage';
import { registerEmailDetailed, getPixelUrl, sendGroupEmail } from './lib/api';
import type { GroupAttachmentPayload } from './lib/messages';
import { getComposeWindows, getComposeBody, getComposeToolbar, normalizeComposeBodyDom, getSubject, getRecipient, getRecipientsByField, getEffectiveRecipientsByField, rememberExpandedRecipients, getComposeAttachmentChips, isAttachmentUploadInProgress, getDiscardDraftButton, getSender, getSendButton, getOpenEmailSubject, isInEmailView, isSenderViewingOpenEmail } from './lib/gmail';
import { renderSidebar, removeSidebar } from './lib/sidebar';
import { processListIcons, invalidateListIconCache } from './lib/listIcons';

export const config: PlasmoCSConfig = {
  matches: ['https://mail.google.com/*'],
  all_frames: false,
  run_at: 'document_idle',
};

const BUTTON_ID = 'csl-mailsuite-toggle';
const BUTTON_CELL_ATTR = 'data-csl-mailsuite-cell';
const INJECTED_ATTR = 'data-csl-mailsuite-injected';
const SENDING_ATTR = 'data-csl-mailsuite-sending';

console.log('[CSL] Content script loaded v2 | runtimeId:', typeof chrome !== 'undefined' ? chrome.runtime?.id : 'none');

const EYE_SVG_ON = `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>`;
const EYE_SVG_OFF = `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94"/><path d="M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19"/><line x1="1" y1="1" x2="23" y2="23"/></svg>`;

function createToggleButton(): HTMLElement {
  const enabled = getTrackingEnabledSync();

  const wrapper = document.createElement('div');
  wrapper.id = BUTTON_ID;
  wrapper.setAttribute('role', 'button');
  wrapper.setAttribute('tabindex', '0');
  wrapper.style.cssText = 'display:inline-flex !important;align-items:center;justify-content:center;width:30px;height:30px;min-width:30px;min-height:30px;flex-shrink:0;border-radius:50%;cursor:pointer;user-select:none;transition:background 0.15s,color 0.15s;margin-left:6px;vertical-align:middle;box-sizing:border-box;visibility:visible !important;opacity:1 !important;position:relative;z-index:5;';

  const icon = document.createElement('span');
  icon.style.cssText = 'display:inline-flex;align-items:center;justify-content:center;line-height:0;width:18px;height:18px;';

  function render(on: boolean) {
    const stroke = on ? '#1a73e8' : '#5f6368';
    wrapper.style.color = stroke;
    wrapper.style.background = on ? 'rgba(26,115,232,0.12)' : 'rgba(95,99,104,0.08)';
    wrapper.setAttribute('data-tooltip', on ? 'CSL - MailTracker: Tracking enabled' : 'CSL - MailTracker: Tracking disabled');
    wrapper.setAttribute('aria-label', on ? 'CSL - MailTracker: Tracking enabled' : 'CSL - MailTracker: Tracking disabled');
    icon.innerHTML = (on ? EYE_SVG_ON : EYE_SVG_OFF).replace(/currentColor/g, stroke);
  }

  render(enabled);
  wrapper.appendChild(icon);

  wrapper.addEventListener('click', (e) => {
    e.stopPropagation();
    const next = !getTrackingEnabledSync();
    void setTrackingEnabled(next);
    render(next);
  });

  wrapper.addEventListener('mouseenter', () => {
    const on = getTrackingEnabledSync();
    wrapper.style.background = on ? 'rgba(26,115,232,0.16)' : 'rgba(95,99,104,0.08)';
  });
  wrapper.addEventListener('mouseleave', () => {
    const on = getTrackingEnabledSync();
    wrapper.style.background = on ? 'rgba(26,115,232,0.08)' : 'transparent';
  });

  initStorageListener((on) => render(on));

  return wrapper;
}

async function injectPixelBeforeSend(
  composeWindow: Element,
  snapshotRecipient?: string,
  customSuccessToast?: { text: string; type: 'info' | 'success' },
): Promise<boolean> {
  if (!(await getTrackingEnabled())) return true;
  if (!isExtensionContextValid()) return false;

  const body = getComposeBody(composeWindow);
  if (!body) {
    console.warn('[CSL] injectPixelBeforeSend: compose body not found');
    showToast('CSL - MailTracker: Could not locate email body to attach pixel.', 'error');
    return true;
  }

  const subject = getSubject(composeWindow);
  const recipient = snapshotRecipient || getRecipient(composeWindow);
  const sender = getSender();
  console.log('[CSL] Send intercepted -- subject:', subject, '| recipient:', recipient, '| sender:', sender.slice(0, 20));

  const reg = await registerEmailDetailed(subject, recipient, sender);
  if (!reg.ok) {
    const errText = 'error' in reg ? reg.error : 'Registration failed';
    console.error('[CSL] Email registration failed -- pixel not inserted:', errText);
    if (!isExtensionContextValid() || errText.includes('Extension context invalidated')) {
      return false;
    }
    showToast(`CSL - MailTracker: Tracking not attached (${errText}).`, 'error');
    return true;
  }

  const emails = Array.isArray(reg.data) ? reg.data : [reg.data];
  const primaryId = emails[0].id;
  normalizeComposeBodyDom(body);
  rewriteLinks(body, primaryId);

  for (const email of emails) {
    const img = document.createElement('img');
    img.src = getPixelUrl(email.id);
    img.width = 1;
    img.height = 1;
    img.style.cssText = 'position:absolute;width:1px;height:1px;overflow:hidden;opacity:0.01;pointer-events:none;';
    body.appendChild(img);
    console.log('[CSL] Pixel inserted:', img.src);
  }
  showToast(
    customSuccessToast?.text ?? 'CSL - MailTracker: Email tracked & pixel attached.',
    customSuccessToast?.type ?? 'success',
  );
  invalidateListIconCache();
  setTimeout(() => runSafe('processListIcons', processListIcons), 500);
  return true;
}

function linkifyPlainTextUrlsInDom(body: Element) {
  if (typeof document.createTreeWalker !== 'function') return;
  const walker = document.createTreeWalker(body, NodeFilter.SHOW_TEXT);
  const nodesToProcess: Text[] = [];
  let current: Node | null;
  while ((current = walker.nextNode())) {
    const textNode = current as Text;
    if (!textNode.nodeValue || !/https?:\/\//i.test(textNode.nodeValue)) continue;
    if (textNode.parentElement?.closest('a, script, style')) continue;
    nodesToProcess.push(textNode);
  }

  for (const textNode of nodesToProcess) {
    const text = textNode.nodeValue || '';
    const urlRe = /https?:\/\/[^\s<>"')]+/gi;
    let lastIndex = 0;
    let match: RegExpExecArray | null;
    const frag = document.createDocumentFragment();
    let replaced = false;

    while ((match = urlRe.exec(text)) !== null) {
      const rawUrl = match[0];
      const cleanUrl = rawUrl.replace(/[.,;:!?]+$/, '');
      if (!cleanUrl) continue;
      if (match.index > lastIndex) {
        frag.appendChild(document.createTextNode(text.slice(lastIndex, match.index)));
      }
      const a = document.createElement('a');
      a.href = cleanUrl;
      a.textContent = cleanUrl;
      frag.appendChild(a);
      const trailing = rawUrl.slice(cleanUrl.length);
      if (trailing) {
        frag.appendChild(document.createTextNode(trailing));
      }
      lastIndex = match.index + rawUrl.length;
      replaced = true;
    }

    if (replaced && textNode.parentNode) {
      if (lastIndex < text.length) {
        frag.appendChild(document.createTextNode(text.slice(lastIndex)));
      }
      textNode.parentNode.replaceChild(frag, textNode);
    }
  }
}

/**
 * Rewrite every absolute link in the compose body to route through the click
 * tracking endpoint. Skips already-rewritten links, hosted /d/ doc viewer links,
 * mailto, and anchors.
 */
function rewriteLinks(body: Element, emailId: string) {
  const { host } = getApiConfigSync();
  linkifyPlainTextUrlsInDom(body);

  // Standard anchors — catches plain URLs, Drive/Docs pasted links, and
  // Drive chip anchors (Gmail renders attachment chips as <a> elements).
  const links = body.querySelectorAll<HTMLAnchorElement>('a[href]');
  for (const link of Array.from(links)) {
    const original = link.getAttribute('href') || '';
    if (!original || original.startsWith('mailto:') || original.startsWith('#')) continue;
    if (original.includes('/api/track/click/') || original.startsWith(`${host}/d/`)) continue;
    try {
      new URL(original);
      link.setAttribute(
        'href',
        `${host}/api/track/click/${emailId}?url=${encodeURIComponent(original)}`
      );
      link.removeAttribute('data-saferedirecturl');
    } catch {
      // Relative or invalid URL — leave unchanged.
    }
  }
}

/**
 * Attach a capture-phase click listener on the compose body to intercept
 * clicks on Google Drive attachment chip buttons that are NOT plain <a> tags.
 * These chips have a data-url or data-action attribute that holds the
 * Drive URL. We fire a background tracking request and then allow the event
 * to propagate so Gmail's download/preview handler still runs.
 *
 * This is additive and safe: if we cannot extract a URL we do nothing.
 */
const CHIP_LISTENER_ATTR = 'data-csl-chip-listener';

function attachDocumentClickListener(body: Element, emailId: string) {
  if (body.hasAttribute(CHIP_LISTENER_ATTR)) return;
  body.setAttribute(CHIP_LISTENER_ATTR, 'true');

  const { host } = getApiConfigSync();

  body.addEventListener('click', (e) => {
    if (!getTrackingEnabledSync()) return;
    const target = e.target as Element | null;
    if (!target) return;

    // Walk up to find the attachment chip element
    const chip = target.closest<HTMLElement>(
      '[data-url], [data-action-url], [data-id][aria-label*="Drive"], [role="button"][aria-label*="Drive"], [role="button"][aria-label*="Docs"], [role="button"][aria-label*="Sheets"], [role="button"][aria-label*="Slides"]'
    );
    if (!chip) return;

    // Extract the destination URL from common Gmail attachment chip patterns
    const rawUrl =
      chip.getAttribute('data-url') ||
      chip.getAttribute('data-action-url') ||
      chip.querySelector('a[href]')?.getAttribute('href') ||
      null;

    if (!rawUrl) return;
    // Skip if already pointing at our tracking endpoint
    if (rawUrl.includes('/api/track/')) return;

    let targetUrl: string;
    try {
      new URL(rawUrl);
      targetUrl = rawUrl;
    } catch {
      return;
    }

    // Fire-and-forget: do NOT preventDefault, do NOT stopPropagation.
    // The original Gmail handler must run so the attachment opens normally.
    const trackUrl = `${host}/api/track/click/${emailId}?url=${encodeURIComponent(targetUrl)}`;
    fetch(trackUrl, { method: 'GET', keepalive: true }).catch(() => {});
    console.log('[CSL] Document chip click tracked:', targetUrl.slice(0, 60));
  }, true /* capture phase — before Gmail's own handler */);
}

function showToast(text: string, variant: 'info' | 'success' | 'error' = 'info') {
  const bg = variant === 'error' ? '#991b1b' : variant === 'success' ? '#065f46' : '#202124';
  const toast = document.createElement('div');
  toast.setAttribute('data-csl-toast', 'true');
  toast.textContent = text;
  toast.style.cssText = `position:fixed;bottom:24px;left:24px;z-index:99999;background:${bg};color:#fff;padding:10px 16px;border-radius:6px;font-size:13px;font-family:Roboto,sans-serif;box-shadow:0 2px 10px rgba(0,0,0,0.3);max-width:420px;`;
  document.body.appendChild(toast);
  setTimeout(() => toast.remove(), variant === 'error' ? 6000 : 4000);
}

const KEY_HOOK_ATTR = 'data-csl-mailsuite-keyhook';
const GROUP_INFLIGHT_ATTR = 'data-csl-group-inflight';
const SEND_KEY_ATTR = 'data-csl-send-key';
const MAX_SMTP_ATTACHMENT_BYTES = 12 * 1024 * 1024;

type CapturedAttachment = GroupAttachmentPayload & { size: number };

const composeFilesMap = new WeakMap<Element, CapturedAttachment[]>();
const pendingFileReads = new Set<Promise<void>>();
let lastActiveComposeWindow: Element | null = null;

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  const chunkSize = 8192;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

function resolveTargetCompose(hint?: Element | null): Element | null {
  const windows = getComposeWindows();
  if (hint) {
    const direct = windows.find((w) => w === hint || w.contains(hint));
    if (direct) return direct;
  }
  if (lastActiveComposeWindow && windows.includes(lastActiveComposeWindow)) {
    return lastActiveComposeWindow;
  }
  const visible = windows.filter((w) => {
    const btn = getSendButton(w);
    return !btn || typeof btn.offsetParent === 'undefined' || btn.offsetParent !== null;
  });
  return visible.length === 1 ? visible[0] : (visible[visible.length - 1] ?? windows[0] ?? null);
}

function captureFilesForCompose(composeWindow: Element, fileList: FileList | null | undefined): void {
  if (!fileList || fileList.length === 0) return;
  const existing = composeFilesMap.get(composeWindow) ?? [];
  let runningBytes = existing.reduce((sum, f) => sum + f.size, 0);

  for (const file of Array.from(fileList)) {
    if (file.size <= 0 || runningBytes + file.size > MAX_SMTP_ATTACHMENT_BYTES) {
      continue;
    }
    runningBytes += file.size;
    const readPromise = file
      .arrayBuffer()
      .then((buf) => {
        const list = composeFilesMap.get(composeWindow) ?? [];
        const entry: CapturedAttachment = {
          filename: file.name || 'attachment',
          contentType: file.type || 'application/octet-stream',
          contentBase64: arrayBufferToBase64(buf),
          size: file.size,
        };
        list.push(entry);
        composeFilesMap.set(composeWindow, list);
        console.log('[CSL] Captured attachment for SMTP group send:', entry.filename, entry.size);
      })
      .catch((err) => {
        console.warn('[CSL] Could not read attached file:', file.name, err);
      })
      .finally(() => {
        pendingFileReads.delete(readPromise);
      });
    pendingFileReads.add(readPromise);
  }
}

function matchAttachmentsForDomChips(
  composeWindow: Element,
  chips: HTMLElement[],
): { canUseSmtp: boolean; attachments: GroupAttachmentPayload[] } {
  if (chips.length === 0) return { canUseSmtp: true, attachments: [] };
  if (isAttachmentUploadInProgress(composeWindow)) {
    return { canUseSmtp: false, attachments: [] };
  }
  const captured = composeFilesMap.get(composeWindow) ?? [];
  if (captured.length === 0) {
    return { canUseSmtp: false, attachments: [] };
  }

  const chipTexts = chips.map((c) => (c.closest('.aZo, .vI, .dO')?.textContent || c.parentElement?.textContent || '').trim());
  const used = new Set<number>();
  const matched: CapturedAttachment[] = [];

  for (const text of chipTexts) {
    const idx = captured.findIndex((att, i) => !used.has(i) && text.includes(att.filename));
    if (idx >= 0) {
      used.add(idx);
      matched.push(captured[idx]);
    }
  }

  if (matched.length !== chips.length && captured.length === chips.length) {
    return {
      canUseSmtp: captured.reduce((s, a) => s + a.size, 0) <= MAX_SMTP_ATTACHMENT_BYTES,
      attachments: captured.map(({ filename, contentType, contentBase64 }) => ({
        filename,
        contentType,
        contentBase64,
      })),
    };
  }

  if (matched.length === chips.length) {
    return {
      canUseSmtp: matched.reduce((s, a) => s + a.size, 0) <= MAX_SMTP_ATTACHMENT_BYTES,
      attachments: matched.map(({ filename, contentType, contentBase64 }) => ({
        filename,
        contentType,
        contentBase64,
      })),
    };
  }

  return { canUseSmtp: false, attachments: [] };
}

function getOrCreateSendKey(composeWindow: Element): string {
  const existing = composeWindow.getAttribute(SEND_KEY_ATTR);
  if (existing) return existing;
  const generated =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
  composeWindow.setAttribute(SEND_KEY_ATTR, generated);
  return generated;
}

function suppressDraftDiscardedSnackbar(durationMs = 2500) {
  const hideIfDraftDiscarded = () => {
    const alerts = document.querySelectorAll<HTMLElement>('[role="alert"], div.bAq, div.vh');
    for (const el of Array.from(alerts)) {
      if (el.hasAttribute('data-csl-toast')) continue;
      const text = (el.textContent || '').trim();
      if (/draft\s+discarded/i.test(text)) {
        const container = el.closest<HTMLElement>('div.bAq') || el;
        container.style.display = 'none';
      }
    }
  };
  hideIfDraftDiscarded();
  const obs = new MutationObserver(() => hideIfDraftDiscarded());
  obs.observe(document.body, { childList: true, subtree: true, characterData: true });
  setTimeout(() => obs.disconnect(), durationMs);
}

function hookSendButton(composeWindow: Element) {
  const sendBtn = getSendButton(composeWindow);
  if (!sendBtn) return;

  if (!composeWindow.hasAttribute(KEY_HOOK_ATTR)) {
    composeWindow.setAttribute(KEY_HOOK_ATTR, 'true');
    composeWindow.addEventListener('keydown', (e) => {
      const ke = e as KeyboardEvent;
      if (!(ke.ctrlKey || ke.metaKey) || ke.key !== 'Enter') return;
      if (!getTrackingEnabledSync()) return;
      const btn = getSendButton(composeWindow);
      if (!btn || btn.hasAttribute(SENDING_ATTR) || composeWindow.hasAttribute(GROUP_INFLIGHT_ATTR)) return;
      ke.preventDefault();
      ke.stopImmediatePropagation();
      btn.click();
    }, true);
  }

  if (sendBtn.hasAttribute(INJECTED_ATTR)) return;
  sendBtn.setAttribute(INJECTED_ATTR, 'true');
  console.log('[CSL] Send button hooked for compose window');

  sendBtn.addEventListener('click', async (e) => {
    if (sendBtn.hasAttribute(SENDING_ATTR)) return;
    if (!getTrackingEnabledSync()) return;

    e.stopImmediatePropagation();
    e.stopPropagation();
    e.preventDefault();

    if (composeWindow.hasAttribute(GROUP_INFLIGHT_ATTR)) {
      return;
    }

    if (!isExtensionContextValid()) {
      showToast('CSL - MailTracker was updated — refresh this Gmail tab (Ctrl+R) before sending.', 'error');
      return;
    }

    if (!(await getTrackingEnabled())) {
      sendBtn.setAttribute(SENDING_ATTR, 'true');
      sendBtn.click();
      requestAnimationFrame(() => sendBtn.removeAttribute(SENDING_ATTR));
      return;
    }

    composeWindow.setAttribute(GROUP_INFLIGHT_ATTR, 'true');
    try {
      const grouped = await getEffectiveRecipientsByField(composeWindow);
      const allGrouped = [...new Set([...grouped.to, ...grouped.cc, ...grouped.bcc])];
      const recipientSnapshot = allGrouped.length > 0 ? allGrouped.join(', ') : getRecipient(composeWindow);
      const totalGroupRecipients = grouped.to.length + grouped.cc.length + grouped.bcc.length;
      console.log('[CSL] Recipients detected -- to:', grouped.to, '| cc:', grouped.cc, '| bcc:', grouped.bcc);

      let customAttachmentToast: { text: string; type: 'info' | 'success' } | undefined;

      if (pendingFileReads.size > 0) {
        await Promise.all(Array.from(pendingFileReads));
      }
      const domChips = getComposeAttachmentChips(composeWindow);
      const { canUseSmtp, attachments } = matchAttachmentsForDomChips(composeWindow, domChips);

      if (totalGroupRecipients > 1) {
        if (domChips.length > 0 && !canUseSmtp) {
          console.log('[CSL] Native file attachment detected (un-captured or >12MB); sending natively via Gmail with shared tracking so files are preserved.');
          customAttachmentToast = {
            text: 'CSL - MailTracker: File attachment detected — sent natively via Gmail with shared tracking to preserve attachments.',
            type: 'info',
          };
        } else {
          const body = getComposeBody(composeWindow);
          const subject = getSubject(composeWindow);
          const sender = getSender();

          if (body) {
            const slowToastTimer = setTimeout(() => {
              showToast('CSL - MailTracker: Sending tracked email...', 'info');
            }, 350);
            const composeEl =
              composeWindow.closest<HTMLElement>('[role="dialog"], .nH.Hd') ||
              (composeWindow as HTMLElement);
            const prevVisibility = composeEl.style?.visibility ?? '';
            const prevOpacity = composeEl.style?.opacity ?? '';
            const prevPointer = composeEl.style?.pointerEvents ?? '';
            if (composeEl.style) {
              composeEl.style.visibility = 'hidden';
              composeEl.style.opacity = '0';
              composeEl.style.pointerEvents = 'none';
            }
            const restoreCompose = () => {
              if (composeEl.style) {
                composeEl.style.visibility = prevVisibility;
                composeEl.style.opacity = prevOpacity;
                composeEl.style.pointerEvents = prevPointer;
              }
            };

            const idempotencyKey = getOrCreateSendKey(composeWindow);
            const groupResult = await sendGroupEmail({
              subject,
              to: grouped.to,
              cc: grouped.cc,
              bcc: grouped.bcc,
              html: body.innerHTML,
              sender,
              idempotencyKey,
              ...(attachments.length > 0 ? { attachments } : {}),
            });
            clearTimeout(slowToastTimer);

            if (groupResult.ok) {
              invalidateListIconCache();
              setTimeout(() => runSafe('processListIcons', processListIcons), 500);

              if (groupResult.partial) {
                restoreCompose();
                showToast(
                  `Sent ${groupResult.sentCount} copies; ${groupResult.failedCount} failed. Click Send again to retry failed recipients safely.`,
                  'error',
                );
                return;
              }

              composeWindow.removeAttribute(SEND_KEY_ATTR);
              composeFilesMap.delete(composeWindow);
              const discardBtn = getDiscardDraftButton(composeWindow);
              if (discardBtn) {
                suppressDraftDiscardedSnackbar();
                discardBtn.click();
              }
              if (groupResult.deliveryMode === 'smtp') {
                showToast(
                  `Message sent (${groupResult.sentCount} tracked copies via SMTP with shared To/Cc).`,
                  'success',
                );
              } else {
                showToast(
                  `Sent ${groupResult.sentCount} 1-on-1 copies via Gmail API fallback (configure SMTP in Settings for shared Reply-All).`,
                  'info',
                );
              }
              return;
            }

            restoreCompose();

            if (!isExtensionContextValid()) {
              showToast('CSL - MailTracker was updated — refresh this Gmail tab (Ctrl+R) before sending.', 'error');
              return;
            }

            const status = 'status' in groupResult ? groupResult.status : 0;
            const errText = 'error' in groupResult ? groupResult.error : 'Unknown error';
            if (status === 412) {
              composeWindow.removeAttribute(SEND_KEY_ATTR);
              console.warn('[CSL] SMTP/Gmail Send not configured (or attachment requires SMTP); falling back to shared single-pixel native send.');
              showToast('CSL - MailTracker: Configure SMTP in Settings for per-recipient tracking — sent with shared pixel.', 'info');
            } else {
              // Do NOT fall back to native Gmail send when a server group send failed/timed out,
              // because partial/timeout server execution could already have delivered copies.
              console.warn('[CSL] sendGroupEmail halted safely (no native duplicate send):', status, errText);
              showToast('CSL - MailTracker: Group send failed or timed out — click Send to safely retry without duplicates.', 'error');
              return;
            }
          }
        }
      }

      const ok = await injectPixelBeforeSend(
        composeWindow,
        recipientSnapshot,
        customAttachmentToast,
      );
      if (!ok) {
        showToast('CSL - MailTracker was updated — refresh this Gmail tab (Ctrl+R) before sending.', 'error');
        return;
      }
    } catch (err) {
      if (!isExtensionContextValid()) {
        showToast('CSL - MailTracker was updated — refresh this Gmail tab (Ctrl+R) before sending.', 'error');
        return;
      }
      console.error('[CSL] Send interception failed; proceeding with native Gmail send:', err);
      showToast('CSL - MailTracker: Tracking registration error — sent normally.', 'error');
    } finally {
      composeWindow.removeAttribute(GROUP_INFLIGHT_ATTR);
    }

    sendBtn.setAttribute(SENDING_ATTR, 'true');
    sendBtn.click();
    requestAnimationFrame(() => sendBtn.removeAttribute(SENDING_ATTR));
  }, true);
}

let hiddenComposeRetryTimer: ReturnType<typeof setTimeout> | null = null;

function mountToggleButton(win: Element) {
  const sendBtn = getSendButton(win);
  const existing = win.querySelector<HTMLElement>(`#${BUTTON_ID}`);

  // Do not mount or thrash DOM on hidden/minimized compose containers,
  // but schedule one retry in case Gmail is mid-open animation.
  if (sendBtn && typeof sendBtn.offsetParent !== 'undefined' && sendBtn.offsetParent === null) {
    if (!hiddenComposeRetryTimer) {
      hiddenComposeRetryTimer = setTimeout(() => {
        hiddenComposeRetryTimer = null;
        if (isExtensionContextValid()) {
          runSafe('processComposeWindows', processComposeWindows);
        }
      }, 250);
    }
    return;
  }

  const sendTd = sendBtn?.closest<HTMLTableCellElement>('tr.btC > td') || sendBtn?.closest<HTMLTableCellElement>('td');
  const toolbarRow = sendTd?.parentElement;
  const hasTrRow = Boolean(sendTd && toolbarRow && toolbarRow.tagName === 'TR');

  if (existing) {
    const targetArea = hasTrRow ? toolbarRow : getComposeToolbar(win) || win;
    const inRightRow = targetArea ? targetArea.contains(existing) : win.contains(existing);
    const existingRect = existing.getBoundingClientRect?.();
    const existingVisible =
      (typeof existing.offsetParent === 'undefined' || existing.offsetParent !== null) &&
      (!existingRect || existingRect.width > 0);
    if (inRightRow && existingVisible) {
      return;
    }
    existing.closest(`[${BUTTON_CELL_ATTR}]`)?.remove();
    existing.remove();
  }

  if (hasTrRow && sendTd) {
    const cell = document.createElement('td');
    cell.className = 'gU';
    cell.setAttribute(BUTTON_CELL_ATTR, 'true');
    cell.style.cssText = 'flex-shrink:0;width:40px;min-width:40px;vertical-align:middle;padding:0 4px 0 6px;white-space:nowrap;overflow:visible;';
    const toggle = createToggleButton();
    cell.appendChild(toggle);
    sendTd.insertAdjacentElement('afterend', cell);
    console.log('[CSL] Mounted tracking toggle next to Send button');
    return;
  }

  // Fallback outside split-pill wrapper if Send isn't inside a tr.btC table row.
  const sendParent = sendBtn?.parentElement;
  const splitWrapper =
    sendParent && sendParent.querySelectorAll('[role="button"]').length > 1
      ? sendParent
      : sendBtn;
  if (splitWrapper?.parentElement) {
    const toggle = createToggleButton();
    splitWrapper.insertAdjacentElement('afterend', toggle);
    console.log('[CSL] Mounted tracking toggle next to Send button');
    return;
  }

  const toolbar = getComposeToolbar(win);
  if (toolbar) {
    toolbar.appendChild(createToggleButton());
    console.log('[CSL] Mounted tracking toggle in compose toolbar');
  } else {
    console.warn('[CSL] Could not find compose toolbar or Send button for toggle');
  }
}

const RECIPIENT_WATCH_ATTR = 'data-csl-recipient-watch';

function processComposeWindows() {
  for (const win of getComposeWindows()) {
    mountToggleButton(win);
    hookSendButton(win);
    if (!win.hasAttribute(RECIPIENT_WATCH_ATTR)) {
      win.setAttribute(RECIPIENT_WATCH_ATTR, 'true');
      const syncRecipients = () => rememberExpandedRecipients(win);
      win.addEventListener('input', syncRecipients, true);
      win.addEventListener('keyup', syncRecipients, true);
      win.addEventListener('click', syncRecipients, true);
      win.addEventListener('focusin', syncRecipients, true);
      win.addEventListener('focusout', syncRecipients, true);
      win.addEventListener('focusin', () => {
        lastActiveComposeWindow = win;
      }, true);
      win.addEventListener('mousedown', () => {
        lastActiveComposeWindow = win;
      }, true);
      win.addEventListener('click', (e) => {
        lastActiveComposeWindow = win;
        const target = e.target as Element | null;
        const removeBtn = target?.closest?.('[aria-label*="Remove attachment" i], [data-tooltip*="Remove attachment" i]');
        if (removeBtn) {
          const list = composeFilesMap.get(win);
          if (list && list.length > 0) {
            const chipText = (removeBtn.closest('.aZo, .vI, .dO')?.textContent || removeBtn.parentElement?.textContent || '').trim();
            const idx = list.findIndex((att) => chipText.includes(att.filename));
            if (idx >= 0) {
              list.splice(idx, 1);
            } else if (list.length === 1) {
              list.pop();
            }
          }
        }
      }, true);
    }
    rememberExpandedRecipients(win);
  }
}

const BLANK_PIXEL_DATA_URI = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';

function scrubSenderTrackingPixels() {
  if (!isSenderViewingOpenEmail()) return;
  const imgs = document.querySelectorAll<HTMLImageElement>('div[role="main"] img[src*="api/track"]');
  for (const img of Array.from(imgs)) {
    img.src = BLANK_PIXEL_DATA_URI;
  }
}

let lastEmailKey: string | null = null;

function processEmailView() {
  if (!getTrackingEnabledSync()) {
    removeSidebar();
    lastEmailKey = null;
    return;
  }

  scrubSenderTrackingPixels();

  if (!isInEmailView()) {
    if (lastEmailKey !== null) {
      removeSidebar();
      lastEmailKey = null;
    }
    return;
  }

  const subject = getOpenEmailSubject();
  if (!subject) return;
  const msgCount = document.querySelectorAll('div[role="main"] div.adn').length;
  const viewKey = `${window.location.hash}|${subject}|${msgCount}`;
  if (viewKey === lastEmailKey) return;

  lastEmailKey = viewKey;
  renderSidebar(subject);
}

function cleanupStaleStyles() {
  document.body.removeAttribute('data-csl-mailsuite-margin');
  if (document.body.style.marginRight) {
    document.body.style.marginRight = '';
  }
}

function runSafe(label: string, fn: () => unknown) {
  try {
    const res = fn();
    if (res instanceof Promise) {
      res.catch((err) => console.warn(`[CSL] ${label} async error:`, err));
    }
  } catch (err) {
    console.warn(`[CSL] ${label} error:`, err);
  }
}

async function init() {
  cleanupStaleStyles();
  await loadInitialState().catch(() => {});

  document.addEventListener('change', (e) => {
    const target = e.target as HTMLInputElement | null;
    if (!target || target.tagName !== 'INPUT' || target.type !== 'file') return;
    const compose = resolveTargetCompose(target);
    if (compose) {
      captureFilesForCompose(compose, target.files);
    }
  }, true);

  document.addEventListener('drop', (e) => {
    const dt = (e as DragEvent).dataTransfer;
    if (!dt?.files || dt.files.length === 0) return;
    const compose = resolveTargetCompose(e.target as Element | null);
    if (compose) {
      captureFilesForCompose(compose, dt.files);
    }
  }, true);

  let reloadNotified = false;
  const notifyReloadNeeded = () => {
    if (reloadNotified) return;
    reloadNotified = true;
    showToast('CSL - MailTracker was reloaded — refresh Gmail (Ctrl+R) to enable tracking.', 'info');
  };

  const isExtensionOwnMutation = (mutations: MutationRecord[]) => {
    for (const m of mutations) {
      for (const n of Array.from(m.addedNodes)) {
        if (!(n instanceof Element)) return false;
        const own =
          n.id === BUTTON_ID ||
          n.hasAttribute(BUTTON_CELL_ATTR) ||
          n.hasAttribute('data-csl-toast') ||
          n.hasAttribute('data-csl-list-icon') ||
          n.id === 'csl-mailsuite-sidebar';
        if (!own) return false;
      }
      for (const n of Array.from(m.removedNodes)) {
        if (!(n instanceof Element)) return false;
        const own =
          n.id === BUTTON_ID ||
          n.hasAttribute(BUTTON_CELL_ATTR) ||
          n.hasAttribute('data-csl-toast') ||
          n.hasAttribute('data-csl-list-icon') ||
          n.id === 'csl-mailsuite-sidebar';
        if (!own) return false;
      }
    }
    return mutations.length > 0;
  };

  let scheduledScan = false;
  const observer = new MutationObserver((mutations) => {
    if (!isExtensionContextValid()) {
      observer.disconnect();
      notifyReloadNeeded();
      return;
    }
    if (isExtensionOwnMutation(mutations)) return;
    if (scheduledScan) return;
    scheduledScan = true;
    requestAnimationFrame(() => {
      scheduledScan = false;
      if (!isExtensionContextValid()) return;
      runSafe('processComposeWindows', processComposeWindows);
      runSafe('processEmailView', processEmailView);
      runSafe('processListIcons', processListIcons);
    });
  });

  observer.observe(document.body, { childList: true, subtree: true });
  document.addEventListener('focusin', () => {
    if (!isExtensionContextValid()) return;
    runSafe('processComposeWindows', processComposeWindows);
  }, true);
  const composeWatchInterval = setInterval(() => {
    if (!isExtensionContextValid()) {
      clearInterval(composeWatchInterval);
      observer.disconnect();
      notifyReloadNeeded();
      return;
    }
    runSafe('processComposeWindows', processComposeWindows);
  }, 1500);
  window.addEventListener('hashchange', () => {
    if (!isExtensionContextValid()) {
      observer.disconnect();
      notifyReloadNeeded();
      return;
    }
    lastEmailKey = null;
    invalidateListIconCache();
    runSafe('processEmailView', processEmailView);
    runSafe('processListIcons', processListIcons);
  });

  initStorageListener((enabled) => {
    runSafe('processListIcons', processListIcons);
    if (enabled) {
      runSafe('processEmailView', processEmailView);
    } else {
      removeSidebar();
      lastEmailKey = null;
    }
  });

  runSafe('processComposeWindows', processComposeWindows);
  runSafe('processEmailView', processEmailView);
  runSafe('processListIcons', processListIcons);
}

init();