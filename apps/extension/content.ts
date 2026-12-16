import type { PlasmoCSConfig } from 'plasmo';
import { getTrackingEnabled, getTrackingEnabledSync, setTrackingEnabled, initStorageListener, loadInitialState, getApiConfigSync, isExtensionContextValid } from './lib/storage';
import {
  registerEmailDetailed,
  getPixelUrl,
  sendGroupEmail,
  uploadDocument,
  type UploadedDocument,
  type RegisterEmailResponseData,
} from './lib/api';
import type { GroupAttachmentPayload } from './lib/messages';
import { getComposeWindows, getComposeBody, getComposeToolbar, normalizeComposeBodyDom, getSubject, getRecipient, getRecipientsByField, getEffectiveRecipientsByField, rememberExpandedRecipients, getComposeAttachmentChips, isAttachmentUploadInProgress, getComposeAttachButton, getDiscardDraftButton, getSender, getSendButton, getOpenEmailSubject, isInEmailView, isSenderViewingOpenEmail } from './lib/gmail';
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
  documentIds?: string[],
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

  const reg = await registerEmailDetailed(subject, recipient, sender, documentIds);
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
  const primaryEmail = emails[0];
  const primaryId = primaryEmail.id;
  const trackingAllowed = primaryEmail.trackingAllowed !== false && Boolean(primaryId);

  normalizeComposeBodyDom(body);
  stripDocRemoveControls(body);
  applyRegisteredDocLinksToBody(body, emails, getApiConfigSync().host);
  appendPreferenceFooterToDom(body, primaryEmail.preferenceUrl);

  if (trackingAllowed && primaryId) {
    rewriteLinks(body, primaryId);

    for (const email of emails) {
      if (!email.id || email.trackingAllowed === false) continue;
      const img = document.createElement('img');
      img.src = getPixelUrl(email.id);
      img.width = 2;
      img.height = 2;
      img.style.cssText = 'display:block;width:2px;height:2px;border:0;outline:none;';
      body.appendChild(img);
      console.log('[CSL] Pixel inserted:', img.src);
    }
  } else {
    console.log('[CSL] Tracking skipped — recipient opted out globally.');
  }

  composeDocsMap.delete(composeWindow);
  showToast(
    trackingAllowed
      ? (customSuccessToast?.text ?? 'CSL - MailTracker: Email tracked & pixel attached.')
      : 'CSL - MailTracker: Recipient opted out — sent without tracking.',
    trackingAllowed ? (customSuccessToast?.type ?? 'success') : 'info',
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
  const { host: rawHost } = getApiConfigSync();
  const host = rawHost.replace(/\/+$/, '');
  linkifyPlainTextUrlsInDom(body);

  // Standard anchors — catches plain URLs, Drive/Docs pasted links, and
  // Drive chip anchors (Gmail renders attachment chips as <a> elements).
  const links = body.querySelectorAll<HTMLAnchorElement>('a[href]');
  for (const link of Array.from(links)) {
    const original = link.getAttribute('href') || '';
    if (!original || original.startsWith('mailto:') || original.startsWith('#')) continue;
    if (
      original.includes('/api/track/click/') ||
      original.startsWith(`${host}/d/`) ||
      original.includes('/tracking-preferences')
    ) {
      continue;
    }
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
    fetch(trackUrl, { method: 'GET', keepalive: true }).catch(() => { });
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
const MAX_TRACKED_DOC_BYTES = 15 * 1024 * 1024;
const ATTACH_HOOK_ATTR = 'data-csl-attach-hook';
const ATTACH_BYPASS_ATTR = 'data-csl-attach-bypass';
const ATTACH_MENU_ID = 'csl-mailsuite-attach-menu';
const DOC_CARD_ATTR = 'data-csl-doc-card';
const DOC_ID_ATTR = 'data-csl-doc-id';
const DOC_REMOVE_ATTR = 'data-csl-doc-remove';
const DOC_SPACER_ATTR = 'data-csl-doc-spacer';
const DOC_INPUT_ATTR = 'data-csl-doc-input';

type CapturedAttachment = GroupAttachmentPayload & { size: number };

const composeFilesMap = new WeakMap<Element, CapturedAttachment[]>();
const composeDocsMap = new WeakMap<Element, UploadedDocument[]>();
const pendingFileReads = new Set<Promise<void>>();
const pendingDocUploads = new Set<Promise<void>>();
let lastActiveComposeWindow: Element | null = null;

function formatDocSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1).replace(/\.0$/, '')} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1).replace(/\.0$/, '')} MB`;
}

function createComposeDocCardElement(doc: UploadedDocument, rawHost: string): HTMLElement {
  const host = rawHost.replace(/\/+$/, '');
  const wrapper = document.createElement('div');
  wrapper.setAttribute(DOC_CARD_ATTR, 'true');
  wrapper.setAttribute(DOC_ID_ATTR, doc.id);
  wrapper.setAttribute('contenteditable', 'false');
  wrapper.style.cssText = 'margin:10px 0 6px 0;display:inline-flex;align-items:center;gap:6px;max-width:100%;vertical-align:middle;';

  const anchor = document.createElement('a');
  anchor.href = `${host}/d/${doc.id}?pending=1`;
  anchor.target = '_blank';
  anchor.rel = 'noopener noreferrer';
  anchor.style.cssText =
    'display:inline-block;padding:10px 14px;border:1px solid #dadce0;border-radius:8px;background:#f8f9fa;color:#1a73e8;text-decoration:none;font-family:Roboto,Arial,sans-serif;font-size:13px;font-weight:500;';

  anchor.appendChild(document.createTextNode(`\u{1F4C4} ${doc.filename} `));

  const meta = document.createElement('span');
  meta.style.cssText = 'color:#5f6368;font-weight:400;font-size:12px;';
  meta.textContent = `(${formatDocSize(doc.sizeBytes)} \u00B7 View document)`;
  anchor.appendChild(meta);

  const removeBtn = document.createElement('button');
  removeBtn.type = 'button';
  removeBtn.setAttribute(DOC_REMOVE_ATTR, doc.id);
  removeBtn.setAttribute('title', `Remove ${doc.filename}`);
  removeBtn.setAttribute('aria-label', `Remove ${doc.filename}`);
  removeBtn.textContent = '\u00D7';
  removeBtn.style.cssText =
    'display:inline-flex;align-items:center;justify-content:center;width:24px;height:24px;border-radius:9999px;border:1px solid #dadce0;background:#ffffff;color:#5f6368;font-size:15px;font-weight:600;line-height:1;cursor:pointer;flex-shrink:0;padding:0;';

  wrapper.appendChild(anchor);
  wrapper.appendChild(removeBtn);
  return wrapper;
}

function stripDocRemoveControls(container: Element): void {
  const buttons = container.querySelectorAll(`[${DOC_REMOVE_ATTR}]`);
  for (const btn of Array.from(buttons)) {
    const parent = btn.parentElement;
    btn.remove();
    if (parent && parent.hasAttribute(DOC_CARD_ATTR)) {
      parent.style.display = '';
    }
  }
}

function removeTrackedDocumentFromCompose(composeWindow: Element, docId: string): void {
  if (!docId) return;
  const docs = composeDocsMap.get(composeWindow) ?? [];
  const removed = docs.find((d) => d.id === docId);
  composeDocsMap.set(
    composeWindow,
    docs.filter((d) => d.id !== docId),
  );

  const body = getComposeBody(composeWindow);
  if (body) {
    const cards = Array.from(body.querySelectorAll<HTMLElement>(`[${DOC_ID_ATTR}="${docId}"]`));
    for (const card of cards) {
      const next = card.nextElementSibling;
      if (
        next &&
        (next.hasAttribute(DOC_SPACER_ATTR) ||
          (next.tagName === 'DIV' && !(next.textContent || '').trim() && !next.querySelector('img,a,table')))
      ) {
        next.remove();
      }
      card.remove();
    }
    const strayAnchors = Array.from(body.querySelectorAll<HTMLAnchorElement>(`a[href*="/d/${docId}"]`));
    for (const anchor of strayAnchors) {
      const cardParent = anchor.closest<HTMLElement>(`[${DOC_CARD_ATTR}]`);
      if (cardParent) {
        cardParent.remove();
      } else {
        anchor.remove();
      }
    }
    body.dispatchEvent(new Event('input', { bubbles: true }));
  }

  if (removed) {
    showToast(`CSL - MailTracker: Removed "${removed.filename}".`, 'info');
  }
}

const PREF_FOOTER_ATTR = 'data-csl-pref-footer';

function appendPreferenceFooterToDom(body: Element, preferenceUrl?: string | null): void {
  if (!preferenceUrl) return;
  if (
    body.querySelector(`[${PREF_FOOTER_ATTR}]`) ||
    body.querySelector('a[href*="/tracking-preferences"]')
  ) {
    return;
  }
  const container = document.createElement('div');
  container.setAttribute(PREF_FOOTER_ATTR, 'true');
  container.style.cssText =
    'margin-top:20px;padding-top:10px;border-top:1px solid #e5e7eb;font-family:Arial,Helvetica,sans-serif;font-size:12px;line-height:1.5;color:#6b7280;';

  const line = document.createElement('p');
  line.style.cssText = 'margin:0;color:#6b7280;';
  line.appendChild(document.createTextNode('Sender notified with CSL Eyes - '));

  const link = document.createElement('a');
  link.href = preferenceUrl;
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  link.style.cssText = 'color:#2563eb;text-decoration:underline;';
  link.textContent = 'Manage Preferences';
  line.appendChild(link);
  container.appendChild(line);

  body.appendChild(container);
}

function insertDocCardIntoComposeBody(body: Element, cardEl: HTMLElement): void {
  const sigEl = body.querySelector('.gmail_signature_prefix, .gmail_signature, [data-smartmail="gmail_signature"]');
  if (sigEl && sigEl.parentElement) {
    sigEl.parentElement.insertBefore(cardEl, sigEl);
  } else {
    body.appendChild(cardEl);
  }
  if (!cardEl.nextSibling) {
    const spacer = document.createElement('div');
    spacer.setAttribute(DOC_SPACER_ATTR, 'true');
    spacer.appendChild(document.createElement('br'));
    cardEl.parentElement?.insertBefore(spacer, cardEl.nextSibling);
  }
}

function getActiveDocumentIdsInCompose(composeWindow: Element, body: Element | null): string[] {
  const docs = composeDocsMap.get(composeWindow) ?? [];
  if (docs.length === 0) return [];
  const activeDocs: UploadedDocument[] = [];
  const activeIds: string[] = [];
  const seen = new Set<string>();
  for (const doc of docs) {
    if (seen.has(doc.id)) continue;
    const cardAnchor = body?.querySelector<HTMLAnchorElement>(`[${DOC_ID_ATTR}="${doc.id}"] a[href]`);
    const hrefAnchor = body?.querySelector<HTMLAnchorElement>(`a[href*="/d/${doc.id}"]`);
    const anchor = cardAnchor ?? hrefAnchor;
    const presentInBody = body
      ? Boolean(anchor && (anchor.textContent || '').trim().length > 0)
      : true;
    if (presentInBody) {
      seen.add(doc.id);
      activeIds.push(doc.id);
      activeDocs.push(doc);
    }
  }
  if (body && activeDocs.length !== docs.length) {
    composeDocsMap.set(composeWindow, activeDocs);
  }
  return activeIds;
}

function applyRegisteredDocLinksToBody(
  body: Element,
  emails: RegisterEmailResponseData[],
  rawHost: string,
): void {
  const host = rawHost.replace(/\/+$/, '');
  const docLinks = emails.flatMap((e) => e.documentLinks ?? []);
  if (docLinks.length === 0) return;

  for (const link of docLinks) {
    const cardWrapper = body.querySelector<HTMLElement>(`[${DOC_ID_ATTR}="${link.documentId}"]`);
    const anchor =
      cardWrapper?.querySelector<HTMLAnchorElement>('a[href]') ??
      body.querySelector<HTMLAnchorElement>(`a[href*="/d/${link.documentId}"]`);

    if (anchor) {
      anchor.href = link.url;
      anchor.removeAttribute('data-saferedirecturl');
      if (cardWrapper) {
        cardWrapper.removeAttribute('contenteditable');
      }
      continue;
    }

    const fallbackCard = createComposeDocCardElement(
      {
        id: link.documentId,
        filename: link.filename,
        contentType: 'application/octet-stream',
        sizeBytes: link.sizeBytes,
      },
      host,
    );
    fallbackCard.removeAttribute('contenteditable');
    const fallbackAnchor = fallbackCard.querySelector<HTMLAnchorElement>('a[href]');
    if (fallbackAnchor) fallbackAnchor.href = link.url;
    insertDocCardIntoComposeBody(body, fallbackCard);
  }
}

let attachMenuDismissCleanup: (() => void) | null = null;

function closeAttachMenu() {
  document.getElementById(ATTACH_MENU_ID)?.remove();
  if (attachMenuDismissCleanup) {
    attachMenuDismissCleanup();
    attachMenuDismissCleanup = null;
  }
}

function triggerNativeGmailAttach(attachBtn: HTMLElement) {
  attachBtn.setAttribute(ATTACH_BYPASS_ATTR, 'true');
  try {
    attachBtn.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
    attachBtn.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true }));
    attachBtn.click();
  } finally {
    attachBtn.removeAttribute(ATTACH_BYPASS_ATTR);
  }
}

function handleAddTrackedDocuments(composeWindow: Element) {
  if (!isExtensionContextValid()) {
    showToast('CSL - MailTracker was updated — refresh this Gmail tab (Ctrl+R) before attaching.', 'error');
    return;
  }
  const cfg = getApiConfigSync();
  if (!cfg.token) {
    showToast('Sign in from the CSL - MailTracker popup before attaching tracked documents.', 'error');
    return;
  }

  const input = document.createElement('input');
  input.type = 'file';
  input.multiple = true;
  input.setAttribute(DOC_INPUT_ATTR, 'true');
  input.style.cssText = 'position:fixed;left:-9999px;top:-9999px;opacity:0;pointer-events:none;';
  document.body.appendChild(input);

  const cleanupInput = () => {
    input.remove();
  };

  input.addEventListener(
    'change',
    () => {
      const files = input.files ? Array.from(input.files) : [];
      cleanupInput();
      if (files.length === 0) return;

      for (const file of files) {
        if (file.size <= 0) {
          showToast(`"${file.name}" is empty and cannot be tracked.`, 'error');
          continue;
        }
        if (file.size > MAX_TRACKED_DOC_BYTES) {
          showToast(`"${file.name}" exceeds the 15 MB tracked document limit.`, 'error');
          continue;
        }

        showToast(`Uploading "${file.name}" for document tracking...`, 'info');
        const uploadTask = file
          .arrayBuffer()
          .then(async (buf) => {
            const uploaded = await uploadDocument({
              filename: file.name || 'document',
              contentType: file.type || 'application/octet-stream',
              contentBase64: arrayBufferToBase64(buf),
            });
            if (!uploaded) {
              showToast(`Could not upload "${file.name}" for tracking. Check your connection or sign in again.`, 'error');
              return;
            }
            const list = composeDocsMap.get(composeWindow) ?? [];
            list.push(uploaded);
            composeDocsMap.set(composeWindow, list);

            const body = getComposeBody(composeWindow);
            if (body) {
              const latestHost = getApiConfigSync().host || cfg.host;
              const card = createComposeDocCardElement(uploaded, latestHost);
              insertDocCardIntoComposeBody(body, card);
              body.dispatchEvent(new Event('input', { bubbles: true }));
            }
            showToast(`Tracked document link inserted for "${uploaded.filename}".`, 'success');
          })
          .catch((err) => {
            console.warn('[CSL] Add document upload error:', file.name, err);
            showToast(`Failed to attach tracked document "${file.name}".`, 'error');
          })
          .finally(() => {
            pendingDocUploads.delete(uploadTask);
          });
        pendingDocUploads.add(uploadTask);
      }
    },
    { once: true },
  );

  input.addEventListener('cancel', cleanupInput, { once: true });
  input.click();
}

function openAttachMenu(composeWindow: Element, attachBtn: HTMLElement) {
  const existing = document.getElementById(ATTACH_MENU_ID);
  if (existing && existing.getAttribute('data-anchor-match') === attachBtn.getAttribute('data-csl-anchor-id')) {
    closeAttachMenu();
    return;
  }
  closeAttachMenu();

  let anchorId = attachBtn.getAttribute('data-csl-anchor-id');
  if (!anchorId) {
    anchorId = `csl-att-${Math.random().toString(36).slice(2, 9)}`;
    attachBtn.setAttribute('data-csl-anchor-id', anchorId);
  }

  const menu = document.createElement('div');
  menu.id = ATTACH_MENU_ID;
  menu.setAttribute('data-csl-attach-menu', 'true');
  menu.setAttribute('data-anchor-match', anchorId);
  menu.setAttribute('role', 'menu');
  menu.style.cssText = [
    'position:fixed',
    'z-index:100000',
    'min-width:248px',
    'background:#fff',
    'border:1px solid #dadce0',
    'border-radius:10px',
    'box-shadow:0 4px 16px rgba(60,64,67,0.22)',
    'padding:6px 0',
    'font-family:"Google Sans",Roboto,Arial,sans-serif',
    'color:#202124',
  ].join(';');

  const makeItem = (iconSvg: string, title: string, subtitle: string, onSelect: () => void) => {
    const item = document.createElement('button');
    item.type = 'button';
    item.setAttribute('role', 'menuitem');
    item.style.cssText = [
      'width:100%',
      'display:flex',
      'align-items:flex-start',
      'gap:10px',
      'padding:9px 14px',
      'border:none',
      'background:transparent',
      'text-align:left',
      'cursor:pointer',
      'transition:background 0.12s',
    ].join(';');

    const iconWrap = document.createElement('span');
    iconWrap.style.cssText = 'display:inline-flex;align-items:center;justify-content:center;width:20px;height:20px;flex-shrink:0;margin-top:1px;';
    iconWrap.innerHTML = iconSvg;

    const textWrap = document.createElement('span');
    textWrap.style.cssText = 'display:flex;flex-direction:column;gap:2px;';

    const titleEl = document.createElement('span');
    titleEl.style.cssText = 'font-size:13px;font-weight:500;color:#202124;line-height:1.25;';
    titleEl.textContent = title;

    const subEl = document.createElement('span');
    subEl.style.cssText = 'font-size:11px;color:#5f6368;line-height:1.25;';
    subEl.textContent = subtitle;

    textWrap.appendChild(titleEl);
    textWrap.appendChild(subEl);
    item.appendChild(iconWrap);
    item.appendChild(textWrap);

    item.addEventListener('mouseenter', () => {
      item.style.background = '#f1f3f4';
    });
    item.addEventListener('mouseleave', () => {
      item.style.background = 'transparent';
    });
    item.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      closeAttachMenu();
      onSelect();
    });
    return item;
  };

  const paperclipSvg = `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#5f6368" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21.44 11.05l-9.19 9.19a6 6 0 0 1-8.49-8.49l9.19-9.19a4 4 0 0 1 5.66 5.66l-9.2 9.19a2 2 0 0 1-2.83-2.83l8.49-8.48"/></svg>`;
  const docSvg = `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#1a73e8" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="16" y1="13" x2="8" y2="13"/><line x1="16" y1="17" x2="8" y2="17"/></svg>`;

  menu.appendChild(
    makeItem(
      paperclipSvg,
      'Attach files',
      'Standard Gmail attachment (not tracked)',
      () => triggerNativeGmailAttach(attachBtn),
    ),
  );

  const divider = document.createElement('div');
  divider.style.cssText = 'height:1px;background:#e8eaed;margin:4px 0;';
  menu.appendChild(divider);

  menu.appendChild(
    makeItem(
      docSvg,
      'Add documents',
      'Tracked link in email body (opens, time & downloads)',
      () => handleAddTrackedDocuments(composeWindow),
    ),
  );

  document.body.appendChild(menu);

  const btnRect = attachBtn.getBoundingClientRect();
  const menuRect = menu.getBoundingClientRect();
  const left = Math.max(8, Math.min(btnRect.left, window.innerWidth - menuRect.width - 8));
  const topAbove = btnRect.top - menuRect.height - 6;
  const top = topAbove >= 8 ? topAbove : Math.min(window.innerHeight - menuRect.height - 8, btnRect.bottom + 6);
  menu.style.left = `${Math.round(left)}px`;
  menu.style.top = `${Math.round(top)}px`;

  const onOutsideMouseDown = (ev: MouseEvent) => {
    const t = ev.target as Node | null;
    if (t && (menu.contains(t) || attachBtn.contains(t))) return;
    closeAttachMenu();
  };
  const onKeyDown = (ev: KeyboardEvent) => {
    if (ev.key === 'Escape') closeAttachMenu();
  };
  document.addEventListener('mousedown', onOutsideMouseDown, true);
  document.addEventListener('keydown', onKeyDown, true);
  attachMenuDismissCleanup = () => {
    document.removeEventListener('mousedown', onOutsideMouseDown, true);
    document.removeEventListener('keydown', onKeyDown, true);
  };
}

function hookAttachButton(composeWindow: Element) {
  const attachBtn = getComposeAttachButton(composeWindow);
  if (!attachBtn || attachBtn.hasAttribute(ATTACH_HOOK_ATTR)) return;
  attachBtn.setAttribute(ATTACH_HOOK_ATTR, 'true');

  const interceptPreClick = (e: Event) => {
    if (attachBtn.hasAttribute(ATTACH_BYPASS_ATTR)) return;
    if (!getTrackingEnabledSync()) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    e.stopPropagation();
  };

  attachBtn.addEventListener('pointerdown', interceptPreClick, true);
  attachBtn.addEventListener('mousedown', interceptPreClick, true);
  attachBtn.addEventListener(
    'click',
    (e) => {
      if (attachBtn.hasAttribute(ATTACH_BYPASS_ATTR)) return;
      if (!getTrackingEnabledSync()) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      e.stopPropagation();
      openAttachMenu(composeWindow, attachBtn);
    },
    true,
  );
}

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

function syncCapturedFilesWithDomChips(composeWindow: Element): CapturedAttachment[] {
  const captured = composeFilesMap.get(composeWindow) ?? [];
  if (captured.length === 0) return [];
  const chips = getComposeAttachmentChips(composeWindow);
  if (chips.length === 0) {
    composeFilesMap.delete(composeWindow);
    return [];
  }
  const chipTexts = chips.map((c) =>
    `${c.getAttribute?.('aria-label') || ''} ${c.getAttribute?.('data-tooltip') || ''} ${c.closest('.aZo, .vI, .dO')?.textContent || c.parentElement?.textContent || ''}`.trim(),
  );
  const used = new Set<number>();
  const kept: CapturedAttachment[] = [];
  for (const text of chipTexts) {
    const idx = captured.findIndex((att, i) => !used.has(i) && text.includes(att.filename));
    if (idx >= 0) {
      used.add(idx);
      kept.push(captured[idx]);
    }
  }
  if (kept.length === chips.length) {
    composeFilesMap.set(composeWindow, kept);
    return kept;
  }
  return captured;
}

function captureFilesForCompose(composeWindow: Element, fileList: FileList | null | undefined): void {
  if (!fileList || fileList.length === 0) return;
  const existing = syncCapturedFilesWithDomChips(composeWindow);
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
  if (chips.length === 0) {
    composeFilesMap.delete(composeWindow);
    return { canUseSmtp: true, attachments: [] };
  }
  if (isAttachmentUploadInProgress(composeWindow)) {
    return { canUseSmtp: false, attachments: [] };
  }
  const captured = composeFilesMap.get(composeWindow) ?? [];
  if (captured.length === 0) {
    return { canUseSmtp: false, attachments: [] };
  }

  const chipTexts = chips.map((c) =>
    `${c.getAttribute?.('aria-label') || ''} ${c.getAttribute?.('data-tooltip') || ''} ${c.closest('.aZo, .vI, .dO')?.textContent || c.parentElement?.textContent || ''}`.trim(),
  );
  const used = new Set<number>();
  const matched: CapturedAttachment[] = [];

  for (const text of chipTexts) {
    const idx = captured.findIndex((att, i) => !used.has(i) && text.includes(att.filename));
    if (idx >= 0) {
      used.add(idx);
      matched.push(captured[idx]);
    }
  }

  if (matched.length === chips.length) {
    composeFilesMap.set(composeWindow, matched);
    return {
      canUseSmtp: matched.reduce((s, a) => s + a.size, 0) <= MAX_SMTP_ATTACHMENT_BYTES,
      attachments: matched.map(({ filename, contentType, contentBase64 }) => ({
        filename,
        contentType,
        contentBase64,
      })),
    };
  }

  if (captured.length === chips.length) {
    return {
      canUseSmtp: captured.reduce((s, a) => s + a.size, 0) <= MAX_SMTP_ATTACHMENT_BYTES,
      attachments: captured.map(({ filename, contentType, contentBase64 }) => ({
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
      if (pendingDocUploads.size > 0) {
        await Promise.all(Array.from(pendingDocUploads));
      }
      const domChips = getComposeAttachmentChips(composeWindow);
      const { canUseSmtp, attachments } = matchAttachmentsForDomChips(composeWindow, domChips);
      const activeDocumentIds = getActiveDocumentIdsInCompose(composeWindow, getComposeBody(composeWindow));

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
            const cleanBody = body.cloneNode(true) as Element;
            stripDocRemoveControls(cleanBody);
            const groupResult = await sendGroupEmail({
              subject,
              to: grouped.to,
              cc: grouped.cc,
              bcc: grouped.bcc,
              html: cleanBody.innerHTML,
              sender,
              idempotencyKey,
              ...(attachments.length > 0 ? { attachments } : {}),
              ...(activeDocumentIds.length > 0 ? { documentIds: activeDocumentIds } : {}),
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
              composeDocsMap.delete(composeWindow);
              const discardBtn = getDiscardDraftButton(composeWindow);
              if (discardBtn) {
                suppressDraftDiscardedSnackbar();
                discardBtn.click();
              }
              const optedOut = groupResult.optedOutCount ?? 0;
              const optOutSuffix =
                optedOut > 0 ? ` (${optedOut} opted out \u2014 sent untracked)` : '';
              if (groupResult.deliveryMode === 'smtp') {
                showToast(
                  `Message sent (${groupResult.sentCount} copies via SMTP with shared To/Cc)${optOutSuffix}.`,
                  'success',
                );
              } else {
                showToast(
                  `Sent ${groupResult.sentCount} 1-on-1 copies via Gmail API fallback${optOutSuffix}.`,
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
        activeDocumentIds,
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
    hookAttachButton(win);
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
      win.addEventListener('mousedown', (e) => {
        lastActiveComposeWindow = win;
        const target = e.target as Element | null;
        if (target?.closest?.(`[${DOC_REMOVE_ATTR}]`)) {
          e.preventDefault();
          e.stopPropagation();
        }
      }, true);
      win.addEventListener('click', (e) => {
        lastActiveComposeWindow = win;
        const target = e.target as Element | null;
        const docRemoveBtn = target?.closest?.<HTMLElement>(`[${DOC_REMOVE_ATTR}]`);
        if (docRemoveBtn) {
          e.preventDefault();
          e.stopPropagation();
          e.stopImmediatePropagation();
          const docId =
            docRemoveBtn.getAttribute(DOC_REMOVE_ATTR) ||
            docRemoveBtn.closest<HTMLElement>(`[${DOC_ID_ATTR}]`)?.getAttribute(DOC_ID_ATTR) ||
            '';
          removeTrackedDocumentFromCompose(win, docId);
          return;
        }
        const removeBtn = target?.closest?.(
          '[aria-label*="Remove attachment" i], [data-tooltip*="Remove attachment" i], .vq, .aZo [role="button"], .vI [role="button"], .dO [role="button"]',
        );
        if (removeBtn) {
          const list = composeFilesMap.get(win);
          if (list && list.length > 0) {
            const chipText = `${removeBtn.getAttribute('aria-label') || ''} ${removeBtn.getAttribute('data-tooltip') || ''} ${removeBtn.closest('.aZo, .vI, .dO')?.textContent || removeBtn.parentElement?.textContent || ''}`.trim();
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

  if (window.location.hash.toLowerCase().includes('sent')) {
    const host = getApiConfigSync().host.replace(/\/+$/, '');
    if (host) {
      const docLinks = document.querySelectorAll<HTMLAnchorElement>(`div[role="main"] a[href^="${host}/d/"]`);
      for (const anchor of Array.from(docLinks)) {
        if (!anchor.href.includes('preview=1')) {
          anchor.href += anchor.href.includes('?') ? '&preview=1' : '?preview=1';
        }
      }
    }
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
    removeSidebar();
    lastEmailKey = null;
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
  await loadInitialState().catch(() => { });

  document.addEventListener('change', (e) => {
    const target = e.target as HTMLInputElement | null;
    if (!target || target.tagName !== 'INPUT' || target.type !== 'file') return;
    if (target.hasAttribute(DOC_INPUT_ATTR)) return;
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
          n.id === ATTACH_MENU_ID ||
          n.hasAttribute(BUTTON_CELL_ATTR) ||
          n.hasAttribute(DOC_INPUT_ATTR) ||
          n.hasAttribute(DOC_CARD_ATTR) ||
          n.hasAttribute('data-csl-toast') ||
          n.hasAttribute('data-csl-list-icon') ||
          n.id === 'csl-mailsuite-sidebar';
        if (!own) return false;
      }
      for (const n of Array.from(m.removedNodes)) {
        if (!(n instanceof Element)) return false;
        const own =
          n.id === BUTTON_ID ||
          n.id === ATTACH_MENU_ID ||
          n.hasAttribute(BUTTON_CELL_ATTR) ||
          n.hasAttribute(DOC_INPUT_ATTR) ||
          n.hasAttribute(DOC_CARD_ATTR) ||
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
    if (!isInEmailView()) {
      removeSidebar();
    }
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