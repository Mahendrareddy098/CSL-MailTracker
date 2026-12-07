# Regression Test Checklist

## Purpose
This checklist MUST be run after each bugfix implementation to ensure no existing functionality is broken. All tests must pass before proceeding to the next fix.

**When to Run:** After completing Issue #1, Issue #2, and Issue #3 implementations

**How to Use:** 
- Mark each test as ✅ PASS or ❌ FAIL
- If ANY test fails, STOP and revert changes immediately
- Document any unexpected behavior

---

## Pre-Test Setup

### Environment Check
- [ ] PostgreSQL database running and accessible
- [ ] `apps/web/.env` configured with DATABASE_URL
- [ ] `apps/extension/.env` configured with API host URL
- [ ] Chrome extension built and loaded
- [ ] Web dashboard accessible at localhost:3000 (or production URL)
- [ ] Logged in with test user account

### Test Data Preparation
- [ ] Have 2 test Gmail accounts ready (sender and recipient)
- [ ] Have test subject lines prepared (e.g., "Test Email [timestamp]")
- [ ] Database is accessible for SQL queries

---

## TEST 1: Send Gmail Email → Email Registers in Database

### Test Steps
1. Open Gmail with extension installed
2. Click "Compose" to create new email
3. Fill in:
   - To: `[recipient_email]@gmail.com`
   - Subject: `Test Email - Regression Check [timestamp]`
   - Body: `This is a test email with a normal link: https://example.com`
4. Verify tracking toggle shows "eye" icon (enabled)
5. Click "Send" button
6. Check browser console for log: `[CSL] Pixel inserted: [url]`

### Database Verification
```sql
SELECT id, subject, recipient, sender, userId, createdAt, senderIp
FROM "Email"
WHERE subject LIKE '%Regression Check%'
ORDER BY "createdAt" DESC
LIMIT 1;
```

### Expected Results
- [ ] Email appears in database within 5 seconds
- [ ] `subject` field matches sent email
- [ ] `recipient` field contains correct email address
- [ ] `sender` field contains your Gmail address
- [ ] `userId` matches your authenticated user ID
- [ ] `createdAt` timestamp is accurate
- [ ] `senderIp` is populated (if COLLECT_IP=true)

### Result: ✅ PASS / ❌ FAIL
**Notes:**

---

## TEST 2: Open Email in Gmail → View is Recorded

### Test Steps
1. Using the email sent in TEST 1, open it in the recipient's Gmail inbox
2. Wait 3-5 seconds for tracking pixel to load
3. Check browser Network tab for request to `/api/track/[id].gif`
4. Verify response is 200 OK with image/gif content type

### Database Verification
```sql
SELECT v.id, v."emailId", v."ipAddress", v."userAgent", v.browser, v.os, v.device, v."viewedAt"
FROM "ViewLog" v
WHERE v."emailId" = '[email_id_from_test1]'
ORDER BY v."viewedAt" DESC;
```

### Expected Results
- [ ] At least 1 ViewLog entry exists
- [ ] `emailId` matches Email.id from TEST 1
- [ ] `ipAddress` is captured (unless COLLECT_IP=false)
- [ ] `userAgent` is populated
- [ ] `browser` is parsed (e.g., "Chrome", "Firefox")
- [ ] `os` is parsed (e.g., "Windows", "macOS")
- [ ] `device` is parsed (e.g., "Desktop", "Mobile")
- [ ] `viewedAt` timestamp is accurate

### Edge Case: Sender Self-Open Suppression
1. Open the same email from sender's Gmail (within 60 seconds of sending)
2. Verify NO new ViewLog entry is created (suppressed)

### Result: ✅ PASS / ❌ FAIL
**Notes:**

---

## TEST 3: Click Normal Website Link → Click Recorded, Original URL Opens

### Test Steps
1. Using the email from TEST 1, click the link: `https://example.com`
2. Verify browser:
   - Briefly redirects through `/api/track/click/[id]?url=...`
   - Immediately lands on `https://example.com`
   - No perceived delay (redirect feels instant)
3. Check browser console for no JavaScript errors

### Database Verification
```sql
SELECT c.id, c."emailId", c.url, c."ipAddress", c."userAgent", c.browser, c.device, c."clickedAt"
FROM "ClickLog" c
WHERE c."emailId" = '[email_id_from_test1]'
ORDER BY c."clickedAt" DESC;
```

### Expected Results
- [ ] 1 ClickLog entry exists
- [ ] `emailId` matches Email.id from TEST 1
- [ ] `url` = `https://example.com` (original URL, NOT rewritten URL)
- [ ] `ipAddress` is captured
- [ ] `userAgent` is populated
- [ ] `browser` is parsed correctly
- [ ] `device` is parsed correctly
- [ ] `clickedAt` timestamp is accurate
- [ ] Browser successfully opened `https://example.com`

### Edge Case: Link Rewrite Skips
1. Send email with mailto link: `<a href="mailto:test@example.com">Email</a>`
2. Verify link is NOT rewritten (inspect HTML source)
3. Send email with anchor link: `<a href="#section">Jump</a>`
4. Verify anchor link is NOT rewritten

### Result: ✅ PASS / ❌ FAIL
**Notes:**

---

## TEST 4: Check Dashboard → Email, Views, Clicks Visible and Accurate

### Test Steps
1. Open web dashboard: `http://localhost:3000` (or production URL)
2. Verify logged in as the user who sent the test email
3. Locate the test email in the email list
4. Click on the email to open detail panel

### Email Detail Panel Verification

#### Header Section
- [ ] Subject line displays correctly (bold, truncated if long)
- [ ] Recipient line shows: "To / Cc / Bcc: [recipient_email]"
- [ ] Date/time displays: "MMM d, yyyy HH:mm" format
- [ ] Email ID displays (monospace font)
- [ ] Copy button works (clicking copies email ID to clipboard)

#### Sender Display (Issue #1 Fix - Check After Implementation)
- [ ] **NEW:** Sender line shows: "From: [sender_email]"
- [ ] Sender appears BEFORE or alongside recipient line
- [ ] Styling matches existing UI (text-xs, text-muted-foreground)

#### Stat Cards
- [ ] Views count matches database query result
- [ ] Unique IPs count matches number of distinct IP addresses in ViewLog
- [ ] Clicks count matches database query result
- [ ] Last View shows most recent view time in HH:mm format

#### Charts and Tables
- [ ] Time range toggle works (24h / 7d / 30d)
- [ ] Bar chart displays view distribution
- [ ] Recipients breakdown shows unique IPs with view counts
- [ ] Clicks table shows:
  - Summary by URL with click counts
  - Full click log with browser, device, timestamp
- [ ] Views table shows all views with IP, browser, OS, device, time

#### UI Interaction
- [ ] Close button (X) returns to email list
- [ ] Scrolling works in detail panel
- [ ] No JavaScript errors in console
- [ ] Responsive layout (no overflow issues)

### Result: ✅ PASS / ❌ FAIL
**Notes:**

---

## TEST 5: Verify Database → Email and View Relationships Intact

### Relationship Checks

#### Email → User
```sql
SELECT e.id, e.subject, e."userId", u.username
FROM "Email" e
JOIN "User" u ON e."userId" = u.id
WHERE e.id = '[email_id_from_test1]';
```
- [ ] Query returns 1 row
- [ ] `userId` matches authenticated user
- [ ] Join succeeds (no orphaned emails)

#### Email → ViewLog
```sql
SELECT e.id, e.subject, COUNT(v.id) as view_count
FROM "Email" e
LEFT JOIN "ViewLog" v ON e.id = v."emailId"
WHERE e.id = '[email_id_from_test1]'
GROUP BY e.id, e.subject;
```
- [ ] Query returns 1 row
- [ ] `view_count` matches dashboard display
- [ ] All ViewLog entries have valid emailId

#### Email → ClickLog
```sql
SELECT e.id, e.subject, COUNT(c.id) as click_count
FROM "Email" e
LEFT JOIN "ClickLog" c ON e.id = c."emailId"
WHERE e.id = '[email_id_from_test1]'
GROUP BY e.id, e.subject;
```
- [ ] Query returns 1 row
- [ ] `click_count` matches dashboard display
- [ ] All ClickLog entries have valid emailId

### Cascade Delete Test
```sql
-- Create a temporary test email (don't use real data)
-- Then delete it and verify cascades work

DELETE FROM "Email" WHERE id = '[temporary_test_email_id]';

-- Check cascades
SELECT COUNT(*) FROM "ViewLog" WHERE "emailId" = '[temporary_test_email_id]';
-- Should return 0

SELECT COUNT(*) FROM "ClickLog" WHERE "emailId" = '[temporary_test_email_id]';
-- Should return 0
```
- [ ] Deleting Email cascades to ViewLog (all deleted)
- [ ] Deleting Email cascades to ClickLog (all deleted)
- [ ] No orphaned records remain

### Result: ✅ PASS / ❌ FAIL
**Notes:**

---

## TEST 6: Verify Auth → User Isolation Remains Unchanged

### Multi-User Test

#### Setup
- User A credentials: `[username_a]` / `[password_a]`
- User B credentials: `[username_b]` / `[password_b]`

#### Test Steps

1. **Log in as User A**
   - [ ] Login succeeds
   - [ ] Session token created in database

2. **Send email as User A**
   - Subject: "User A Test Email [timestamp]"
   - [ ] Email appears in User A's dashboard

3. **View User A's email list**
   - [ ] Only User A's emails visible
   - [ ] Email count matches expected

4. **Log out User A**
   - [ ] Session cleared
   - [ ] Dashboard redirects to login

5. **Log in as User B**
   - [ ] Login succeeds
   - [ ] Session token created

6. **Send email as User B**
   - Subject: "User B Test Email [timestamp]"
   - [ ] Email appears in User B's dashboard

7. **View User B's email list**
   - [ ] Only User B's emails visible
   - [ ] User A's emails NOT visible
   - [ ] No data leakage

8. **Log out User B, log back in as User A**
   - [ ] User A sees only their own emails
   - [ ] User B's emails NOT visible
   - [ ] User isolation intact

### Database Verification
```sql
-- Check user isolation
SELECT u.username, COUNT(e.id) as email_count
FROM "User" u
LEFT JOIN "Email" e ON u.id = e."userId"
GROUP BY u.username;
```
- [ ] Each user has correct email count
- [ ] No cross-user email associations

### API Token Test (Extension Auth)
1. Check extension .env for API_TOKEN
2. Send email with extension
3. Verify API calls use correct token
4. Verify token matches User table

### Result: ✅ PASS / ❌ FAIL
**Notes:**

---

## Issue-Specific Tests (After Implementation)

### Issue #1: Sender Email Display
**Run after implementing sender display fix**

- [ ] Dashboard header shows "From: [sender_email]"
- [ ] Sender appears in correct position (before or alongside recipient)
- [ ] Styling matches existing UI (no visual regressions)
- [ ] Multi-account scenario: Can distinguish which account sent email
- [ ] Sender field is NOT displayed in email list (only in detail view)

### Issue #2: Attachment Click Tracking
**Run after implementing attachment tracking fix**

1. **Send email with Google Drive attachment**
   - [ ] Attachment link is detected by extension
   - [ ] Click listener attached to attachment element
   - [ ] Clicking attachment logs to ClickLog table
   - [ ] Dashboard shows attachment click in clicks table
   - [ ] Attachment download/open works normally (not blocked)

2. **Send email with document preview**
   - [ ] Document preview div detected
   - [ ] Click on preview logs to database
   - [ ] Original document opens correctly

3. **Standard links still work**
   - [ ] Normal `<a href>` links still tracked
   - [ ] Link rewriting unchanged
   - [ ] Redirect behavior identical

### Issue #3: Outlook Detection and UI Indicators
**Run after implementing Outlook detection fix**

1. **Send to Outlook recipient**
   - Email to: `test@outlook.com`
   - [ ] Dashboard displays amber badge: "Outlook recipient - view tracking may be limited"
   - [ ] Badge has info icon with tooltip
   - [ ] Badge only shows for Outlook/Hotmail/Live/MSN domains

2. **Send to Gmail recipient**
   - Email to: `test@gmail.com`
   - [ ] NO Outlook badge displayed
   - [ ] View tracking works normally
   - [ ] Dashboard unchanged

3. **Documentation updated**
   - [ ] README contains "Known Limitations" section
   - [ ] Outlook view tracking limitations explained
   - [ ] Microsoft Graph API mentioned as alternative
   - [ ] Click tracking reliability noted

---

## Rate Limiting Tests

### View Rate Limit
1. Reload tracked email 25 times rapidly (within 60 seconds)
2. Check database ViewLog count
3. Expected: Maximum 20 views logged (rate limit enforced)

- [ ] Rate limiting works (20 views max per 60s)

### Click Rate Limit
1. Click tracked link 35 times rapidly (within 60 seconds)
2. Check database ClickLog count
3. Expected: Maximum 30 clicks logged (rate limit enforced)

- [ ] Rate limiting works (30 clicks max per 60s)

---

## Final Checklist Summary

### All 6 Core Tests Must Pass
- [ ] TEST 1: Send Gmail email → Email registers ✅
- [ ] TEST 2: Open email → View recorded ✅
- [ ] TEST 3: Click link → Click recorded, URL opens ✅
- [ ] TEST 4: Dashboard → Email, views, clicks visible ✅
- [ ] TEST 5: Database → Relationships intact ✅
- [ ] TEST 6: Auth → User isolation works ✅

### Issue-Specific Tests (If Implemented)
- [ ] Issue #1: Sender email displays in dashboard
- [ ] Issue #2: Attachment clicks tracked
- [ ] Issue #3: Outlook badge displays, documentation added

---

## Failure Recovery Protocol

### If ANY Test Fails:

1. **STOP immediately** - Do not continue to next task
2. **Document the failure:**
   - Which test failed?
   - What was the expected result?
   - What actually happened?
   - Error messages (console, server logs, database errors)?

3. **Revert changes:**
   ```bash
   # Revert last commit
   git revert HEAD
   
   # OR revert to backup tag
   git reset --hard pre-bugfix-backup
   
   # Rebuild extension if needed
   cd apps/extension && pnpm run build
   
   # Restart web server if needed
   cd apps/web && npm run dev
   ```

4. **Re-run ALL 6 regression tests** to confirm working state restored
5. **Analyze root cause** before attempting alternative approach
6. **Get user approval** before trying different implementation

---

## Sign-Off

### Test Execution Record

**Tester:** ___________________  
**Date:** ___________________  
**Version/Commit:** ___________________  

**Overall Result:** ✅ ALL PASS / ❌ FAILURES DETECTED

**Failures (if any):**
- Test #: ___
- Description: ___
- Action taken: ___

**Approved to proceed:** YES / NO

**Signature:** ___________________

---

## Notes

- This checklist should be printed or kept open during testing
- Take screenshots of failures for debugging
- Keep SQL query results for comparison
- Update checklist if new edge cases discovered
- Run full checklist after EACH issue implementation (not just at the end)
