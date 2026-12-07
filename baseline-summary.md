# Baseline Behavior Summary - Task 2 Complete

## Overview
Task 2 has been completed. All key implementation files have been reviewed and baseline behavior documented. The system is ready for Issue #1 exploration and implementation.

---

## Key Files Inspected

### 1. Dashboard UI Component
**File:** `apps/web/src/components/email-detail.tsx`

**Current Implementation:**
- Email detail header displays: Subject, Recipient, Date, Email ID
- **Missing:** Sender email address (Issue #1 bug confirmed)
- 4 stat cards display: Views, Unique IPs, Clicks, Last View
- Tables working: Email chart, Recipients breakdown, Clicks table, Views table
- All UI elements use consistent Tailwind styling

**Issue #1 Root Cause Confirmed:**
- Database Email table HAS `sender` field (populated correctly)
- Component RECEIVES `email.sender` in props
- JSX does NOT render sender ← Pure UI rendering gap
- Fix location: Line ~230-235 in email-detail.tsx

---

### 2. Link Rewriting Function
**File:** `apps/extension/content.ts`

**Current Implementation:**
```typescript
function rewriteLinks(body: Element, emailId: string) {
  const links = body.querySelectorAll<HTMLAnchorElement>('a[href]');
  // Only processes <a href> anchor tags
  // Skips: mailto, anchors (#), already-rewritten, tracking pixel
}
```

**Issue #2 Root Cause Confirmed:**
- Only queries for `a[href]` anchor tags
- Gmail attachments are `<div role="button">` elements ← NOT matched by selector
- Document previews use `<div class="aQy">` ← NOT matched
- Attachment clicks are NOT intercepted
- Fix location: Add attachment detection after line ~100 in content.ts

---

### 3. View Tracking API
**File:** `apps/web/src/app/api/track/[id]/route.ts`

**Current Implementation:**
- Returns 1x1 transparent GIF for all requests
- Rate limiting: 20 views per 60 seconds per email
- Sender self-open suppression: Blocks sender IP within 60s
- IP collection controlled by COLLECT_IP env var
- Logs: ipAddress, userAgent, browser, os, device, geolocation

**Issue #3 Root Cause Confirmed:**
- No Outlook-specific detection
- No special rate limiting for Microsoft proxy servers
- No differentiation between normal clients and Outlook
- Fix location: Add `isOutlookClient()` helper function

---

### 4. Click Tracking API
**File:** `apps/web/src/app/api/track/click/[id]/route.ts`

**Current Implementation:**
- Validates email ID, immediately redirects (302) to original URL
- Logs click in background (fire-and-forget)
- Rate limiting: 30 clicks per 60 seconds per email
- URL validation: Only http:// and https:// allowed
- **No changes needed for Issue #2** - API already handles any URL

---

### 5. Database Schema
**File:** `apps/web/prisma/schema.prisma`

**Current Schema:**
```prisma
model Email {
  id        String     @id @default(cuid())
  userId    String
  subject   String
  recipient String
  sender    String     // ← Field exists and is populated
  senderIp  String?
  createdAt DateTime   @default(now())
  views     ViewLog[]
  clicks    ClickLog[]
}

model ViewLog {
  id        String   @id
  emailId   String   // FK to Email
  viewedAt  DateTime
  ipAddress String?
  userAgent String?
  browser   String?
  os        String?
  device    String?
  city      String?
  region    String?
  country   String?
}

model ClickLog {
  id        String   @id
  emailId   String   // FK to Email
  clickedAt DateTime
  url       String
  ipAddress String?
  userAgent String?
  browser   String?
  os        String?
  device    String?
}
```

**Relationships Confirmed:**
- Email → User (Many-to-One, CASCADE DELETE)
- Email → ViewLog (One-to-Many, CASCADE DELETE)
- Email → ClickLog (One-to-Many, CASCADE DELETE)
- Session → User (Many-to-One, CASCADE DELETE)

**No schema changes required for any of the 3 issues**

---

## Baseline Test Results (User Confirmed)

User has confirmed ALL 6 regression tests pass on current code:

✅ **TEST 1:** Send Gmail email → Email registers in database  
✅ **TEST 2:** Open email in Gmail → View is recorded  
✅ **TEST 3:** Click normal website link → Click recorded, original URL opens  
✅ **TEST 4:** Check dashboard → Email, views, clicks visible and accurate  
✅ **TEST 5:** Verify database → Email and view relationships intact  
✅ **TEST 6:** Verify auth → User isolation remains unchanged  

---

## Bug Condition Summary

### Issue #1: Sender Email Display
- **Bug Condition:** Dashboard email detail view does NOT display sender email
- **Data Status:** Sender field EXISTS in database and IS populated correctly
- **Root Cause:** UI rendering gap in EmailDetail component JSX
- **Impact:** LOW (cosmetic/usability issue)
- **Risk Level:** MINIMAL (pure UI addition, no logic changes)

### Issue #2: Attachment Click Tracking
- **Bug Condition:** Gmail attachments/documents NOT tracked when clicked
- **Element Types:** `<div role="button">`, `<div class="aQy">`, `<span class="aV3">`
- **Root Cause:** rewriteLinks() only queries for `a[href]` anchor tags
- **Impact:** MEDIUM (feature gap - missing click analytics)
- **Risk Level:** MODERATE (requires event interception testing)

### Issue #3: Outlook View Tracking
- **Bug Condition:** Outlook recipients have unreliable view tracking
- **Root Causes:** 
  - Microsoft blocks external images by default
  - Microsoft proxy servers obscure real IP addresses
  - Safe Links pre-fetches URLs (false positives)
- **Impact:** MEDIUM (known limitation, not communicated to users)
- **Risk Level:** LOW (additive detection logic + documentation)

---

## Protected Areas (DO NOT MODIFY)

### Critical Preservation Requirements
1. **Send Interception:** `hookSendButton()`, `injectPixelBeforeSend()`
2. **Pixel URL Format:** `.gif` extension, email ID encoding
3. **Database Schema:** Foreign keys, cascade deletes, field names
4. **Authentication:** Session validation, user isolation queries
5. **Standard Link Tracking:** `<a href>` rewriting must work identically
6. **Rate Limiting:** View (20/60s) and Click (30/60s) limits
7. **Sender Self-Open Suppression:** 60s window logic

---

## Implementation Readiness Checklist

- [x] All key files reviewed and understood
- [x] Database schema documented
- [x] Current UI behavior documented
- [x] Root causes identified for all 3 issues
- [x] Baseline behavior documented in `baseline-behavior.md`
- [x] Regression test checklist created in `regression-test-checklist.md`
- [x] User confirmed all 6 tests pass on current code
- [x] Ready to begin Issue #1 exploration (Task 3)

---

## Documents Created

1. **baseline-behavior.md** (Detailed technical documentation)
   - Database schema with field types
   - Component-by-component implementation details
   - Code snippets showing current behavior
   - SQL queries for verification
   - Known limitations documented

2. **regression-test-checklist.md** (Manual testing guide)
   - Step-by-step test procedures
   - Expected results for each test
   - Database verification queries
   - Pass/Fail checkboxes
   - Failure recovery protocol

3. **baseline-summary.md** (This file - Quick reference)
   - Key findings from file inspection
   - Root cause confirmations
   - Implementation readiness status

---

## Next Steps

### Task 3: Write Bug Condition Exploration Test for Sender Display
- Open dashboard in browser
- Navigate to email detail view
- Use React DevTools to inspect EmailDetail component props
- Verify `email.sender` exists in props but is NOT rendered in DOM
- Take screenshot showing props vs rendered HTML
- Document finding confirming UI rendering gap

### Expected Outcome
Test will FAIL on unfixed code (sender in props but not in UI), proving the bug exists.

### After Task 3
Proceed to Task 4: Write preservation property tests for dashboard UI (document what must stay unchanged).

---

## Summary for User

**Task 2 Status: ✅ COMPLETE**

I have completed the baseline behavior documentation for Task 2. Here's what was done:

### Files Reviewed
1. ✅ `apps/web/src/components/email-detail.tsx` - Dashboard UI component
2. ✅ `apps/extension/content.ts` - Link rewriting and tracking logic
3. ✅ `apps/web/src/app/api/track/[id]/route.ts` - View tracking pixel endpoint
4. ✅ `apps/web/src/app/api/track/click/[id]/route.ts` - Click tracking redirect endpoint
5. ✅ `apps/web/prisma/schema.prisma` - Database schema

### Key Findings

**Issue #1 (Sender Display):**
- Sender field EXISTS in database ✅
- Component RECEIVES sender in props ✅
- JSX does NOT render sender ❌
- **Fix:** Add 1 line of JSX at line ~230 in email-detail.tsx

**Issue #2 (Attachment Tracking):**
- Standard links tracked correctly ✅
- Attachments are `<div role="button">` NOT `<a href>` ❌
- rewriteLinks() only queries for anchor tags ❌
- **Fix:** Add attachment detection after line ~100 in content.ts

**Issue #3 (Outlook Detection):**
- No Outlook-specific logic exists ❌
- No UI indicators for limitations ❌
- No documentation ❌
- **Fix:** Add detection function + UI badge + README section

### Documents Created

1. **baseline-behavior.md** - Comprehensive technical documentation (280+ lines)
2. **regression-test-checklist.md** - Manual testing guide with 6 core tests (450+ lines)
3. **baseline-summary.md** - Quick reference summary (this file)

### Ready for Next Task

All baseline behavior is now documented. The regression test checklist can be used after each fix to verify no functionality is broken.

**You can now proceed to Task 3** (write bug condition exploration test for sender display) or review the baseline documentation if needed.
