# Magio Email Tracking Fixes Design

## Overview

This design addresses three independent fixes to the Magio Gmail email tracking application: (1) displaying sender email addresses in the dashboard for multi-account users, (2) enabling click tracking for Gmail attachments and Google Drive document links, and (3) improving Outlook recipient tracking through enhanced detection and transparent UI indicators. All fixes follow the principle of additive changes — no removal of existing functionality, no breaking API changes, and complete backward compatibility. Each fix is independently deployable and uses failure isolation to ensure one fix's issues don't affect the others.

**Design Philosophy:**
- **Issue #1 (Sender Display)**: Pure UI addition with MINIMAL risk
- **Issue #2 (Attachment Tracking)**: Enhanced link detection with MODERATE risk
- **Issue #3 (Outlook Detection)**: Additive detection logic with LOW risk

## Glossary

- **Bug_Condition (C)**: The condition that triggers each defect:
  - **C1**: Dashboard email detail view is rendered but sender email is not displayed
  - **C2**: Email contains attachment/document elements (`<div role="button">`, Gmail Drive links) but clicks are not tracked
  - **C3**: Recipient uses Outlook/Hotmail but tracking limitations are not communicated to user
- **Property (P)**: The desired behavior when the bug condition holds:
  - **P1**: Sender email is displayed in email detail header
  - **P2**: Attachment/document clicks are logged to database with same fidelity as link clicks
  - **P3**: Dashboard displays Outlook-specific UI indicator and documentation explains limitations
- **Preservation**: Existing functionality that must remain unchanged by each fix
- **rewriteLinks()**: Function in `apps/extension/content.ts` that transforms links to include tracking redirects
- **EmailDetail**: React component in `apps/web/src/components/email-detail.tsx` that renders email analytics view
- **Tracking Pixel**: 1x1 transparent GIF inserted in emails, accessed via `/api/track/[id]/route.ts`
- **Click Redirect**: API endpoint `/api/track/click/[id]/route.ts` that logs clicks and redirects to original URL
- **Gmail Attachment Element**: DOM elements representing Google Drive files, document previews, or download buttons
- **Outlook Pre-fetch**: Microsoft's Safe Links feature that loads URLs before user opens email
- **Microsoft Proxy**: Microsoft's image proxy servers that load images on behalf of Outlook clients

## Bug Details

### Bug Condition

This design addresses three distinct bug conditions:

**Issue #1: Sender Email Not Displayed (C1)**

The dashboard displays email analytics but omits the sender email address, making it difficult for users with multiple Gmail accounts to identify which account sent a tracked email.

**Formal Specification:**
```
FUNCTION isBugCondition_SenderDisplay(input)
  INPUT: input of type DashboardEmailView
  OUTPUT: boolean
  
  RETURN input.component = "EmailDetail" 
         AND input.email.sender EXISTS IN database
         AND input.email.sender NOT DISPLAYED IN rendered UI
END FUNCTION
```

**Issue #2: Attachment Click Tracking Gap (C2)**

Gmail renders attachments and Google Drive documents as `<div role="button">` elements or specialized link structures rather than standard `<a href>` tags. The current `rewriteLinks()` function only processes anchor tags, so attachment clicks are never logged.

**Formal Specification:**
```
FUNCTION isBugCondition_AttachmentTracking(input)
  INPUT: input of type EmailBodyElement
  OUTPUT: boolean
  
  RETURN (input.tagName = "DIV" AND input.role = "button" 
          AND (input.hasAttribute("data-url") 
               OR input.hasAttribute("data-action")
               OR input.querySelector("a[href]") IS NOT NULL))
         OR (input.classList.contains("aQy") OR input.classList.contains("aV3"))
         OR (input.matches("[data-tooltip*='Drive']"))
         AND input NOT intercepted FOR click tracking
END FUNCTION
```

**Issue #3: Outlook View Tracking Limitations (C3)**

Outlook clients block external images by default and use Microsoft proxy servers for image loading, causing view tracking to fail or report incorrect IP addresses. Users are not informed of these limitations.

**Formal Specification:**
```
FUNCTION isBugCondition_OutlookTracking(input)
  INPUT: input of type EmailRecipient
  OUTPUT: boolean
  
  RETURN (input.recipientEmail MATCHES "@outlook.com|@hotmail.com|@live.com|@msn.com"
          OR input.userAgent CONTAINS "Outlook"
          OR input.ipAddress IN MicrosoftProxyIpRanges)
         AND dashboard NOT displays Outlook limitation indicator
END FUNCTION
```

### Examples

**Issue #1 Examples:**
- **Current (Defective)**: Dashboard shows "To / Cc / Bcc: recipient@example.com" but sender is omitted → User cannot determine which of their 3 Gmail accounts sent this email
- **Expected (Fixed)**: Dashboard shows "From: alice@company.com" and "To / Cc / Bcc: recipient@example.com" → User immediately knows this was sent from their work account

**Issue #2 Examples:**
- **Current (Defective)**: Email contains Google Drive attachment → Recipient clicks "Open in Drive" button → Dashboard shows 0 clicks
- **Expected (Fixed)**: Email contains Google Drive attachment → Recipient clicks "Open in Drive" button → Dashboard shows 1 click with URL "https://drive.google.com/file/d/xyz/view"
- **Edge Case**: Email contains both normal links and attachments → Both are tracked independently and displayed in clicks table

**Issue #3 Examples:**
- **Current (Defective)**: Email sent to boss@outlook.com → Boss opens email (images blocked) → Dashboard shows 0 views → Sender incorrectly believes email was ignored
- **Expected (Fixed)**: Email sent to boss@outlook.com → Dashboard displays "Outlook recipient - tracking may be limited" badge → Boss clicks link in email → Dashboard shows 1 click → Sender has accurate engagement data
- **Edge Case**: Email sent to alice@gmail.com → Dashboard does NOT show Outlook badge → View tracking works reliably as before

## Expected Behavior

### Preservation Requirements

**Unchanged Behaviors (All Issues):**
- Gmail send interception via `hookSendButton()` must continue working identically
- Tracking pixel insertion via `injectPixelBeforeSend()` must remain unchanged
- View tracking via `/api/track/[id]/route.ts` must function as before for all non-Outlook clients
- Link click tracking for standard `<a href>` tags must work exactly as before
- Database schema relationships (Email ↔ User, ViewLog ↔ Email, ClickLog ↔ Email) must remain intact
- Authentication and session handling must be unaffected
- Dashboard email list, stats cards, charts, and tables must display correctly
- Rate limiting for views (20 per 60s) and clicks (30 per 60s) must be preserved
- Sender self-open suppression (60s window) must continue working

**Issue #1 Specific Preservation:**
- Recipient email display must remain in its current position
- Subject, timestamp, views count, clicks count, unique IPs count, and last view time must remain visible and accurate
- All existing tables (views table, clicks table, recipients breakdown) must continue rendering correctly
- Email type definition and database queries must remain unchanged (sender field already exists)

**Issue #2 Specific Preservation:**
- Normal website links in `<a href>` tags must continue being rewritten and tracked identically
- Link rewriting must continue skipping mailto links, anchor links (#), already-rewritten links, and tracking pixels
- Click redirect behavior must remain instantaneous with no perceived latency
- Click rate limiting (30 per 60s per email) must prevent database flooding
- If attachment detection fails, standard link tracking must continue working (graceful degradation)

**Issue #3 Specific Preservation:**
- Gmail, Apple Mail, Yahoo Mail, and other non-Outlook clients must continue recording views reliably
- Click tracking must work for ALL clients including Outlook (clicks are reliable, only views are limited)
- IP address collection must respect COLLECT_IP environment variable
- Geolocation data must continue being captured for view logs
- Rate limiting for view tracking (20 per 60s) must prevent abuse

**Scope:**
All inputs that do NOT match the specific bug conditions should be completely unaffected. Changes are strictly additive:
- Issue #1 adds ONE new line of text to the UI
- Issue #2 adds click event interception for attachment elements (anchor tag processing unchanged)
- Issue #3 adds detection logic and a conditional badge (tracking endpoints unchanged)

## Hypothesized Root Cause

### Issue #1: Sender Email Display

**Root Cause:** The `EmailDetail` component receives the `email.sender` field from the database query but never renders it in the JSX template.

**Analysis:**
1. **Database Schema Verification**: The Email model in `schema.prisma` includes a `sender` field (String)
2. **API Data Flow**: The `/api/emails` endpoint returns Email objects with the sender field populated
3. **Component Props**: The EmailDetail component receives `email: Email` prop which includes sender
4. **Rendering Gap**: The JSX in `email-detail.tsx` line ~230 displays recipient but not sender

**Conclusion:** This is purely a UI rendering omission. No backend changes required.

---

### Issue #2: Attachment Click Tracking

**Root Cause:** The `rewriteLinks()` function only queries for `a[href]` anchor tags, missing Gmail's attachment rendering patterns.

**Analysis:**
1. **Link Rewriting Logic**: `content.ts` line ~84 uses `body.querySelectorAll<HTMLAnchorElement>('a[href]')` which only matches anchor tags
2. **Gmail Attachment DOM Structure**: Attachments are rendered as:
   - `<div role="button" data-tooltip="Drive">` for Google Drive files
   - `<div class="aQy">` for document previews
   - `<span class="aV3">` for download buttons
   - Nested `<a href>` inside divs (but click event is on the div, not the anchor)
3. **Event Handling**: Gmail's attachment clicks are captured by click handlers on div elements, not anchor navigation
4. **Rewrite Limitation**: Even if nested `<a href>` is rewritten, the div's click handler prevents anchor navigation

**Conclusion:** Need to extend `rewriteLinks()` to detect attachment elements and add click event interception.

---

### Issue #3: Outlook View Tracking

**Root Cause Category 1: Image Blocking**
- Outlook blocks external images by default for security/privacy
- Tracking pixel is never loaded unless user manually clicks "Download pictures"
- No code defect — this is intentional Microsoft privacy protection

**Root Cause Category 2: Microsoft Proxy Loading**
- When images are loaded, Outlook routes requests through Microsoft datacenters
- IP address captured is Microsoft proxy server, not recipient's actual IP
- User agent may show "Outlook" or proxy server identification

**Root Cause Category 3: Safe Links Pre-fetching**
- Outlook Safe Links scans URLs before email is opened
- May trigger tracking pixel load before user actually views email (false positive)
- Multiple view logs from Microsoft IP ranges within seconds

**Root Cause Category 4: Lack of User Communication**
- Current system does not inform users that Outlook recipients have limited tracking
- Users misinterpret 0 views as "email not opened" when it may be "images blocked"

**Conclusion:** No code defect for view tracking — this is a known limitation of email tracking in general when facing privacy-focused clients. Solution is enhanced detection and transparent UI communication.

## Correctness Properties

Property 1: Bug Condition - Sender Email Display

_For any_ dashboard email detail view where the email object contains a sender field, the EmailDetail component SHALL display the sender email address in the header section above or alongside the recipient line, allowing users with multiple accounts to identify which account sent the tracked email.

**Validates: Requirements 2.1, 2.2**

Property 2: Preservation - Dashboard UI Stability

_For any_ dashboard view that is NOT the email detail component (email list, stats cards, charts), the fixed code SHALL produce exactly the same rendering and behavior as the original code, preserving all existing dashboard functionality.

**Validates: Requirements 3.1, 3.2, 3.3, 3.4, 3.5**

Property 3: Bug Condition - Attachment Click Tracking

_For any_ email body element that represents a Gmail attachment or Google Drive document link (matching selectors: `div[role="button"]` with drive/document attributes, `.aQy`, `.aV3`, or `[data-tooltip*='Drive']`), the fixed rewriteLinks function and click interception logic SHALL capture click events, extract the target URL, log the click to the database via `/api/track/click/[id]`, and allow the default Gmail download behavior to proceed normally.

**Validates: Requirements 2.3, 2.4, 2.5, 2.6, 2.7**

Property 4: Preservation - Standard Link Tracking

_For any_ email body element that is a standard `<a href>` anchor tag, the fixed rewriteLinks function SHALL produce exactly the same link rewriting behavior as the original code, preserving click tracking for normal website links with identical redirect behavior and rate limiting.

**Validates: Requirements 3.6, 3.7, 3.8, 3.9, 3.10, 3.11, 3.12, 3.13**

Property 5: Bug Condition - Outlook Tracking Communication

_For any_ recipient email address matching Outlook/Hotmail/Live/MSN domains OR any view log with user agent containing "Outlook" OR any view log from Microsoft proxy IP ranges, the dashboard SHALL display a visual indicator (badge or banner) on the email detail view explaining that tracking may be limited due to Microsoft's privacy features, and documentation SHALL mention Microsoft Graph API as an alternative approach requiring separate implementation.

**Validates: Requirements 2.8, 2.9, 2.10, 2.11**

Property 6: Preservation - Non-Outlook View Tracking

_For any_ recipient email that does NOT match Outlook patterns, the view tracking functionality SHALL produce exactly the same behavior as the original code, reliably recording views with accurate IP addresses and geolocation data for Gmail, Yahoo Mail, Apple Mail, and other non-Outlook clients.

**Validates: Requirements 3.14, 3.15, 3.16, 3.17, 3.18, 3.19**

## Fix Implementation

### Issue #1: Sender Email Display

**Risk Level:** MINIMAL — Pure UI addition, no logic changes

**File:** `apps/web/src/components/email-detail.tsx`

**Function:** `EmailDetail` component

**Specific Changes:**

1. **Add Sender Display Line**: Insert new JSX element in header section (around line 230-235)
   ```tsx
   <p className="text-xs text-muted-foreground mt-1">
     From: {email.sender}
   </p>
   <p className="text-xs text-muted-foreground mt-1">
     To / Cc / Bcc: {email.recipient} &middot; {format(new Date(email.createdAt), 'MMM d, yyyy HH:mm')}
   </p>
   ```

2. **Alternative Layout (If Preferred)**: Combine into single line
   ```tsx
   <p className="text-xs text-muted-foreground mt-1">
     From: {email.sender} &middot; To: {email.recipient} &middot; {format(new Date(email.createdAt), 'MMM d, yyyy HH:mm')}
   </p>
   ```

3. **Styling Consistency**: Use existing Tailwind classes to match current recipient display styling

**Data Flow:**
```
Database (Email table with sender field)
  ↓
API query returns Email object with sender
  ↓
EmailDetail component receives email prop
  ↓
JSX renders sender in header
  ↓
User sees "From: alice@company.com" in dashboard
```

**No Changes Required:**
- Database schema (sender field already exists)
- API endpoints (already return sender field)
- TypeScript types (Email type already includes sender)
- Backend logic

---

### Issue #2: Attachment Click Tracking

**Risk Level:** MODERATE — Requires careful event interception testing

**File 1:** `apps/extension/content.ts`

**Function:** `rewriteLinks(body: Element, emailId: string)`

**Specific Changes:**

1. **Extend Link Detection**: Add attachment element detection after existing anchor tag processing
   ```typescript
   // Existing code for anchor tags remains unchanged
   const links = body.querySelectorAll<HTMLAnchorElement>('a[href]');
   for (const link of Array.from(links)) {
     // ... existing logic unchanged ...
   }

   // NEW: Detect and intercept attachment elements
   const attachmentSelectors = [
     'div[role="button"][data-tooltip*="Drive"]',
     'div[role="button"][data-tooltip*="Download"]',
     'div.aQy',  // Gmail document preview container
     'span.aV3', // Gmail attachment span
     'div.brg',  // Another Gmail attachment class
     'a[data-action="open"]' // Document preview links
   ];
   
   const attachments = body.querySelectorAll(attachmentSelectors.join(', '));
   for (const element of Array.from(attachments)) {
     interceptAttachmentClick(element, emailId);
   }
   ```

2. **Add Click Interception Function**: New function to handle attachment clicks
   ```typescript
   function interceptAttachmentClick(element: Element, emailId: string) {
     // Skip if already intercepted
     if (element.hasAttribute('data-csl-tracked')) return;
     element.setAttribute('data-csl-tracked', 'true');

     const extractUrl = (): string | null => {
       // Try data attributes first
       const dataUrl = element.getAttribute('data-url') || element.getAttribute('data-action');
       if (dataUrl) return dataUrl;

       // Try nested anchor tag
       const nestedLink = element.querySelector<HTMLAnchorElement>('a[href]');
       if (nestedLink?.href) return nestedLink.href;

       // Try href on element itself
       if (element instanceof HTMLAnchorElement && element.href) return element.href;

       return null;
     };

     element.addEventListener('click', async (e) => {
       const targetUrl = extractUrl();
       if (!targetUrl) return; // No URL found, let event continue normally

       try {
         const { host } = getApiConfigSync();
         // Fire-and-forget async tracking (don't block click)
         fetch(`${host}/api/track/click/${emailId}?url=${encodeURIComponent(targetUrl)}`, {
           method: 'GET',
           mode: 'no-cors' // Avoid CORS preflight
         }).catch(() => {}); // Silently fail if tracking unavailable
       } catch (err) {
         console.warn('[CSL] Attachment click tracking failed:', err);
       }

       // CRITICAL: Do NOT preventDefault() — allow Gmail's download to proceed
     }, { capture: true }); // Use capture phase to ensure we run before Gmail
   }
   ```

3. **Error Handling**: Wrap attachment detection in try-catch to prevent breaking standard link tracking
   ```typescript
   try {
     const attachments = body.querySelectorAll(attachmentSelectors.join(', '));
     for (const element of Array.from(attachments)) {
       interceptAttachmentClick(element, emailId);
     }
   } catch (err) {
     console.warn('[CSL] Attachment tracking setup failed, standard links still tracked:', err);
   }
   ```

**File 2:** `apps/web/src/app/api/track/click/[id]/route.ts`

**No changes required** — Existing endpoint already accepts any URL via query parameter and logs to ClickLog table. Attachment URLs will be logged identically to link URLs.

**Data Flow:**
```
Email sent with attachments
  ↓
rewriteLinks() detects attachment elements (new)
  ↓
Click event listener attached to div[role="button"]
  ↓
Recipient clicks attachment
  ↓
Listener extracts URL from data-action/nested anchor
  ↓
Async fetch to /api/track/click/[id]?url=...
  ↓
API logs click to database (existing logic)
  ↓
Gmail's default download proceeds (not blocked)
  ↓
Dashboard displays attachment click in clicks table
```

**Testing Checklist:**
- [ ] Standard website links still tracked correctly
- [ ] Google Drive attachment clicks logged
- [ ] Document preview clicks logged
- [ ] Download button clicks logged
- [ ] Attachment downloads complete successfully (not blocked)
- [ ] Dashboard displays attachment URLs in clicks table
- [ ] Rate limiting still prevents click flooding

---

### Issue #3: Outlook Tracking Improvements

**Risk Level:** LOW — Additive detection logic only

**File 1:** `apps/web/src/app/api/track/[id]/route.ts`

**Function:** `GET` handler (view tracking pixel endpoint)

**Specific Changes:**

1. **Add Outlook Detection Helper Function**: Insert before GET handler
   ```typescript
   function isOutlookClient(userAgent: string, recipientEmail: string): boolean {
     const ua = userAgent.toLowerCase();
     const outlookUserAgents = ['outlook', 'microsoft outlook', 'office'];
     const hasOutlookUA = outlookUserAgents.some(pattern => ua.includes(pattern));

     const email = recipientEmail.toLowerCase();
     const outlookDomains = ['@outlook.com', '@hotmail.com', '@live.com', '@msn.com'];
     const hasOutlookDomain = outlookDomains.some(domain => email.endsWith(domain));

     return hasOutlookUA || hasOutlookDomain;
   }
   ```

2. **Add Outlook-Specific Rate Limiting**: Modify rate limit logic
   ```typescript
   // Add near RATE_LIMIT_WINDOW_MS constants
   const OUTLOOK_RATE_LIMIT_WINDOW_MS = 300_000; // 5 minutes
   const OUTLOOK_RATE_LIMIT_MAX = 5; // Fewer requests allowed

   function isRateLimited(id: string, isOutlook: boolean): boolean {
     const now = Date.now();
     const entry = rateLimitMap.get(id);
     
     const windowMs = isOutlook ? OUTLOOK_RATE_LIMIT_WINDOW_MS : RATE_LIMIT_WINDOW_MS;
     const maxRequests = isOutlook ? OUTLOOK_RATE_LIMIT_MAX : RATE_LIMIT_MAX;

     if (!entry || now - entry.windowStart > windowMs) {
       rateLimitMap.set(id, { count: 1, windowStart: now });
       return false;
     }
     entry.count += 1;
     return entry.count > maxRequests;
   }
   ```

3. **Apply Outlook Detection in GET Handler**: Modify existing logic (around line 50)
   ```typescript
   const email = await dbConnector.getEmailById(cleanId);
   if (!email) {
     console.log('[API] GET /api/track/ ← Email not found:', cleanId);
     return new NextResponse(PIXEL, { headers: PIXEL_RESPONSE_HEADERS });
   }

   // NEW: Detect Outlook client
   const isOutlook = isOutlookClient(userAgent, email.recipient);
   
   if (isRateLimited(cleanId, isOutlook)) { // Pass isOutlook flag
     return new NextResponse(PIXEL, { headers: PIXEL_RESPONSE_HEADERS });
   }
   ```

**File 2:** `apps/web/src/components/email-detail.tsx`

**Function:** `EmailDetail` component

**Specific Changes:**

1. **Add Outlook Detection Helper**: Insert before component
   ```typescript
   function isOutlookRecipient(email: string): boolean {
     const lower = email.toLowerCase();
     return lower.includes('@outlook.com') 
       || lower.includes('@hotmail.com') 
       || lower.includes('@live.com') 
       || lower.includes('@msn.com');
   }
   ```

2. **Add Outlook Badge in Header**: Insert after subject line (around line 235)
   ```tsx
   <div className="flex-1 min-w-0 pr-4">
     <h2 className="text-sm font-bold text-foreground truncate">{email.subject}</h2>
     
     {/* NEW: Outlook recipient indicator */}
     {isOutlookRecipient(email.recipient) && (
       <div className="mt-2 inline-flex items-center gap-1.5 px-2 py-1 rounded-md bg-amber-500/10 border border-amber-500/20">
         <svg className="w-3.5 h-3.5 text-amber-600" fill="none" viewBox="0 0 24 24" stroke="currentColor">
           <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
         </svg>
         <span className="text-[11px] font-medium text-amber-700">
           Outlook recipient - view tracking may be limited
         </span>
         <button 
           className="text-amber-600 hover:text-amber-800"
           title="Outlook blocks images by default for privacy. View counts may be lower than actual opens. Click tracking remains reliable."
         >
           <svg className="w-3 h-3" fill="none" viewBox="0 0 24 24" stroke="currentColor">
             <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8.228 9c.549-1.165 2.03-2 3.772-2 2.21 0 4 1.343 4 3 0 1.4-1.278 2.575-3.006 2.907-.542.104-.994.54-.994 1.093m0 3h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
           </svg>
         </button>
       </div>
     )}

     <p className="text-xs text-muted-foreground mt-1">
       To / Cc / Bcc: {email.recipient} &middot; {format(new Date(email.createdAt), 'MMM d, yyyy HH:mm')}
     </p>
     {/* ... rest of header ... */}
   </div>
   ```

**File 3:** Documentation

**Create or Update:** `apps/web/README.md` or `apps/extension/README.md`

**Add Section:**
```markdown
## Known Limitations

### Outlook / Hotmail Recipient Tracking

**View Tracking Limitations:**
- Outlook blocks external images by default for security and privacy
- Tracking pixels are not loaded until recipient manually clicks "Download pictures"
- When images are loaded, Microsoft proxy servers may obscure recipient's actual IP address
- Outlook Safe Links may pre-fetch pixels, causing false positive views

**What Still Works:**
- Click tracking remains fully functional for Outlook recipients
- Link clicks are logged reliably with accurate timestamp and browser data

**Workarounds:**
- Dashboard displays an "Outlook recipient" badge to indicate potential limitations
- Focus on click metrics for Outlook recipients rather than view counts
- Consider Microsoft Graph API integration for more reliable Outlook tracking (requires OAuth consent and separate implementation)

**Alternative Approach (Future Enhancement):**
Microsoft Graph API can provide read receipts and engagement data directly from Exchange servers, bypassing image blocking. This requires:
- User consent to access Microsoft mailbox data
- OAuth 2.0 authentication flow
- Different architectural approach (not pixel-based)
- Separate feature specification and approval
```

**Data Flow:**
```
Email sent to boss@outlook.com
  ↓
Tracking pixel inserted (existing)
  ↓
Outlook blocks image load (Microsoft's privacy protection)
  ↓
No view logged (expected behavior)
  ↓
Boss clicks link in email
  ↓
Click logged via /api/track/click/[id] (reliable)
  ↓
Dashboard detects "@outlook.com" in recipient field
  ↓
Displays amber badge: "Outlook recipient - view tracking may be limited"
  ↓
User understands 0 views ≠ email not opened
  ↓
User relies on click metrics for Outlook recipients
```

**Rate Limit Adjustments:**
- **Standard clients**: 20 views per 60s per email
- **Outlook clients**: 5 views per 300s per email (reduces pre-fetch noise)

## Testing Strategy

### Validation Approach

The testing strategy follows a three-phase approach:
1. **Pre-implementation baseline**: Run regression test suite on current code (all 6 tests must pass)
2. **Incremental implementation**: Implement one issue at a time, running full test suite after each
3. **Post-implementation verification**: Run regression tests plus new validation tests

Each fix is independently verifiable and reversible. If any test fails, revert the specific change using git and restore to working state before continuing.

### Exploratory Bug Condition Checking

**Goal**: Surface counterexamples that demonstrate each bug BEFORE implementing fixes. Confirm root cause hypotheses.

**Issue #1 Test Plan**: Inspect dashboard rendering in browser DevTools

**Test Cases**:
1. **Sender Field Missing from UI**: Open dashboard → View email detail → Inspect header DOM → Verify sender text node does not exist (will confirm bug on unfixed code)
2. **Sender Field in Database**: Query database directly → Verify Email.sender is populated → Confirms data exists but isn't rendered
3. **Sender Field in API Response**: Check Network tab → Inspect /api/emails response → Verify sender is in JSON → Confirms API returns data

**Expected Counterexamples**:
- EmailDetail component receives email.sender in props but JSX never references it
- Database and API are correct; this is purely a UI rendering gap

---

**Issue #2 Test Plan**: Test attachment clicks on UNFIXED code

**Test Cases**:
1. **Google Drive Attachment Click**: Send email with Drive attachment → Open in Gmail → Click "Open in Drive" button → Check database ClickLog table → Verify zero rows (will fail on unfixed code)
2. **Document Preview Click**: Send email with Google Docs link → Click document preview → Check clicks table → Verify no log entry (will fail on unfixed code)
3. **Standard Link Control Group**: Click normal website link → Check database → Verify click IS logged (should pass, confirming standard tracking works)
4. **DOM Structure Analysis**: Inspect attachment element in DevTools → Verify it's a `<div role="button">` not `<a href>` → Confirms root cause hypothesis

**Expected Counterexamples**:
- Attachment elements are not `<a href>` tags, so `querySelectorAll('a[href]')` misses them
- Click events on div elements are not captured by current rewriteLinks logic
- Standard links work (control group passes), confirming the issue is specific to attachment elements

---

**Issue #3 Test Plan**: Send tracked email to Outlook recipient

**Test Cases**:
1. **Outlook Image Blocking**: Send email to test@outlook.com → Recipient opens in Outlook with default settings → Check database ViewLog → Verify zero rows (will fail on unfixed code if images blocked)
2. **Manual Image Load**: Recipient clicks "Download pictures" → Check database → Verify view is now logged (may pass, confirming Outlook blocks by default)
3. **Link Click Reliability**: Recipient clicks link in email → Check ClickLog → Verify click IS logged (should pass, confirming clicks work regardless of image blocking)
4. **Dashboard Indicator Missing**: View dashboard → Verify no Outlook badge displayed (will fail on unfixed code)

**Expected Counterexamples**:
- Outlook blocks tracking pixel by default → No view logged until manual image load
- Dashboard does not inform user of this limitation → User misinterprets data
- Click tracking works fine → Confirms issue is view-specific, not all tracking

### Fix Checking

**Goal**: Verify that for all inputs where the bug condition holds, the fixed function produces the expected behavior.

**Issue #1: Sender Display Fix Checking**

**Pseudocode:**
```
FOR ALL email WHERE email.sender EXISTS IN database DO
  renderedComponent := EmailDetail'(email, ipGroups, onClose)
  ASSERT renderedComponent CONTAINS text node "From: {email.sender}"
  ASSERT sender display appears IN header section
  ASSERT sender styling matches recipient line styling
END FOR
```

**Manual Test:**
- Open dashboard
- Select email sent from alice@company.com
- Verify header shows "From: alice@company.com"
- Verify text is styled consistently with existing UI

---

**Issue #2: Attachment Tracking Fix Checking**

**Pseudocode:**
```
FOR ALL element WHERE isBugCondition_AttachmentTracking(element) DO
  rewriteLinks'(emailBody, emailId)
  
  ASSERT element.hasAttribute('data-csl-tracked') = true
  
  WHEN recipient clicks element DO
    wait(200ms) // Allow async fetch to complete
    clickLogs := database.query("SELECT * FROM ClickLog WHERE emailId = ?", emailId)
    ASSERT clickLogs.length > 0
    ASSERT clickLogs[latest].url MATCHES extractedUrl(element)
    ASSERT element click triggered Gmail download // Attachment opens
  END WHEN
END FOR
```

**Manual Tests:**
1. Send email with Google Drive attachment
2. Click "Open in Drive" button
3. Verify attachment opens in new tab (not blocked)
4. Check dashboard clicks table
5. Verify click logged with URL "drive.google.com/..."

---

**Issue #3: Outlook Detection Fix Checking**

**Pseudocode:**
```
FOR ALL email WHERE isOutlookRecipient(email.recipient) = true DO
  dashboardView := EmailDetail'(email, ipGroups, onClose)
  ASSERT dashboardView CONTAINS Outlook warning badge
  ASSERT badge text = "Outlook recipient - view tracking may be limited"
  ASSERT tooltip explains image blocking
END FOR

FOR ALL email WHERE isOutlookRecipient(email.recipient) = false DO
  dashboardView := EmailDetail'(email, ipGroups, onClose)
  ASSERT dashboardView NOT CONTAINS Outlook badge
END FOR

ASSERT README.md CONTAINS section "Outlook / Hotmail Recipient Tracking"
ASSERT README mentions Microsoft Graph API alternative
```

**Manual Tests:**
1. Send email to boss@outlook.com
2. Open dashboard → View email detail
3. Verify amber badge displays with warning icon
4. Hover over info icon → Verify tooltip explains limitation
5. Send email to colleague@gmail.com
6. Verify NO badge displays

### Preservation Checking

**Goal**: Verify that for all inputs where the bug condition does NOT hold, the fixed function produces the same result as the original function.

**Pseudocode:**
```
// Issue #1: Non-email-detail views unchanged
FOR ALL dashboardView WHERE dashboardView NOT = "EmailDetail" DO
  ASSERT render(dashboardView) = render'(dashboardView)
END FOR

// Issue #2: Standard links unchanged
FOR ALL element WHERE element.tagName = "A" AND element.hasAttribute("href") DO
  ASSERT rewriteLinks(element, emailId) = rewriteLinks'(element, emailId)
  ASSERT click tracking behavior identical
END FOR

// Issue #3: Non-Outlook clients unchanged
FOR ALL email WHERE NOT isOutlookRecipient(email.recipient) DO
  ASSERT view tracking behavior unchanged
  ASSERT IP address accuracy maintained
END FOR
```

**Testing Approach**: Property-based testing is recommended for preservation checking because:
- It generates many test cases automatically across the input domain
- It catches edge cases that manual unit tests might miss
- It provides strong guarantees that behavior is unchanged for all non-buggy inputs

**Test Plan**: 
1. Run existing regression test suite (all 6 tests must pass)
2. Manually test edge cases (empty sender, special characters, multiple recipients)
3. Performance test: Verify no latency increase for attachment clicks

### Unit Tests

**Issue #1: Sender Display**
- Test EmailDetail renders sender when present
- Test EmailDetail handles empty sender gracefully
- Test EmailDetail handles sender with special characters (@, +, .)
- Test styling matches existing recipient line

**Issue #2: Attachment Tracking**
- Test rewriteLinks processes standard links identically to original
- Test interceptAttachmentClick extracts URL from data-action attribute
- Test interceptAttachmentClick extracts URL from nested anchor
- Test interceptAttachmentClick handles missing URL gracefully (no crash)
- Test click event listener does not preventDefault() for attachments
- Test rate limiting applies to attachment clicks

**Issue #3: Outlook Detection**
- Test isOutlookClient detects @outlook.com domain
- Test isOutlookClient detects @hotmail.com domain
- Test isOutlookClient detects "Outlook" in user agent
- Test isOutlookClient returns false for @gmail.com
- Test Outlook rate limiting uses 5 requests per 300s window
- Test standard rate limiting still uses 20 requests per 60s window

### Property-Based Tests

**Issue #1:**
- Generate random email addresses (various formats) → Verify all render correctly in sender field
- Generate emails with and without sender → Verify component doesn't crash

**Issue #2:**
- Generate random attachment DOM structures → Verify URL extraction succeeds or fails gracefully
- Generate random link URLs → Verify standard links still tracked identically
- Generate emails with mixed content (links + attachments) → Verify both are tracked independently

**Issue #3:**
- Generate random recipient domains → Verify only Outlook domains trigger badge
- Generate random user agents → Verify only Outlook patterns trigger adjusted rate limiting
- Generate random non-Outlook emails → Verify view tracking behavior unchanged

### Integration Tests

**Full Workflow Test (All Issues Combined):**

1. **Setup**: User with 2 Gmail accounts (alice@company.com, alice@personal.com)
2. **Send Email**: Compose email from alice@company.com to boss@outlook.com with:
   - Subject: "Q4 Budget Proposal"
   - Body: Normal link to website + Google Drive attachment
3. **Recipient Actions**:
   - Boss opens email in Outlook (images blocked)
   - Boss clicks website link
   - Boss clicks Google Drive attachment
4. **Dashboard Verification**:
   - Open dashboard → Select "Q4 Budget Proposal" email
   - **Issue #1 Validation**: Verify "From: alice@company.com" displays (not personal email)
   - **Issue #3 Validation**: Verify amber "Outlook recipient" badge displays
   - **Issue #2 Validation**: Verify clicks table shows 2 clicks:
     - Click 1: website URL with timestamp
     - Click 2: drive.google.com URL with timestamp
   - Verify views = 0 (expected due to Outlook image blocking)
5. **Boss Manual Image Load**: Boss clicks "Download pictures" in Outlook
6. **Dashboard Re-check**: Verify views = 1 (now logged after manual load)

**Expected Outcome**: All features work correctly, user understands Outlook limitations via badge, all existing functionality preserved.

### Regression Test Suite (Must Pass Before AND After Each Change)

**TEST 1: Email Registration**
- Compose email in Gmail
- Click Send
- Verify: Email appears in database with correct subject, recipient, sender
- **New validation**: Verify sender field is populated with current Gmail account

**TEST 2: View Tracking**
- Open tracked email in Gmail
- Verify: View is recorded in database
- Verify: IP address, user agent, timestamp captured
- **New validation**: If sender uses Outlook address, verify adjusted rate limiting applied

**TEST 3: Link Click Tracking**
- Click normal website link in tracked email
- Verify: Click is logged in database
- Verify: Original URL opens correctly
- Verify: No redirect delay perceived
- **New validation**: Verify attachment clicks logged separately

**TEST 4: Dashboard Display**
- Open dashboard
- View email details
- Verify: Subject, recipient, views, clicks, IP groups visible
- Verify: All counts accurate
- **New validation**: Verify sender displays in header
- **New validation**: If recipient is Outlook, verify badge displays

**TEST 5: Database Integrity**
- Query database for Email record
- Verify: Relationships to ViewLog and ClickLog intact
- Verify: User isolation enforced
- **New validation**: Verify ClickLog includes attachment clicks with correct URLs

**TEST 6: Authentication**
- Log out and log in
- Verify: Session persists correctly
- Verify: User sees only their own emails
- **No changes expected**: Authentication unaffected by fixes

---

## Architecture Overview

### System Components

```
┌─────────────────────────────────────────────────────────────────┐
│                        Gmail Web Interface                       │
│  ┌────────────────┐  ┌──────────────────┐  ┌─────────────────┐ │
│  │  Compose View  │  │  Email Body View │  │  Attachment UI  │ │
│  └────────┬───────┘  └────────┬─────────┘  └────────┬────────┘ │
└───────────┼──────────────────┼──────────────────────┼──────────┘
            │                  │                      │
            │ Send Intercept   │ View Trigger         │ Click Event
            ▼                  ▼                      ▼
┌─────────────────────────────────────────────────────────────────┐
│              Chrome Extension (content.ts)                       │
│  ┌────────────────────────────────────────────────────────────┐ │
│  │  hookSendButton() → injectPixelBeforeSend()                │ │
│  │    ├─ registerEmail(subject, recipient, sender)           │ │
│  │    ├─ rewriteLinks(body, emailId)  [MODIFIED ISSUE #2]    │ │
│  │    │   ├─ Existing: querySelectorAll('a[href]')           │ │
│  │    │   └─ NEW: interceptAttachmentClick() for divs        │ │
│  │    └─ Insert tracking pixel <img>                          │ │
│  └────────────────────────────────────────────────────────────┘ │
└───────────────────────────┬─────────────────────────────────────┘
                            │ HTTPS API Calls
                            ▼
┌─────────────────────────────────────────────────────────────────┐
│                     Next.js Backend (apps/web)                   │
│  ┌────────────────────────────────────────────────────────────┐ │
│  │  /api/track/[id]/route.ts (Tracking Pixel Endpoint)       │ │
│  │    ├─ GET request receives pixel load                      │ │
│  │    ├─ isRateLimited(id, isOutlook)  [MODIFIED ISSUE #3]  │ │
│  │    ├─ isOutlookClient(ua, recipient) [NEW ISSUE #3]       │ │
│  │    ├─ Suppress sender self-opens (60s window)             │ │
│  │    └─ dbConnector.logEmailView(id, details)               │ │
│  └────────────────────────────────────────────────────────────┘ │
│  ┌────────────────────────────────────────────────────────────┐ │
│  │  /api/track/click/[id]/route.ts (Click Redirect)          │ │
│  │    ├─ GET request with ?url= parameter                     │ │
│  │    ├─ isClickRateLimited(id)  [UNCHANGED]                 │ │
│  │    ├─ dbConnector.logEmailClick(id, details)              │ │
│  │    └─ Redirect to originalUrl (302)                        │ │
│  └────────────────────────────────────────────────────────────┘ │
│  ┌────────────────────────────────────────────────────────────┐ │
│  │  /api/emails/route.ts (Dashboard Data)                     │ │
│  │    └─ Returns Email[] with views, clicks, sender           │ │
│  └────────────────────────────────────────────────────────────┘ │
└───────────────────────────┬─────────────────────────────────────┘
                            │ Database Queries
                            ▼
┌─────────────────────────────────────────────────────────────────┐
│                   PostgreSQL Database (Prisma)                   │
│  ┌──────────┐  ┌──────────┐  ┌──────────┐  ┌──────────┐       │
│  │  Email   │  │ ViewLog  │  │ ClickLog │  │   User   │       │
│  │ ──────── │  │ ──────── │  │ ──────── │  │ ──────── │       │
│  │  id      │  │  id      │  │  id      │  │  id      │       │
│  │  subject │  │  emailId │  │  emailId │  │  email   │       │
│  │recipient │  │viewedAt  │  │clickedAt │  │  name    │       │
│  │ sender ★ │  │ipAddress │  │  url     │  │          │       │
│  │createdAt │  │userAgent │  │ipAddress │  │          │       │
│  │  userId  │  │ browser  │  │userAgent │  │          │       │
│  └────┬─────┘  │   os     │  │ browser  │  └──────────┘       │
│       │        │  device  │  │   os     │                      │
│       │        └────┬─────┘  │  device  │                      │
│       │             │        └────┬─────┘                      │
│       └─────────────┴─────────────┘                            │
│         Foreign Key Relationships                               │
└───────────────────────────┬─────────────────────────────────────┘
                            │ Query Results
                            ▼
┌─────────────────────────────────────────────────────────────────┐
│                React Dashboard (apps/web/src/components)         │
│  ┌────────────────────────────────────────────────────────────┐ │
│  │  email-detail.tsx (EmailDetail Component)                  │ │
│  │    ├─ Receives email: Email prop                           │ │
│  │    ├─ Renders sender field  [NEW ISSUE #1]                │ │
│  │    ├─ isOutlookRecipient() check  [NEW ISSUE #3]          │ │
│  │    ├─ Conditional Outlook badge  [NEW ISSUE #3]           │ │
│  │    ├─ ViewsTable, ClicksTable  [UNCHANGED]                │ │
│  │    └─ RecipientsBreakdown  [UNCHANGED]                     │ │
│  └────────────────────────────────────────────────────────────┘ │
└─────────────────────────────────────────────────────────────────┘

Legend:
  ★ = Field exists but not displayed (Issue #1)
  [NEW] = Code added by this design
  [MODIFIED] = Existing code extended
  [UNCHANGED] = Existing code preserved
```

### Data Flow Diagrams

**Issue #1: Sender Display Data Flow (Textual)**

```
1. Email sent via Gmail → Extension captures sender from DOM
2. registerEmail(subject, recipient, sender) → API POST /api/emails
3. Database: INSERT INTO Email (id, subject, recipient, sender, userId)
4. User opens dashboard → Frontend GET /api/emails
5. API queries: SELECT * FROM Email WHERE userId = ? INCLUDE views, clicks
6. API response: { emails: [{ id, subject, recipient, sender, views[], clicks[] }] }
7. EmailDetail component receives email prop with sender field
8. JSX renders: <p>From: {email.sender}</p>  [NEW]
9. User sees sender email in dashboard header
```

**Issue #2: Attachment Click Tracking Data Flow (Textual)**

```
1. Email sent with Google Drive attachment
2. Extension: injectPixelBeforeSend() calls rewriteLinks(body, emailId)
3. rewriteLinks() detects: div[role="button"][data-tooltip*="Drive"]  [NEW]
4. interceptAttachmentClick(element, emailId) adds click listener  [NEW]
5. Email delivered to recipient with:
   - Standard links: href rewritten to /api/track/click/...
   - Attachments: click listener attached, href unchanged
6. Recipient clicks attachment div
7. Click listener extracts URL from data-action attribute
8. Listener fires: fetch(`/api/track/click/${emailId}?url=${attachmentUrl}`)  [NEW]
9. API endpoint: GET /api/track/click/[id] receives request
10. API logs: dbConnector.logEmailClick(id, { url: attachmentUrl, ... })
11. API redirects: 302 to attachmentUrl
12. Dashboard queries: SELECT * FROM ClickLog WHERE emailId = ?
13. ClicksTable displays attachment click with drive.google.com URL
```

**Issue #3: Outlook Detection Data Flow (Textual)**

```
1. Email sent to boss@outlook.com
2. Outlook receives email → Blocks external images by default
3. Tracking pixel NOT loaded → No GET /api/track/[id] request
4. No view logged (expected behavior)
5. Boss clicks link in email → GET /api/track/click/[id] succeeds
6. ClickLog created (clicks work regardless of image blocking)
7. User opens dashboard → Frontend renders EmailDetail
8. Component calls: isOutlookRecipient(email.recipient)  [NEW]
9. Function checks: email.recipient.includes('@outlook.com')  [NEW]
10. Returns: true
11. JSX conditionally renders amber badge:  [NEW]
    "Outlook recipient - view tracking may be limited"
12. User sees badge → Understands 0 views ≠ email not opened
13. User relies on click metrics for Outlook recipients
```

---

## Implementation Sequence

### Phase 1: Issue #1 (Sender Display) — LOWEST RISK

**Estimated Time:** 15 minutes

**Steps:**
1. Create git branch: `fix/sender-display`
2. Open `apps/web/src/components/email-detail.tsx`
3. Locate recipient display line (~line 232)
4. Add sender display line above it
5. Run dev server: `pnpm dev`
6. Test in browser: Open dashboard → View email → Verify sender displays
7. Run regression tests (all 6 must pass)
8. Commit changes
9. Mark Issue #1 complete

**Rollback Plan:** 
- If any test fails: `git reset --hard HEAD`
- If sender field missing from database: Verify extension is populating sender correctly

---

### Phase 2: Issue #2 (Attachment Tracking) — MODERATE RISK

**Estimated Time:** 1-2 hours (includes testing)

**Steps:**
1. Create git branch: `fix/attachment-tracking`
2. Open `apps/extension/content.ts`
3. Add `interceptAttachmentClick()` function
4. Extend `rewriteLinks()` to call new function
5. Test in Gmail:
   - Send email with Google Drive attachment
   - Open in recipient account
   - Click attachment → Verify download works
   - Check database ClickLog → Verify entry exists
6. Test standard links still work:
   - Send email with normal website link
   - Click link → Verify opens correctly
   - Check database → Verify logged
7. Test dashboard: Open email detail → Verify attachment click appears in clicks table
8. Run full regression test suite (all 6 must pass)
9. Commit changes
10. Mark Issue #2 complete

**Rollback Plan:**
- If attachment downloads break: Revert immediately, check for `preventDefault()` call
- If standard links break: Revert entire change, isolate attachment logic in try-catch
- If database floods: Verify rate limiting still applies

---

### Phase 3: Issue #3 (Outlook Detection) — LOW RISK

**Estimated Time:** 30-45 minutes

**Steps:**
1. Create git branch: `fix/outlook-detection`
2. Open `apps/web/src/app/api/track/[id]/route.ts`
3. Add `isOutlookClient()` helper function
4. Modify rate limiting to accept `isOutlook` parameter
5. Apply Outlook detection in GET handler
6. Open `apps/web/src/components/email-detail.tsx`
7. Add `isOutlookRecipient()` helper function
8. Add conditional Outlook badge JSX
9. Test in browser:
   - Send email to test@outlook.com → Verify badge displays
   - Send email to test@gmail.com → Verify NO badge
10. Update README.md with Outlook limitations section
11. Run regression test suite (all 6 must pass)
12. Commit changes
13. Mark Issue #3 complete

**Rollback Plan:**
- If badge displays incorrectly: Adjust domain matching regex
- If rate limiting breaks: Revert rate limit changes, keep UI badge only

---

## Success Criteria

### Issue #1: Sender Email Display

**Fixed:**
- ✅ Sender email visible in dashboard email detail header
- ✅ Format: "From: alice@company.com" on separate line above recipient
- ✅ Styling matches existing recipient line (consistent fonts, colors, spacing)

**Preserved:**
- ✅ All existing dashboard UI elements remain functional and unchanged
- ✅ Recipient line, subject, timestamp, stats cards display correctly
- ✅ Email list view unchanged
- ✅ Database schema unchanged (sender field already exists)

**Verified:**
- ✅ Regression test suite passes (all 6 tests)
- ✅ Manual browser testing confirms sender displays for all emails
- ✅ Empty sender field handled gracefully (displays "—" or omits line)

---

### Issue #2: Attachment Click Tracking

**Fixed:**
- ✅ Clicks on Gmail attachments are tracked and logged to database
- ✅ Clicks on Google Docs links are tracked
- ✅ Clicks on Google Drive "Open in Drive" buttons are tracked
- ✅ Click counts and details appear in dashboard ClicksTable
- ✅ Attachment URLs displayed with hostname in clicks table

**Preserved:**
- ✅ Normal anchor tag click tracking continues working identically
- ✅ Link rewriting for `<a href>` tags unchanged
- ✅ Click redirect behavior remains instantaneous
- ✅ Rate limiting (30 per 60s per email) prevents database flooding
- ✅ View tracking, pixel insertion, send interception unchanged
- ✅ Attachment downloads complete successfully (not blocked by tracking)

**Verified:**
- ✅ Regression test suite passes (all 6 tests)
- ✅ Manual testing: Google Drive attachment click logged and download succeeds
- ✅ Manual testing: Document preview click logged and preview opens
- ✅ Manual testing: Standard website link still tracked correctly
- ✅ Dashboard displays attachment clicks with correct URLs and timestamps

---

### Issue #3: Outlook View Tracking

**Documented:**
- ✅ Outlook limitations clearly explained in README.md or user-facing documentation
- ✅ Documentation mentions image blocking, proxy servers, Safe Links pre-fetching
- ✅ Documentation explains that click tracking remains reliable for Outlook recipients
- ✅ Microsoft Graph API mentioned as potential alternative approach requiring separate implementation

**Fixed:**
- ✅ Dashboard displays amber "Outlook recipient - tracking may be limited" badge when recipient domain matches @outlook.com, @hotmail.com, @live.com, or @msn.com
- ✅ Badge includes info icon with tooltip explaining limitation
- ✅ Outlook-specific rate limiting applied (5 requests per 300s vs standard 20 per 60s)

**Preserved:**
- ✅ Click tracking works for Outlook recipients (fully functional)
- ✅ View tracking works reliably for Gmail, Yahoo, Apple Mail, and other non-Outlook clients
- ✅ IP address collection respects COLLECT_IP environment variable
- ✅ Geolocation data continues being captured for view logs
- ✅ Standard rate limiting (20 per 60s) applies to non-Outlook clients

**Verified:**
- ✅ Regression test suite passes (all 6 tests)
- ✅ Manual testing: Send to @outlook.com → Badge displays
- ✅ Manual testing: Send to @gmail.com → NO badge displays
- ✅ Manual testing: Outlook recipient clicks link → Click logged reliably
- ✅ Documentation reviewed and approved

---

## Risk Assessment Summary

| Issue | Risk Level | Potential Impact | Mitigation Strategy |
|-------|-----------|------------------|---------------------|
| **Issue #1** | **MINIMAL** | UI-only change, no logic affected | Incremental implementation, visual testing, regression suite |
| **Issue #2** | **MODERATE** | Could break Gmail downloads if event handling incorrect | Try-catch isolation, test on unfixed code first, verify preventDefault not called, gradual rollout |
| **Issue #3** | **LOW** | Could display badge incorrectly or affect rate limiting | Domain matching validation, separate UI and backend changes, independent deployment |

**Overall Project Risk:** LOW — All changes are additive, independently deployable, and reversible. No breaking changes to APIs, database schema, or authentication.

**Deployment Strategy:**
- Deploy Issue #1 first (lowest risk, highest user value)
- Deploy Issue #2 after thorough testing (highest complexity)
- Deploy Issue #3 last (documentation + UI indicator)
- Each deployment can be rolled back independently without affecting others

---

## Open Questions and Future Enhancements

### Open Questions
1. **Issue #1**: Should sender display above recipient or inline on same line? (Design decision)
2. **Issue #2**: Which attachment selectors cover all Gmail attachment types? (Requires Gmail DOM research)
3. **Issue #3**: Should Outlook badge be dismissible by user? (UX decision)

### Future Enhancements (Out of Scope)
1. **Microsoft Graph API Integration**: Replace pixel tracking with Exchange read receipts for Outlook recipients (requires OAuth, separate feature spec)
2. **Attachment Preview Thumbnails**: Display attachment type icons in dashboard clicks table
3. **Multi-Account Sender Filtering**: Allow users to filter dashboard by sender email
4. **Attachment Analytics**: Separate dashboard section for attachment engagement metrics
5. **Smart Outlook Detection**: Use Microsoft IP range detection for more accurate Outlook client identification

---

## Dependencies and Prerequisites

### Development Environment
- Node.js 18+ and pnpm package manager
- Chrome browser for extension testing
- PostgreSQL database (local or remote)
- Git for version control

### External Services
- Cloudflare Tunnel (for tracking pixel HTTPS access)
- PostgreSQL database with existing schema

### Configuration Files
- `apps/extension/.env`: Extension API configuration
- `apps/web/.env`: Backend database URL and COLLECT_IP flag
- `apps/web/prisma/schema.prisma`: Database schema (unchanged)

### Pre-Implementation Checklist
- [ ] Create git backup: `git tag pre-bugfix-backup`
- [ ] Document current HEAD commit hash
- [ ] Run all 6 regression tests and confirm passing
- [ ] Review and approve implementation plan
- [ ] Set up local development environment with hot reload
- [ ] Verify extension loaded in Chrome with latest code
- [ ] Verify database accessible and schema up-to-date

---

## Conclusion

This design addresses three independent email tracking fixes with varying risk levels and implementation complexity. The design prioritizes backward compatibility, incremental deployment, and failure isolation. Each fix can be implemented, tested, and deployed independently without affecting the others or breaking existing functionality.

**Key Design Principles:**
1. **Additive Changes Only**: No removal of existing code paths
2. **Backward Compatibility**: All existing tests must pass before and after
3. **Incremental Implementation**: One issue at a time with full verification between
4. **Transparent Communication**: Outlook limitations documented and displayed to users
5. **Graceful Degradation**: If attachment tracking fails, standard link tracking continues working

**Next Steps:**
1. User reviews and approves this design
2. Create git branch for Issue #1
3. Implement sender display fix
4. Run regression tests
5. Proceed to Issue #2 only after Issue #1 verified
6. Repeat incremental process for each issue
