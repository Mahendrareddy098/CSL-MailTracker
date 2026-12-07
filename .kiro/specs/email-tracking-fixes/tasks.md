# Implementation Plan

## Overview

This task plan implements three independent bugfixes to the Magio email tracking system using the exploratory bugfix workflow. Each fix follows the pattern:
1. **Explore** - Write tests BEFORE fix to understand the bug
2. **Preserve** - Write tests for non-buggy behavior
3. **Implement** - Apply the fix with understanding
4. **Validate** - Verify fix works and doesn't break anything

**Total Estimated Time:** 6-8 hours for all three issues
**Risk Assessment:** LOW - All changes are additive and independently reversible

---

## Setup and Safety Tasks

- [x] 1. Create backup checkpoint
  - Verify current code is in working state by running existing tests
  - Create git commit with all current working code
  - Tag commit as `pre-bugfix-backup` using: `git tag pre-bugfix-backup`
  - Document commit hash for rollback reference
  - Verify all 6 regression tests pass on current code (baseline)
  - _Estimated Time: 10 minutes_
  - _Risk Level: None - read-only verification_

- [x] 2. Document baseline behavior
  - Open Magio dashboard and capture screenshots of current email detail view
  - Send test email with normal link and Google Drive attachment
  - Document current behavior: sender not shown, attachment clicks not tracked
  - Create baseline metrics: X views, Y clicks on current working system
  - Save baseline data to `baseline-behavior.md` for comparison
  - _Estimated Time: 10 minutes_
  - _Risk Level: None - documentation only_

---

## Issue #1: Sender Email Display

### Exploration Phase

- [ ] 3. Write bug condition exploration test for sender display
  - **Property 1: Bug Condition** - Sender Email Not Displayed in Dashboard
  - **CRITICAL**: This test MUST FAIL on unfixed code - failure confirms the bug exists
  - **DO NOT attempt to fix the test or the code when it fails**
  - **NOTE**: This test encodes the expected behavior - it will validate the fix when it passes after implementation
  - **GOAL**: Surface the UI rendering gap demonstrating sender field is missing
  - **Manual Test Approach**: Since this is a UI rendering issue, use browser DevTools inspection
  - Test implementation:
    1. Open dashboard in browser (`npm run dev` in apps/web)
    2. Navigate to any email detail view
    3. Open React DevTools and inspect EmailDetail component props
    4. Verify `email.sender` exists in props (data is available)
    5. Inspect rendered DOM and verify sender email is NOT displayed in header
    6. Take screenshot showing props contain sender but UI does not render it
  - **EXPECTED OUTCOME**: Test FAILS (sender in props but not in UI - proves bug exists)
  - Document finding: "EmailDetail receives email.sender='alice@company.com' in props but no <p> or <span> element renders this value in the header section"
  - Mark task complete when gap is documented with screenshot evidence
  - _Requirements: 1.1, 1.2_
  - _Estimated Time: 15 minutes_
  - _Risk Level: None - inspection only_

- [ ] 4. Write preservation property tests for dashboard UI (BEFORE implementing fix)
  - **Property 2: Preservation** - Dashboard UI Elements Remain Unchanged
  - **IMPORTANT**: Follow observation-first methodology
  - Observe and document current dashboard rendering on UNFIXED code:
    1. Recipient line displays: "To / Cc / Bcc: recipient@example.com"
    2. Subject line displays correctly
    3. Stats cards show views/clicks/unique IPs counts
    4. Views table renders with IP/location/timestamp columns
    5. Clicks table renders with URL/browser/device/timestamp columns
    6. Email list shows all emails with correct data
  - Write manual test checklist capturing these observations
  - Run checklist on UNFIXED code and verify all items pass
  - **EXPECTED OUTCOME**: All preservation checks PASS (confirms baseline to preserve)
  - Save checklist to `preservation-tests-issue1.md`
  - Mark task complete when checklist passes on unfixed code
  - _Requirements: 3.1, 3.2, 3.3, 3.4, 3.5_
  - _Estimated Time: 20 minutes_
  - _Risk Level: None - documentation only_

### Implementation Phase

- [ ] 5. Fix for sender email display

  - [ ] 5.1 Implement sender display in EmailDetail component
    - Open file: `apps/web/src/components/email-detail.tsx`
    - Locate the email header section (around line 230-235)
    - Find the existing recipient display line: `<p className="text-xs text-muted-foreground mt-1">To / Cc / Bcc: {email.recipient} ...</p>`
    - Add sender display line BEFORE the recipient line:
      ```tsx
      <p className="text-xs text-muted-foreground mt-1">
        From: {email.sender}
      </p>
      ```
    - Maintain consistent Tailwind styling with existing elements
    - Save file
    - _Bug_Condition: isBugCondition_SenderDisplay(input) where input.component = "EmailDetail" AND input.email.sender EXISTS but NOT DISPLAYED_
    - _Expected_Behavior: Sender email SHALL be displayed in header section with format "From: {email.sender}"_
    - _Preservation: All existing dashboard UI elements (recipient, subject, stats, tables) remain unchanged_
    - _Requirements: 2.1, 2.2, 3.1, 3.2, 3.3, 3.4, 3.5_
    - _Files Modified: apps/web/src/components/email-detail.tsx (1 line added)_
    - _Estimated Time: 10 minutes_
    - _Risk Level: LOW - Single UI line addition_

  - [ ] 5.2 Verify bug condition exploration test now passes
    - **Property 1: Expected Behavior** - Sender Email Displayed in Dashboard
    - **IMPORTANT**: Re-run the SAME manual test from task 3 - do NOT create a new test
    - Rebuild web app: `npm run dev` in apps/web
    - Open dashboard and navigate to email detail view
    - Inspect rendered DOM and verify sender email IS NOW displayed
    - Verify format: "From: alice@company.com" appears above recipient line
    - **EXPECTED OUTCOME**: Test PASSES (sender now visible in UI - confirms bug is fixed)
    - Take screenshot showing sender displayed correctly
    - _Requirements: 2.1, 2.2_
    - _Estimated Time: 10 minutes_
    - _Risk Level: None - verification only_

  - [ ] 5.3 Verify preservation tests still pass
    - **Property 2: Preservation** - Dashboard UI Elements Remain Unchanged
    - **IMPORTANT**: Re-run the SAME checklist from task 4 - do NOT create new tests
    - Run preservation checklist from `preservation-tests-issue1.md`
    - Verify recipient line still displays correctly
    - Verify subject, stats cards, tables all render correctly
    - Verify email list unchanged
    - **EXPECTED OUTCOME**: All preservation checks PASS (confirms no regressions)
    - _Requirements: 3.1, 3.2, 3.3, 3.4, 3.5_
    - _Estimated Time: 15 minutes_
    - _Risk Level: None - verification only_

- [ ] 6. Run regression test suite for Issue #1
  - Run all 6 baseline regression tests:
    - ✅ TEST 1: Send Gmail email → Email registers in database
    - ✅ TEST 2: Open email in Gmail → View is recorded
    - ✅ TEST 3: Click normal website link → Click recorded, original URL opens
    - ✅ TEST 4: Check dashboard → Email, views, clicks visible and accurate
    - ✅ TEST 5: Verify database → Email and view relationships intact
    - ✅ TEST 6: Verify auth → User isolation remains unchanged
  - **EXPECTED OUTCOME**: All 6 tests PASS
  - If any test fails, revert changes: `git checkout apps/web/src/components/email-detail.tsx`
  - Document results in `regression-results-issue1.md`
  - _Estimated Time: 20 minutes_
  - _Risk Level: None - verification only_

- [ ] 7. Checkpoint - Issue #1 Complete
  - Verify sender email displays in dashboard ✅
  - Verify all regression tests pass ✅
  - Commit changes with message: "fix: add sender email display to dashboard header"
  - Tag commit: `git tag issue1-complete`
  - Ask user to review and approve before proceeding to Issue #2
  - _Estimated Time: 5 minutes_

---

## Issue #2: Attachment Click Tracking

### Exploration Phase

- [ ] 8. Write bug condition exploration test for attachment tracking
  - **Property 1: Bug Condition** - Attachment Clicks Not Tracked
  - **CRITICAL**: This test MUST FAIL on unfixed code - failure confirms the bug exists
  - **DO NOT attempt to fix the test or the code when it fails**
  - **NOTE**: This test encodes the expected behavior - it will validate the fix when it passes after implementation
  - **GOAL**: Surface counterexamples demonstrating attachment clicks are not logged
  - **Scoped PBT Approach**: For this deterministic bug, scope to concrete failing case - Google Drive attachment click
  - Test implementation:
    1. Compose email in Gmail with Google Drive attachment
    2. Send to test recipient
    3. Open email in recipient's Gmail
    4. Open browser DevTools and inspect attachment element
    5. Verify element is `<div role="button">` with `data-tooltip="Drive"` (not `<a href>`)
    6. Click "Open in Drive" button
    7. Query database: `SELECT * FROM ClickLog WHERE emailId = '[email_id]'`
    8. Verify query returns 0 rows (click was NOT tracked)
  - **EXPECTED OUTCOME**: Test FAILS (attachment click not logged - proves bug exists)
  - Document counterexample: "Clicked Drive attachment at 2024-01-15 10:30 → Database shows 0 clicks → Confirms rewriteLinks() missed div[role='button'] elements"
  - Also test control group: click normal `<a href>` link and verify it IS tracked (confirms standard tracking works)
  - Mark task complete when bug is confirmed with database evidence
  - _Requirements: 1.3, 1.4, 1.5, 1.6, 1.7_
  - _Estimated Time: 25 minutes_
  - _Risk Level: None - testing only_

- [ ] 9. Write preservation property tests for standard link tracking (BEFORE implementing fix)
  - **Property 2: Preservation** - Standard Link Click Tracking Remains Unchanged
  - **IMPORTANT**: Follow observation-first methodology
  - Observe behavior on UNFIXED code for normal anchor tags:
    1. Send email with normal website link: `<a href="https://example.com">Click here</a>`
    2. Click link in Gmail
    3. Verify redirect to `/api/track/click/[id]?url=https://example.com` occurs
    4. Verify redirect to example.com happens immediately (no perceived delay)
    5. Query database and verify ClickLog entry exists with correct URL
    6. Verify ClickLog contains: emailId, url, timestamp, userAgent, browser, os, device
    7. Send 31 clicks rapidly and verify rate limiting triggers (30 max per 60s)
  - Write manual test checklist capturing these observations
  - Run checklist on UNFIXED code and verify all items pass
  - **EXPECTED OUTCOME**: All preservation checks PASS (confirms baseline link tracking works)
  - Save checklist to `preservation-tests-issue2.md`
  - Mark task complete when checklist passes on unfixed code
  - _Requirements: 3.6, 3.7, 3.8, 3.9, 3.10, 3.11, 3.12, 3.13_
  - _Estimated Time: 30 minutes_
  - _Risk Level: None - documentation only_

### Implementation Phase

- [ ] 10. Fix for attachment click tracking

  - [ ] 10.1 Add Gmail attachment element detection function
    - Open file: `apps/extension/content.ts`
    - Locate the `rewriteLinks` function (around line 84)
    - After the existing anchor tag processing loop, add attachment detection:
      ```typescript
      // Existing anchor tag code remains unchanged above this point
      
      // NEW: Detect and intercept attachment elements
      try {
        const attachmentSelectors = [
          'div[role="button"][data-tooltip*="Drive"]',
          'div[role="button"][data-tooltip*="Download"]',
          'div.aQy',  // Gmail document preview
          'span.aV3', // Gmail attachment span
          'a[data-action="open"]' // Document preview links
        ];
        
        const attachments = body.querySelectorAll(attachmentSelectors.join(', '));
        console.log(`[CSL] Found ${attachments.length} attachment elements`);
        
        for (const element of Array.from(attachments)) {
          interceptAttachmentClick(element, emailId);
        }
      } catch (err) {
        console.warn('[CSL] Attachment tracking setup failed, standard links still tracked:', err);
      }
      ```
    - Save file
    - _Bug_Condition: isBugCondition_AttachmentTracking(input) where input is attachment element NOT intercepted_
    - _Expected_Behavior: Attachment elements SHALL be detected and prepared for click tracking_
    - _Preservation: Existing anchor tag processing loop remains completely unchanged_
    - _Requirements: 2.3, 2.4, 2.5, 3.6, 3.11_
    - _Files Modified: apps/extension/content.ts (15 lines added)_
    - _Estimated Time: 20 minutes_
    - _Risk Level: LOW - Wrapped in try-catch for failure isolation_

  - [ ] 10.2 Implement click event interception for attachments
    - In the same file `apps/extension/content.ts`
    - Add new function BEFORE the `rewriteLinks` function:
      ```typescript
      /**
       * Intercepts clicks on Gmail attachment elements (divs/spans) for tracking
       */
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
          if (!targetUrl) return; // No URL found, let event continue

          try {
            const { host } = getApiConfigSync();
            // Fire-and-forget async tracking (don't block click)
            fetch(`${host}/api/track/click/${emailId}?url=${encodeURIComponent(targetUrl)}`, {
              method: 'GET',
              mode: 'no-cors'
            }).catch(() => {}); // Silently fail if tracking unavailable
          } catch (err) {
            console.warn('[CSL] Attachment click tracking failed:', err);
          }

          // CRITICAL: Do NOT preventDefault() — allow Gmail's download to proceed
        }, { capture: true });
      }
      ```
    - Save file
    - _Expected_Behavior: Attachment clicks SHALL trigger tracking API call without blocking default behavior_
    - _Preservation: Does not interfere with Gmail's attachment handling_
    - _Requirements: 2.6, 3.7, 3.11_
    - _Files Modified: apps/extension/content.ts (function added)_
    - _Estimated Time: 25 minutes_
    - _Risk Level: MODERATE - Event interception requires careful testing_

  - [ ] 10.3 Build and reload extension
    - Navigate to: `cd apps/extension`
    - Build extension: `pnpm run build`
    - Open Chrome and navigate to `chrome://extensions`
    - Enable "Developer mode"
    - Click "Load unpacked" and select `apps/extension/build/chrome-mv3-dev` directory
    - Verify extension loads without errors
    - Check browser console for any build errors
    - _Requirements: N/A - build step_
    - _Estimated Time: 10 minutes_
    - _Risk Level: LOW - build only_

  - [ ] 10.4 Verify bug condition exploration test now passes
    - **Property 1: Expected Behavior** - Attachment Clicks Are Tracked
    - **IMPORTANT**: Re-run the SAME test from task 8 - do NOT create a new test
    - Compose email with Google Drive attachment
    - Send and open in Gmail
    - Click "Open in Drive" button
    - Query database: `SELECT * FROM ClickLog WHERE emailId = '[email_id]'`
    - **EXPECTED OUTCOME**: Test PASSES (query returns 1 row with correct URL - confirms bug is fixed)
    - Verify ClickLog contains: Drive URL, timestamp, browser data
    - Open dashboard and verify attachment click appears in clicks table
    - _Requirements: 2.3, 2.4, 2.5, 2.6, 2.7_
    - _Estimated Time: 20 minutes_
    - _Risk Level: None - verification only_

  - [ ] 10.5 Verify preservation tests still pass
    - **Property 2: Preservation** - Standard Link Tracking Remains Unchanged
    - **IMPORTANT**: Re-run the SAME checklist from task 9 - do NOT create new tests
    - Send email with normal website link (NOT attachment)
    - Click link and verify redirect behavior unchanged
    - Verify ClickLog entry created correctly
    - Verify rate limiting still works (30 clicks per 60s)
    - Run full preservation checklist from `preservation-tests-issue2.md`
    - **EXPECTED OUTCOME**: All preservation checks PASS (confirms no regressions)
    - _Requirements: 3.6, 3.7, 3.8, 3.9, 3.10, 3.11, 3.12, 3.13_
    - _Estimated Time: 25 minutes_
    - _Risk Level: None - verification only_

- [ ] 11. Run regression test suite for Issue #2
  - Run all 6 baseline regression tests:
    - ✅ TEST 1: Send Gmail email → Email registers in database
    - ✅ TEST 2: Open email in Gmail → View is recorded
    - ✅ TEST 3: Click normal website link → Click recorded, original URL opens
    - ✅ TEST 4: Check dashboard → Email, views, clicks visible and accurate
    - ✅ TEST 5: Verify database → Email and view relationships intact
    - ✅ TEST 6: Verify auth → User isolation remains unchanged
  - **EXPECTED OUTCOME**: All 6 tests PASS
  - If any test fails, revert changes: `git checkout apps/extension/content.ts && pnpm run build`
  - Document results in `regression-results-issue2.md`
  - _Estimated Time: 25 minutes_
  - _Risk Level: None - verification only_

- [ ] 12. Checkpoint - Issue #2 Complete
  - Verify attachment clicks are tracked in database ✅
  - Verify dashboard displays attachment clicks ✅
  - Verify standard link tracking still works ✅
  - Verify all regression tests pass ✅
  - Commit changes with message: "feat: add click tracking for Gmail attachments and Drive links"
  - Tag commit: `git tag issue2-complete`
  - Ask user to review and approve before proceeding to Issue #3
  - _Estimated Time: 5 minutes_

---

## Issue #3: Outlook Detection and UI Indicators

### Exploration Phase

- [ ] 13. Write bug condition exploration test for Outlook limitations
  - **Property 1: Bug Condition** - Outlook Tracking Limitations Not Communicated
  - **CRITICAL**: This test MUST FAIL on unfixed code - failure confirms the bug exists
  - **DO NOT attempt to fix the test or the code when it fails**
  - **NOTE**: This test encodes the expected behavior - it will validate the fix when it passes after implementation
  - **GOAL**: Surface the lack of UI indicators and documentation for Outlook recipients
  - **Scoped PBT Approach**: Test concrete case - email sent to @outlook.com recipient
  - Test implementation:
    1. Send tracked email to test@outlook.com
    2. Open dashboard and view email detail
    3. Verify no Outlook indicator badge is displayed (bug exists)
    4. Check README/documentation and verify no mention of Outlook limitations (bug exists)
    5. Have Outlook recipient open email with images blocked
    6. Verify ViewLog shows 0 views (expected behavior - not a bug)
    7. Have Outlook recipient click link in email
    8. Verify ClickLog shows 1 click (clicks work reliably - confirms partial tracking)
  - **EXPECTED OUTCOME**: Test FAILS (no UI indicator, no documentation - proves bug exists)
  - Document finding: "Dashboard shows no indicator for outlook.com recipient → User has no way to know view tracking is limited → Clicks still work correctly"
  - Mark task complete when gap is documented
  - _Requirements: 1.8, 1.9, 1.10, 1.11_
  - _Estimated Time: 25 minutes_
  - _Risk Level: None - testing only_

- [ ] 14. Write preservation property tests for non-Outlook tracking (BEFORE implementing fix)
  - **Property 2: Preservation** - Non-Outlook View Tracking Remains Unchanged
  - **IMPORTANT**: Follow observation-first methodology
  - Observe behavior on UNFIXED code for Gmail recipients:
    1. Send tracked email to test@gmail.com
    2. Recipient opens email
    3. Verify ViewLog entry created with accurate IP address
    4. Verify geolocation data captured correctly
    5. Verify user agent, browser, OS, device fields populated
    6. Verify sender self-open suppression works (60s window)
    7. Verify rate limiting works (20 views per 60s)
    8. Repeat test with Yahoo Mail and Apple Mail recipients
  - Write manual test checklist capturing these observations
  - Run checklist on UNFIXED code and verify all items pass
  - **EXPECTED OUTCOME**: All preservation checks PASS (confirms non-Outlook tracking works)
  - Save checklist to `preservation-tests-issue3.md`
  - Mark task complete when checklist passes on unfixed code
  - _Requirements: 3.14, 3.15, 3.16, 3.17, 3.18, 3.19_
  - _Estimated Time: 30 minutes_
  - _Risk Level: None - documentation only_

### Implementation Phase

- [ ] 15. Fix for Outlook detection and UI indicators

  - [ ] 15.1 Add Outlook user agent detection function
    - Open file: `apps/web/src/app/api/track/[id]/route.ts`
    - Add helper function at top of file (before GET handler):
      ```typescript
      /**
       * Detects if request is from Outlook/Hotmail based on user agent and email domain
       */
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
    - Save file
    - _Bug_Condition: isBugCondition_OutlookTracking(input) where Outlook recipient NOT detected_
    - _Expected_Behavior: System SHALL detect Outlook clients for specialized handling_
    - _Preservation: Does not change tracking logic, only adds detection_
    - _Requirements: 2.8, 2.9_
    - _Files Modified: apps/web/src/app/api/track/[id]/route.ts (function added)_
    - _Estimated Time: 10 minutes_
    - _Risk Level: LOW - Pure detection function_

  - [ ] 15.2 Implement Outlook-specific rate limiting
    - In the same file `apps/web/src/app/api/track/[id]/route.ts`
    - Add constants near existing rate limit constants (around line 15):
      ```typescript
      const OUTLOOK_RATE_LIMIT_WINDOW_MS = 300_000; // 5 minutes
      const OUTLOOK_RATE_LIMIT_MAX = 5; // Fewer requests allowed for Outlook
      ```
    - Modify the rate limiting check in GET handler (around line 50):
      ```typescript
      const email = await dbConnector.getEmailById(cleanId);
      if (!email) {
        return new NextResponse(PIXEL, { headers: PIXEL_RESPONSE_HEADERS });
      }

      // NEW: Detect Outlook client and apply appropriate rate limit
      const isOutlook = isOutlookClient(userAgent, email.recipient);
      const windowMs = isOutlook ? OUTLOOK_RATE_LIMIT_WINDOW_MS : RATE_LIMIT_WINDOW_MS;
      const maxRequests = isOutlook ? OUTLOOK_RATE_LIMIT_MAX : RATE_LIMIT_MAX;

      // Apply rate limiting with Outlook-aware thresholds
      const now = Date.now();
      const entry = rateLimitMap.get(cleanId);
      
      if (!entry || now - entry.windowStart > windowMs) {
        rateLimitMap.set(cleanId, { count: 1, windowStart: now });
      } else {
        entry.count += 1;
        if (entry.count > maxRequests) {
          return new NextResponse(PIXEL, { headers: PIXEL_RESPONSE_HEADERS });
        }
      }
      ```
    - Save file
    - _Expected_Behavior: Outlook requests SHALL use 5 views per 5 minutes rate limit to reduce pre-fetch noise_
    - _Preservation: Non-Outlook clients continue using 20 views per 60s limit_
    - _Requirements: 2.9, 3.18_
    - _Files Modified: apps/web/src/app/api/track/[id]/route.ts (rate limit logic modified)_
    - _Estimated Time: 20 minutes_
    - _Risk Level: LOW - Conditional rate limiting_

  - [ ] 15.3 Add Outlook recipient badge to dashboard UI
    - Open file: `apps/web/src/components/email-detail.tsx`
    - Add helper function before component (around line 20):
      ```typescript
      /**
       * Detects if recipient is using Outlook/Hotmail based on email domain
       */
      function isOutlookRecipient(email: string): boolean {
        const lower = email.toLowerCase();
        return lower.includes('@outlook.com') 
          || lower.includes('@hotmail.com') 
          || lower.includes('@live.com') 
          || lower.includes('@msn.com');
      }
      ```
    - In the EmailDetail component JSX, add badge after subject line (around line 235):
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
          </div>
        )}

        <p className="text-xs text-muted-foreground mt-1">
          From: {email.sender}
        </p>
        {/* ... rest of header ... */}
      </div>
      ```
    - Save file
    - _Expected_Behavior: Dashboard SHALL display visual indicator for Outlook recipients explaining tracking limitations_
    - _Preservation: Non-Outlook recipients see no badge, existing UI unchanged_
    - _Requirements: 2.8, 2.11_
    - _Files Modified: apps/web/src/components/email-detail.tsx (badge added)_
    - _Estimated Time: 25 minutes_
    - _Risk Level: LOW - Conditional UI element_

  - [ ] 15.4 Add documentation for Outlook limitations
    - Create or update: `apps/web/README.md`
    - Add new section titled "## Known Limitations"
    - Add subsection "### Outlook / Hotmail Recipient Tracking"
    - Document:
      - View tracking limitations (image blocking)
      - Microsoft proxy IP addresses
      - Safe Links pre-fetching
      - Click tracking remains reliable
      - Dashboard badge indicator
      - Microsoft Graph API as alternative (requires separate implementation)
    - Use content from design.md "File 3: Documentation" section
    - Save file
    - _Expected_Behavior: Documentation SHALL clearly explain Outlook limitations and workarounds_
    - _Preservation: Does not affect code functionality_
    - _Requirements: 2.9, 2.10, 2.11_
    - _Files Modified: apps/web/README.md (section added)_
    - _Estimated Time: 20 minutes_
    - _Risk Level: None - documentation only_

  - [ ] 15.5 Verify bug condition exploration test now passes
    - **Property 1: Expected Behavior** - Outlook Limitations Communicated
    - **IMPORTANT**: Re-run the SAME test from task 13 - do NOT create a new test
    - Send tracked email to test@outlook.com
    - Open dashboard and view email detail
    - **EXPECTED OUTCOME**: Test PASSES (Outlook badge now visible - confirms fix)
    - Verify badge displays: "Outlook recipient - view tracking may be limited"
    - Verify README contains Outlook limitations section
    - Verify click tracking still works for Outlook recipient
    - _Requirements: 2.8, 2.9, 2.10, 2.11_
    - _Estimated Time: 15 minutes_
    - _Risk Level: None - verification only_

  - [ ] 15.6 Verify preservation tests still pass
    - **Property 2: Preservation** - Non-Outlook View Tracking Remains Unchanged
    - **IMPORTANT**: Re-run the SAME checklist from task 14 - do NOT create new tests
    - Send email to Gmail recipient
    - Verify view tracking works with accurate IP address
    - Verify no Outlook badge displays for Gmail recipient
    - Run full preservation checklist from `preservation-tests-issue3.md`
    - **EXPECTED OUTCOME**: All preservation checks PASS (confirms no regressions)
    - _Requirements: 3.14, 3.15, 3.16, 3.17, 3.18, 3.19_
    - _Estimated Time: 25 minutes_
    - _Risk Level: None - verification only_

- [ ] 16. Run regression test suite for Issue #3
  - Run all 6 baseline regression tests:
    - ✅ TEST 1: Send Gmail email → Email registers in database
    - ✅ TEST 2: Open email in Gmail → View is recorded
    - ✅ TEST 3: Click normal website link → Click recorded, original URL opens
    - ✅ TEST 4: Check dashboard → Email, views, clicks visible and accurate
    - ✅ TEST 5: Verify database → Email and view relationships intact
    - ✅ TEST 6: Verify auth → User isolation remains unchanged
  - **EXPECTED OUTCOME**: All 6 tests PASS
  - If any test fails, revert changes using git
  - Document results in `regression-results-issue3.md`
  - _Estimated Time: 25 minutes_
  - _Risk Level: None - verification only_

- [ ] 17. Checkpoint - Issue #3 Complete
  - Verify Outlook badge displays for Outlook recipients ✅
  - Verify documentation contains Outlook limitations ✅
  - Verify Gmail/Yahoo view tracking still works ✅
  - Verify all regression tests pass ✅
  - Commit changes with message: "feat: add Outlook detection and tracking limitation indicators"
  - Tag commit: `git tag issue3-complete`
  - Ask user to review before final verification
  - _Estimated Time: 5 minutes_

---

## Final Verification

- [ ] 18. Run complete end-to-end test suite
  - **Category: Final Verification**
  - **Estimated Time: 30 minutes**
  - Run all tests for all three issues:
    - Issue #1: Sender displays in dashboard ✅
    - Issue #2: Attachment clicks tracked ✅
    - Issue #3: Outlook badge displays ✅
  - Run all 6 baseline regression tests again:
    - ✅ TEST 1: Send Gmail email → Email registers
    - ✅ TEST 2: Open email → View recorded
    - ✅ TEST 3: Click link → Click recorded
    - ✅ TEST 4: Dashboard → Data visible and accurate
    - ✅ TEST 5: Database → Relationships intact
    - ✅ TEST 6: Auth → User isolation works
  - Test integration between fixes:
    - Send email with sender, attachment, to Outlook recipient
    - Verify: sender displays, attachment tracked, Outlook badge shows
  - Document all results in `final-verification-report.md`

- [ ] 19. Create implementation summary
  - **Category: Final Verification**
  - **Estimated Time: 15 minutes**
  - Document changes made:
    - Files modified: email-detail.tsx (2 changes), content.ts (2 changes), route.ts (2 changes), README.md (1 change)
    - Lines added: approximately 100 lines total
    - Lines removed: 0 (all changes additive)
  - Create before/after comparison screenshots
  - Document rollback instructions if needed
  - Save to `IMPLEMENTATION_SUMMARY.md`

- [ ] 20. Final checkpoint - All issues complete
  - Verify all three issues resolved ✅
  - Verify no regressions introduced ✅
  - Verify all documentation updated ✅
  - Create final commit: "chore: complete three bugfixes for email tracking"
  - Tag final state: `git tag all-issues-complete`
  - Present final summary to user for acceptance

---

## Rollback Instructions

If any task fails, use these commands to restore working state:

**Issue #1 Rollback:**
```bash
git checkout apps/web/src/components/email-detail.tsx
npm run dev  # Rebuild
```

**Issue #2 Rollback:**
```bash
git checkout apps/extension/content.ts
cd apps/extension && pnpm run build
```

**Issue #3 Rollback:**
```bash
git checkout apps/web/src/app/api/track/[id]/route.ts
git checkout apps/web/src/components/email-detail.tsx
git checkout apps/web/README.md
npm run dev  # Rebuild
```

**Complete Rollback to Baseline:**
```bash
git reset --hard pre-bugfix-backup
cd apps/extension && pnpm run build
cd ../web && npm run dev
```

---

## Success Criteria Summary

✅ **Issue #1**: Sender email visible in dashboard header
✅ **Issue #2**: Attachment clicks tracked and displayed in clicks table  
✅ **Issue #3**: Outlook badge displays and documentation explains limitations
✅ **All existing functionality preserved** (0 regressions)
✅ **All 6 baseline regression tests pass**
✅ **All changes are additive** (no code removed)
✅ **All changes are independently reversible**

**Total Implementation Time:** 6-8 hours
**Risk Assessment:** LOW - All changes wrapped in error handling and independently testable
