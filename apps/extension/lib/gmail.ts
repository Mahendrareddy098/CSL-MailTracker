const COMPOSE_WINDOW_SELECTORS = [
  'div.M9',
  'div.AD',
  'div[role="dialog"][aria-label*="New"]',
  'div[role="dialog"][aria-label*="message"]',
  'div[role="dialog"][aria-label*="Message"]',
  'div[role="dialog"][aria-label*="Reply"]',
  'div[role="dialog"][aria-label*="Compose"]',
];

export function getComposeWindows(): Element[] {
  const matched: Element[] = [];
  for (const sel of COMPOSE_WINDOW_SELECTORS) {
    const els = Array.from(document.querySelectorAll(sel)).filter(
      (el) => Boolean(getComposeBody(el) || getSendButton(el))
    );
    for (const el of els) {
      if (!matched.includes(el)) {
        matched.push(el);
      }
    }
  }

  const bodies = document.querySelectorAll<HTMLElement>(
    'div[role="textbox"][aria-label*="Message Body"], div[role="textbox"][g_editable="true"], div[contenteditable="true"][aria-label*="Message"]'
  );
  for (const body of Array.from(bodies)) {
    const container =
      body.closest('div.M9, div.AD, div[role="dialog"]') ||
      body.closest('form') ||
      findComposeAncestor(body);
    if (container && !matched.includes(container)) {
      matched.push(container);
    }
  }

  // Keep innermost distinct compose containers, while dropping incomplete inner
  // fragments that sit inside an outer container holding both body and Send.
  const hasBoth = (el: Element) => Boolean(getComposeBody(el) && getSendButton(el));
  return matched.filter((el) => {
    const elBoth = hasBoth(el);
    const hasBetterInner = matched.some(
      (other) =>
        other !== el &&
        typeof el.contains === 'function' &&
        el.contains(other) &&
        (!elBoth || hasBoth(other)),
    );
    if (hasBetterInner) return false;
    const insideCompleteOuter =
      !elBoth &&
      matched.some(
        (parent) =>
          parent !== el &&
          typeof parent.contains === 'function' &&
          parent.contains(el) &&
          hasBoth(parent),
      );
    return !insideCompleteOuter;
  });
}

/**
 * Removes accidental empty leading lines and Gmail's borderless leading indent
 * `<blockquote style="margin: 0 0 0 40px; border: none">` wrapper from the
 * live compose DOM before 1-on-1 native send, preserving signatures and quotes.
 */
export function normalizeComposeBodyDom(body: Element): void {
  const isEmptyBreakNode = (node: Node): boolean => {
    if (node.nodeType === 3) {
      return !((node.textContent || '').replace(/\u00a0/g, ' ').trim());
    }
    if (node.nodeType !== 1) return false;
    const el = node as Element;
    const tag = el.tagName?.toUpperCase();
    if (tag === 'BR') return true;
    if (tag === 'DIV' || tag === 'P' || tag === 'SPAN') {
      if (el.className && /gmail_signature|gmail_quote/i.test(String(el.className))) {
        return false;
      }
      if (el.querySelector?.('img, a, table, .gmail_signature, .gmail_quote')) {
        return false;
      }
      return !((el.textContent || '').replace(/\u00a0/g, ' ').trim());
    }
    return false;
  };

  let guard = 0;
  while (body.firstChild && guard < 20) {
    guard += 1;
    const first = body.firstChild;
    if (isEmptyBreakNode(first)) {
      body.removeChild(first);
      continue;
    }
    if (first.nodeType === 1) {
      const el = first as Element;
      const tag = el.tagName?.toUpperCase();
      const cls = el.getAttribute?.('class') || '';
      const style = el.getAttribute?.('style') || '';
      if (
        tag === 'BLOCKQUOTE' &&
        !/gmail_quote/i.test(cls) &&
        /border\s*:\s*none/i.test(style)
      ) {
        while (el.firstChild) {
          body.insertBefore(el.firstChild, el);
        }
        body.removeChild(el);
        continue;
      }
    }
    break;
  }
}

function findComposeAncestor(body: HTMLElement): Element | null {
  let el: HTMLElement | null = body;
  for (let i = 0; i < 15 && el; i++) {
    el = el.parentElement;
    if (!el) break;
    if (el.querySelector('input[name="subjectbox"], input[name="subject"]') &&
      el.querySelector('div[role="textbox"], div[contenteditable="true"]')) {
      return el;
    }
  }
  return null;
}

export function getComposeBody(composeWindow: Element): HTMLElement | null {
  const selectors = [
    'div[role="textbox"][aria-label="Message Body"]',
    'div[role="textbox"][g_editable="true"]',
    'div[contenteditable="true"][aria-label*="Message"]',
    'div[role="textbox"][aria-label*="body" i]',
    'div.editable[contenteditable="true"]',
  ];
  for (const s of selectors) {
    const el = composeWindow.querySelector<HTMLElement>(s);
    if (el) return el;
  }
  return null;
}

export function getComposeToolbar(composeWindow: Element): HTMLElement | null {
  const selectors = [
    'tr.btC td.gU',
    'td.gU',
    'div[role="toolbar"]',
    'tr.btC',
  ];
  for (const s of selectors) {
    const el = composeWindow.querySelector<HTMLElement>(s);
    if (el) return el;
  }
  const sendBtn = getSendButton(composeWindow);
  return sendBtn?.parentElement ?? null;
}

export function getSubject(composeWindow: Element): string {
  const input = composeWindow.querySelector<HTMLInputElement>('input[name="subjectbox"], input[name="subject"], input[aria-label*="Subject"]');
  return input?.value || 'Unknown Subject';
}

const EMAIL_RE = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g;

function extractEmails(raw: string | null | undefined): string[] {
  if (!raw) return [];
  const matches = raw.match(EMAIL_RE);
  return matches ? matches.map((m) => m.toLowerCase()) : [];
}

const ALWAYS_EXCLUDED_ANCESTOR_SELECTOR =
  '[aria-label*="From" i], select[aria-label*="From" i], [data-tooltip*="From" i], [name="from"], [data-fields="from"], .az2, .az3, .az4, [role="menu"], [role="menuitem"], .agL, .aL8, .J-M, [role="textbox"], [g_editable="true"], [contenteditable="true"], [name="subjectbox"], [name="subject"], [aria-label*="Subject" i], .gmail_quote, .gmail_attr, .aXjCH';

const RECIPIENT_FIELD_CONTAINER_SELECTOR =
  '[name="to"], [name="cc"], [name="bcc"], [data-fields="to"], [data-fields="cc"], [data-fields="bcc"], [peoplekit-id], [aria-label*="To" i][role="listbox"], [aria-label*="Cc" i][role="listbox"], [aria-label*="Bcc" i][role="listbox"], [aria-label*="Recipient" i][role="listbox"]';

const THREAD_ANCESTOR_SELECTOR = '.h7, .adn, .gs, .gE, .gF, .kv, .gD, .go, .ii';

function isExcludedRecipientNode(el: Element, composeWindow?: Element): boolean {
  if (el.closest?.(ALWAYS_EXCLUDED_ANCESTOR_SELECTOR)) {
    return true;
  }
  const listboxOrOption = el.closest?.('[role="listbox"], [role="option"]');
  if (listboxOrOption) {
    const isAutocompleteListbox = Boolean(
      el.closest?.(
        '[role="listbox"]:not([aria-label*="To" i]):not([aria-label*="Cc" i]):not([aria-label*="Bcc" i]):not([aria-label*="Recipient" i])'
      )
    );
    const inRecipientField = !isAutocompleteListbox && Boolean(el.closest?.(RECIPIENT_FIELD_CONTAINER_SELECTOR));
    const isChip =
      Boolean(el.getAttribute?.('email') || el.getAttribute?.('data-email')) ||
      Boolean(el.querySelector?.('[aria-label*="Remove" i]'));
    if (!inRecipientField && !isChip) {
      return true;
    }
  }
  const threadMatch = el.closest?.(THREAD_ANCESTOR_SELECTOR);
  if (threadMatch && (!composeWindow || typeof composeWindow.contains !== 'function' || composeWindow.contains(threadMatch))) {
    return true;
  }
  const row = el.closest?.('tr');
  if (row && !row.querySelector?.('table')) {
    const firstCell = row.children?.[0];
    const firstCellText = firstCell?.textContent?.trim().toLowerCase();
    if (firstCellText === 'from' || firstCellText === 'subject') {
      return true;
    }
  }
  return false;
}

function detectRecipientField(el: Element): 'to' | 'cc' | 'bcc' {
  if (el.closest?.('[name="bcc"], [data-fields="bcc"], [aria-label*="Bcc" i], tr[aria-label*="Bcc" i]')) {
    return 'bcc';
  }
  if (el.closest?.('[name="cc"], [data-fields="cc"], [aria-label*="Cc" i], tr[aria-label*="Cc" i]')) {
    return 'cc';
  }
  const nameAttr = el.getAttribute?.('name')?.toLowerCase();
  if (nameAttr === 'bcc') return 'bcc';
  if (nameAttr === 'cc') return 'cc';
  const row = el.closest?.('tr');
  const rowLabel = row?.querySelector?.('span[aria-label], div[aria-label], label')?.textContent?.trim().toLowerCase();
  if (rowLabel === 'bcc') return 'bcc';
  if (rowLabel === 'cc') return 'cc';
  return 'to';
}

export function getRecipient(composeWindow: Element): string {
  const grouped = getRecipientsByField(composeWindow);
  const all = [...new Set([...grouped.to, ...grouped.cc, ...grouped.bcc])];
  return all.length > 0 ? all.join(', ') : 'Unknown Recipient';
}

export function getRecipientsByField(composeWindow: Element): { to: string[]; cc: string[]; bcc: string[] } {
  const to = new Set<string>();
  const cc = new Set<string>();
  const bcc = new Set<string>();

  const addForElement = (el: Element, rawValue: string | null | undefined) => {
    const emails = extractEmails(rawValue);
    if (emails.length === 0) return;
    const field = detectRecipientField(el);
    const bucket = field === 'bcc' ? bcc : field === 'cc' ? cc : to;
    for (const email of emails) bucket.add(email);
  };

  // 1. Selected recipient chips + collapsed summary/tooltip attributes carrying email addresses
  const chipCandidates = composeWindow.querySelectorAll<HTMLElement>(
    '[email], [data-email], [data-hovercard-id], [role="listitem"][aria-label*="@"], [aria-label*="@"], [data-tooltip*="@"], [title*="@"]'
  );
  for (const el of Array.from(chipCandidates)) {
    if (isExcludedRecipientNode(el, composeWindow) || el.closest?.('tr.btC')) continue;
    addForElement(el, el.getAttribute('email'));
    addForElement(el, el.getAttribute('data-email'));
    addForElement(el, el.getAttribute('data-hovercard-id'));
    addForElement(el, el.getAttribute('aria-label'));
    addForElement(el, el.getAttribute('data-tooltip'));
    addForElement(el, el.getAttribute('title'));
  }

  // 2. Hidden To/Cc/Bcc form inputs + live text/combobox inputs (excludes From/Subject/unrelated hidden inputs)
  const inputs = composeWindow.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>('input, textarea');
  for (const input of Array.from(inputs)) {
    if (isExcludedRecipientNode(input, composeWindow)) continue;
    const name = (input.getAttribute('name') || '').toLowerCase();
    const type = (input.getAttribute('type') || '').toLowerCase();
    const aria = (input.getAttribute('aria-label') || '').toLowerCase();
    const inRecipientContainer = Boolean(
      input.closest?.('[name="to"], [name="cc"], [name="bcc"], [data-fields="to"], [data-fields="cc"], [data-fields="bcc"], [peoplekit-id]')
    );
    if (type === 'hidden' && name !== 'to' && name !== 'cc' && name !== 'bcc' && !inRecipientContainer) {
      continue;
    }
    if (/from|subject|draft|compose|thread|sig|rm/.test(name) || aria.includes('subject') || aria.includes('from')) {
      continue;
    }
    addForElement(input, input.value);
  }

  // 3. Deduplicate across fields (To > Cc > Bcc)
  const ccUnique = Array.from(cc).filter((addr) => !to.has(addr));
  const ccSet = new Set(ccUnique);
  const bccUnique = Array.from(bcc).filter((addr) => !to.has(addr) && !ccSet.has(addr));

  return {
    to: Array.from(to),
    cc: ccUnique,
    bcc: bccUnique,
  };
}

export type GroupedRecipients = { to: string[]; cc: string[]; bcc: string[] };

const MORE_PILL_RE = /^(?:\+?\d+\s*more(?:\s+recipients?)?|\d+\s+other[s]?|\+\d+|and\s+\d+\s+more)$/i;
const expandedRecipientsCache = new WeakMap<Element, GroupedRecipients>();

function countGroupedRecipients(grouped: GroupedRecipients): number {
  return grouped.to.length + grouped.cc.length + grouped.bcc.length;
}

function dedupeNestedElements(elements: HTMLElement[]): HTMLElement[] {
  return elements.filter((el) => {
    const isButtonLike = Boolean(el.matches?.('button, [role="button"], [tabindex]'));
    return !elements.some((other) => {
      if (other === el) return false;
      if (el.contains?.(other)) {
        const otherIsButton = Boolean(other.matches?.('button, [role="button"], [tabindex]'));
        // Drop outer wrapper unless outer is interactive and inner is just a label span
        return !(isButtonLike && !otherIsButton);
      }
      if (other.contains?.(el)) {
        const otherIsButton = Boolean(other.matches?.('button, [role="button"], [tabindex]'));
        // Drop inner span if outer interactive button is already in the list
        return otherIsButton && !isButtonLike;
      }
      return false;
    });
  });
}

function findCollapsedSummaryElements(composeWindow: Element): HTMLElement[] {
  const els = Array.from(
    composeWindow.querySelectorAll<HTMLElement>(
      'div.aoD.hl, div.oL.aDm, div.fX.aiL, [aria-label*="more" i][role="button"], [data-tooltip*="more" i]'
    )
  ).filter((el) => !isExcludedRecipientNode(el, composeWindow) && !el.closest?.('tr.btC'));
  return dedupeNestedElements(els);
}

function findMorePillElements(composeWindow: Element): HTMLElement[] {
  const els = Array.from(composeWindow.querySelectorAll<HTMLElement>('span, div, button, a')).filter((el) => {
    if (isExcludedRecipientNode(el, composeWindow) || el.closest?.('tr.btC')) return false;
    if (el.children && el.children.length > 4) return false;
    const text = el.textContent?.trim() || '';
    const aria = el.getAttribute?.('aria-label')?.trim() || '';
    const tooltip = el.getAttribute?.('data-tooltip')?.trim() || '';
    return (
      (text.length > 0 && text.length < 40 && MORE_PILL_RE.test(text)) ||
      (aria.length > 0 && aria.length < 48 && /\b\d+\s+more\b/i.test(aria)) ||
      (tooltip.length > 0 && tooltip.length < 48 && /\b\d+\s+more\b/i.test(tooltip))
    );
  });
  return dedupeNestedElements(els);
}

function findRecipientFocusTargets(composeWindow: Element): HTMLElement[] {
  const els = Array.from(
    composeWindow.querySelectorAll<HTMLElement>(
      'input[aria-label*="To" i], input[aria-label*="Cc" i], input[aria-label*="Bcc" i], input[aria-label*="recipient" i], [role="combobox"][aria-label*="recipient" i], [name="to"], [name="cc"], [name="bcc"], [data-fields="to"], [data-fields="cc"], [data-fields="bcc"]'
    )
  ).filter((el) => !isExcludedRecipientNode(el, composeWindow) && !el.closest?.('tr.btC'));
  return dedupeNestedElements(els);
}

function isEditingRecipients(composeWindow: Element): boolean {
  const active = typeof document !== 'undefined' ? document.activeElement : null;
  if (!active || !composeWindow.contains?.(active)) return false;
  if (isExcludedRecipientNode(active, composeWindow)) return false;
  if (active.closest?.('tr.btC')) return false;

  const name = (active.getAttribute?.('name') || '').toLowerCase();
  const aria = (active.getAttribute?.('aria-label') || '').toLowerCase();
  if (/from|subject|draft|compose|thread|sig|rm/.test(name) || aria.includes('subject') || aria.includes('message body')) {
    return false;
  }

  return (
    name === 'to' ||
    name === 'cc' ||
    name === 'bcc' ||
    Boolean(
      active.closest?.(
        '[name="to"], [name="cc"], [name="bcc"], [data-fields="to"], [data-fields="cc"], [data-fields="bcc"], [aria-label*="recipient" i], [aria-label^="To" i], [aria-label^="Cc" i], [aria-label^="Bcc" i], [peoplekit-id]'
      )
    )
  );
}

export function isRecipientAreaCollapsed(composeWindow: Element): boolean {
  if (isEditingRecipients(composeWindow)) return false;

  if (findMorePillElements(composeWindow).length > 0) return true;
  const summaries = findCollapsedSummaryElements(composeWindow);
  return summaries.some((el) => el.offsetParent !== null);
}

/**
 * Snapshot selected recipients while the To/Cc/Bcc area is expanded (before
 * Gmail collapses overflow chips into a summary pill when focus moves away).
 */
export function rememberExpandedRecipients(composeWindow: Element): void {
  if (isRecipientAreaCollapsed(composeWindow)) return;
  const current = getRecipientsByField(composeWindow);
  const cached = expandedRecipientsCache.get(composeWindow);

  // While user is actively editing recipients, always record exact state (supports additions & deletions).
  // When focus is outside recipients (Subject/Body/Send), never shrink the cached list due to collapse timing.
  if (isEditingRecipients(composeWindow) || !cached || countGroupedRecipients(current) >= countGroupedRecipients(cached)) {
    expandedRecipientsCache.set(composeWindow, current);
  }
}

function triggerClickAndFocus(el: HTMLElement): void {
  try {
    el.focus?.();
  } catch {
    // Ignore unfocusable element
  }
  for (const evtName of ['pointerdown', 'mousedown', 'focusin', 'pointerup', 'mouseup', 'click'] as const) {
    try {
      if (evtName.startsWith('pointer') && typeof PointerEvent !== 'undefined') {
        el.dispatchEvent(new PointerEvent(evtName, { bubbles: true, cancelable: true }));
      } else if (evtName === 'focusin' && typeof FocusEvent !== 'undefined') {
        el.dispatchEvent(new FocusEvent(evtName, { bubbles: true }));
      } else if (typeof MouseEvent !== 'undefined') {
        el.dispatchEvent(new MouseEvent(evtName, { bubbles: true, cancelable: true }));
      }
    } catch {
      // Ignore synthetic event errors in non-DOM test environments
    }
  }
  try {
    el.click?.();
  } catch {
    // Ignore non-clickable node
  }
}

async function waitForRecipientChange(
  composeWindow: Element,
  baselineCount: number,
  maxWaitMs = 140,
): Promise<boolean> {
  const isSettled = () => {
    const nowCount = countGroupedRecipients(getRecipientsByField(composeWindow));
    if (nowCount > baselineCount) return true;
    return findMorePillElements(composeWindow).length === 0 && !isRecipientAreaCollapsed(composeWindow);
  };

  if (isSettled()) return true;

  const stepMs = 25;
  const attempts = Math.ceil(maxWaitMs / stepMs);
  for (let i = 0; i < attempts; i++) {
    await new Promise((resolve) => setTimeout(resolve, stepMs));
    if (isSettled()) return true;
  }
  return false;
}

function morePillsAlreadyExposeEmails(pills: HTMLElement[]): boolean {
  if (pills.length === 0) return false;
  for (const pill of pills) {
    const rawLabel = `${pill.textContent || ''} ${pill.getAttribute?.('aria-label') || ''}`;
    const numMatch = rawLabel.match(/\b(\d+)\s+more\b/i) || rawLabel.match(/\+\s*(\d+)\b/);
    const expectedHidden = numMatch ? Number.parseInt(numMatch[1], 10) : 1;
    const tipEmails = extractEmails(
      `${pill.getAttribute?.('data-tooltip') || ''} ${pill.getAttribute?.('aria-label') || ''} ${pill.getAttribute?.('title') || ''}`,
    );
    if (tipEmails.length < expectedHidden) {
      return false;
    }
  }
  return true;
}

/**
 * Gmail PeopleKit collapses multiple recipients behind a summary row (`div.aoD.hl` / `div.oL.aDm`)
 * or a `"1 more"` pill when focus leaves the recipient input, unmounting extra chips from the DOM.
 * Clicks/focuses collapsed targets step-by-step (without double-toggling nested nodes) until chips mount.
 */
export async function expandCollapsedRecipientFields(composeWindow: Element): Promise<void> {
  const baselineCount = countGroupedRecipients(getRecipientsByField(composeWindow));

  const pills = findMorePillElements(composeWindow);
  if (pills.length > 0) {
    const tooltipHasAllHidden = morePillsAlreadyExposeEmails(pills);
    for (const pill of pills) {
      triggerClickAndFocus(pill);
    }
    if (tooltipHasAllHidden) {
      if (isRecipientAreaCollapsed(composeWindow)) {
        await waitForRecipientChange(composeWindow, baselineCount, 15);
      }
      return;
    }
    if (await waitForRecipientChange(composeWindow, baselineCount, 140)) return;
  }

  const summaries = findCollapsedSummaryElements(composeWindow);
  if (summaries.length > 0) {
    for (const el of summaries) {
      triggerClickAndFocus(el);
    }
    if (await waitForRecipientChange(composeWindow, baselineCount, 120)) return;
  }

  if (pills.length > 0 || summaries.some((el) => el.offsetParent !== null)) {
    const focusTargets = findRecipientFocusTargets(composeWindow);
    for (const target of focusTargets) {
      triggerClickAndFocus(target);
    }
    if (focusTargets.length > 0) {
      await waitForRecipientChange(composeWindow, baselineCount, 100);
    }
  }
}

export async function getEffectiveRecipientsByField(composeWindow: Element): Promise<GroupedRecipients> {
  const before = getRecipientsByField(composeWindow);
  const wasCollapsed = isRecipientAreaCollapsed(composeWindow);
  const pillsFound = findMorePillElements(composeWindow);
  const summariesFound = findCollapsedSummaryElements(composeWindow);
  await expandCollapsedRecipientFields(composeWindow);
  const fresh = getRecipientsByField(composeWindow);
  const cached = expandedRecipientsCache.get(composeWindow);

  console.log(
    '[CSL] Recipient scan -- collapsed:',
    wasCollapsed,
    '| pills:',
    pillsFound.length,
    '| summaries:',
    summariesFound.length,
    '| before:',
    countGroupedRecipients(before),
    '| after:',
    countGroupedRecipients(fresh),
    '| cached:',
    cached ? countGroupedRecipients(cached) : 0,
  );

  if (countGroupedRecipients(fresh) <= 1 && (!cached || countGroupedRecipients(cached) <= 1)) {
    const diag = Array.from(
      composeWindow.querySelectorAll<HTMLElement>(
        '[email], [data-email], [data-hovercard-id], [peoplekit-id], [name="to"], [name="cc"], [name="bcc"], [data-fields], [aria-label*="more" i], [data-tooltip*="more" i], input'
      )
    )
      .slice(0, 20)
      .map((el) => ({
        tag: el.tagName,
        cls: (el.className || '').toString().slice(0, 40),
        role: el.getAttribute?.('role'),
        name: el.getAttribute?.('name'),
        email: el.getAttribute?.('email') || el.getAttribute?.('data-email') || el.getAttribute?.('data-hovercard-id'),
        aria: el.getAttribute?.('aria-label')?.slice(0, 60),
        tip: el.getAttribute?.('data-tooltip')?.slice(0, 60),
        val: (el as HTMLInputElement).value?.slice(0, 60),
        txt: el.textContent?.trim().slice(0, 40),
      }));
    console.log('[CSL] Recipient DOM debug:', diag);
  }

  if (cached && countGroupedRecipients(cached) > countGroupedRecipients(fresh)) {
    // If Gmail still left chips unmounted behind a collapsed summary, preserve the last expanded set.
    const freshSet = new Set([...fresh.to, ...fresh.cc, ...fresh.bcc]);
    const isFreshSubsetOfCached = [...freshSet].every(
      (addr) => cached.to.includes(addr) || cached.cc.includes(addr) || cached.bcc.includes(addr)
    );
    if (isFreshSubsetOfCached || countGroupedRecipients(fresh) <= 1) {
      return cached;
    }
  }

  return fresh;
}

const COMPOSE_ATTACHMENT_SELECTOR = [
  '[aria-label*="Remove attachment" i]',
  '[data-tooltip*="Remove attachment" i]',
  '[aria-label*="Cancel upload" i]',
  '[data-tooltip*="Cancel upload" i]',
].join(', ');

/**
 * Returns visible native Gmail file attachment controls outside the compose body
 * (paperclip uploads). Matches only explicit Gmail attachment removal / upload-cancel
 * controls so inline signature images, Drive links, and hidden form fields never
 * cause false positives.
 */
export function getComposeAttachmentChips(composeWindow: Element): HTMLElement[] {
  const body = getComposeBody(composeWindow);
  const candidates = composeWindow.querySelectorAll<HTMLElement>(COMPOSE_ATTACHMENT_SELECTOR);
  const chips: HTMLElement[] = [];
  for (const el of Array.from(candidates)) {
    if (body && body.contains?.(el)) continue;
    if (el.closest?.('tr.btC')) continue;

    const threadMatch = el.closest?.(`${THREAD_ANCESTOR_SELECTOR}, .gmail_quote`);
    if (
      threadMatch &&
      (!composeWindow || typeof composeWindow.contains !== 'function' || composeWindow.contains(threadMatch))
    ) {
      continue;
    }

    const isVisible = typeof el.offsetParent === 'undefined' || el.offsetParent !== null;
    if (!isVisible) continue;
    const rect = el.getBoundingClientRect?.();
    if (rect && rect.width === 0 && rect.height === 0) continue;

    chips.push(el);
  }
  return chips;
}

export function hasComposeAttachments(composeWindow: Element): boolean {
  const chips = getComposeAttachmentChips(composeWindow);
  if (chips.length > 0) {
    console.log(
      '[CSL] Attachment element matched:',
      chips[0].tagName,
      chips[0].getAttribute?.('aria-label') || chips[0].getAttribute?.('data-tooltip') || '',
    );
    return true;
  }
  return false;
}

export function isAttachmentUploadInProgress(composeWindow: Element): boolean {
  return getComposeAttachmentChips(composeWindow).some((el) => {
    const label = `${el.getAttribute?.('aria-label') || ''} ${el.getAttribute?.('data-tooltip') || ''}`;
    return /cancel upload/i.test(label);
  });
}

export function getDiscardDraftButton(composeWindow: Element): HTMLElement | null {
  const selectors = [
    'div[role="button"][aria-label*="Discard draft" i]',
    'div[role="button"][data-tooltip*="Discard draft" i]',
  ];
  for (const s of selectors) {
    const el = composeWindow.querySelector<HTMLElement>(s);
    if (el) return el;
  }
  return null;
}

export function getSender(): string {
  const fromSelect = document.querySelector<HTMLSelectElement>('select[aria-label*="From"]');
  if (fromSelect?.value) return fromSelect.value;

  const account = document.querySelector<HTMLMetaElement>('meta[name="og-profile-acct"]')?.content;
  if (account && account.includes('@')) return account;

  const selectors = [
    'span[data-hovercard-id]',
    'span[data-hovercard-owner-id]',
  ];
  for (const sel of selectors) {
    const el = document.querySelector(sel);
    const val = el?.getAttribute('data-hovercard-id')
      || el?.getAttribute('data-hovercard-owner-id');
    if (val && val.includes('@')) return val;
  }

  return 'unknown@gmail.com';
}

export function getComposeAttachButton(composeWindow: Element): HTMLElement | null {
  const selectors = [
    'div[command="Files"][role="button"]',
    '[command="Files"]',
    'div[role="button"][aria-label*="Attach files" i]',
    'div[role="button"][data-tooltip*="Attach files" i]',
  ];
  let firstMatch: HTMLElement | null = null;
  for (const s of selectors) {
    const matches = Array.from(composeWindow.querySelectorAll<HTMLElement>(s));
    for (const el of matches) {
      if (el.closest('[data-csl-attach-menu]')) continue;
      if (!firstMatch) firstMatch = el;
      if (typeof el.offsetParent === 'undefined' || el.offsetParent !== null) {
        return el;
      }
    }
  }
  return firstMatch;
}

export function getSendButton(composeWindow: Element): HTMLElement | null {
  const selectors = [
    'div.aoO[role="button"]',
    'div[role="button"][data-tooltip^="Send"]',
    'div[role="button"][aria-label^="Send"]',
    'div[role="button"][aria-label*="Send"]',
    'div[role="button"][data-tooltip*="Send"]',
    'div[role="button"][aria-label*="send" i]',
  ];
  let firstMatch: HTMLElement | null = null;
  for (const s of selectors) {
    const matches = Array.from(composeWindow.querySelectorAll<HTMLElement>(s));
    for (const el of matches) {
      if (!firstMatch) firstMatch = el;
      if (typeof el.offsetParent === 'undefined' || el.offsetParent !== null) {
        return el;
      }
    }
  }
  return firstMatch;
}

function isVisibleDomElement(el: Element | null): el is HTMLElement {
  if (!(el instanceof HTMLElement)) return false;
  return el.getClientRects().length > 0;
}

export function isNonMailGmailView(): boolean {
  const cleanHash = window.location.hash.replace(/^#/, '').split('?')[0].toLowerCase();
  const topRoute = cleanHash.split('/')[0] || '';
  if (topRoute === 'chat' || topRoute === 'calls' || topRoute === 'meet' || topRoute === 'hangouts') {
    return true;
  }
  const chatSearch = document.querySelector(
    'input[aria-label="Search chat"], input[aria-label="Search in chat"]',
  );
  if (isVisibleDomElement(chatSearch)) {
    return true;
  }
  return false;
}

export function getOpenEmailSubject(): string | null {
  if (isNonMailGmailView()) return null;
  const selectors = [
    'h2[data-thread-perm-id]',
    'div[role="main"] h2.hP',
    'div[role="main"] span[data-thread-id]',
    'div[role="main"] [data-legacy-thread-id]',
    'div[role="main"] h2',
  ];
  for (const sel of selectors) {
    const matches = document.querySelectorAll(sel);
    for (const el of Array.from(matches)) {
      if (!isVisibleDomElement(el)) continue;
      const text = el.textContent?.trim();
      if (text) return text;
    }
  }
  return null;
}

export function getOpenEmailSender(): string | null {
  const selectors = [
    'div[role="main"] span[email][data-hovercard-id]',
    'div[role="main"] span[email]',
    'div[role="main"] [data-hovercard-id]',
  ];
  for (const sel of selectors) {
    const el = document.querySelector<HTMLElement>(sel);
    const email = el?.getAttribute('email') || el?.getAttribute('data-hovercard-id');
    if (email && email.includes('@')) return email;
  }
  return null;
}

export function isSenderViewingOpenEmail(): boolean {
  if (window.location.hash.toLowerCase().includes('sent')) {
    return true;
  }
  const currentSender = getSender();
  if (!currentSender || currentSender === 'unknown@gmail.com') {
    return false;
  }
  const openSender = getOpenEmailSender();
  return Boolean(openSender && openSender.toLowerCase() === currentSender.toLowerCase());
}

export function getEmailRows(): HTMLTableRowElement[] {
  const selectors = [
    'div[role="main"] table tr.zA',
    'div[role="main"] table tbody tr[role="row"]',
    'div[role="main"] table tbody tr',
  ];
  for (const sel of selectors) {
    const rows = document.querySelectorAll<HTMLTableRowElement>(sel);
    if (rows.length > 0) return Array.from(rows);
  }
  return [];
}

export function getRowSubject(row: HTMLTableRowElement): string | null {
  const selectors = ['span.bog', 'span.bqe', 'td.xY span[data-thread-id]', 'td.a4W span.y2'];
  for (const sel of selectors) {
    const el = row.querySelector<HTMLElement>(sel);
    const text = el?.textContent?.trim();
    if (text) return text;
  }
  return null;
}

export function getRowTimestampCell(row: HTMLTableRowElement): HTMLElement | null {
  const selectors = ['td.xW', 'td[tabindex] span[title]'];
  for (const sel of selectors) {
    const el = row.querySelector<HTMLElement>(sel);
    if (el) return sel.includes('span') ? el.parentElement : el;
  }
  const cells = row.querySelectorAll('td');
  if (cells.length > 0) {
    const lastCell = cells[cells.length - 1];
    if (lastCell.querySelector('span[title]')) return lastCell;
  }
  return null;
}

export function isInEmailView(): boolean {
  if (isNonMailGmailView()) return false;

  const cleanHash = window.location.hash.replace(/^#/, '').split('?')[0];
  const parts = cleanHash.split('/').filter(Boolean);
  if (parts.length < 2 || parts[parts.length - 1].length <= 10) return false;

  const candidates = document.querySelectorAll(
    'div[role="main"] div.adn, h2[data-thread-perm-id], div[role="main"] h2.hP, div[role="main"] h2',
  );
  for (const el of Array.from(candidates)) {
    if (isVisibleDomElement(el)) return true;
  }
  return false;
}
