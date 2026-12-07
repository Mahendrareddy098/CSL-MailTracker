# Bugfix Requirements Document

## Introduction

This document addresses three issues in the Magio Gmail email tracking application that impact user experience and analytics completeness. The fixes include: (1) displaying sender email addresses in the dashboard for multi-account users, (2) enabling click tracking for Gmail attachments and Google Docs links, and (3) documenting known Outlook view tracking limitations. All fixes must preserve the existing working functionality: Gmail send interception, tracking pixel insertion, view/click tracking, database storage, authentication, and dashboard analytics.

**Critical Safety Mandate:** Every existing working feature MUST continue working exactly as before. Any code change that breaks existing tests must be immediately reverted.

---

## Bug Analysis

### Current Behavior (Defect)

**Issue #1: Sender Email Not Displayed in Dashboard (Severity: Low - Cosmetic/Usability)**

1.1 WHEN viewing an email in the dashboard THEN the system does not display the sender email address

1.2 WHEN a user has multiple email accounts THEN the system does not show which account was used to send the tracked email

**Issue #2: Document/Attachment Click Tracking Not Working (Severity: Medium - Feature Gap)**

1.3 WHEN an email contains a Gmail attachment (Google Drive link) THEN the system does not track clicks on that attachment

1.4 WHEN an email contains a Google Docs link rendered as a `<div role="button">` element THEN the system does not rewrite the link for tracking

1.5 WHEN the rewriteLinks() function processes an email body THEN the system only rewrites `<a href>` anchor tags and ignores attachment elements

1.6 WHEN a recipient clicks on an untracked attachment link THEN the system does not log the click to the database

1.7 WHEN viewing the clicks table in the dashboard for an email with attachment clicks THEN the system shows zero clicks despite user interactions

**Issue #3: Outlook Recipient Views Not Recorded Reliably (Severity: Medium - Known Limitation)**

1.8 WHEN an Outlook recipient receives a tracked email THEN the system does not reliably record view events due to automatic image blocking

1.9 WHEN an Outlook recipient's client is configured to block external images by default THEN the system does not record a view until the user manually clicks "Download pictures"

1.10 WHEN Outlook loads images through Microsoft's proxy servers THEN the system may record incorrect IP addresses (Microsoft datacenter IPs instead of recipient IPs)

1.11 WHEN Outlook Safe Links pre-fetches URLs THEN the system may record false positive views before the recipient actually opens the email

### Expected Behavior (Correct)

**Issue #1: Sender Email Display**

2.1 WHEN viewing an email in the dashboard THEN the system SHALL display the sender email address in the email detail header

2.2 WHEN a user has multiple email accounts THEN the system SHALL show which specific account sent the tracked email

**Issue #2: Attachment Click Tracking**

2.3 WHEN an email contains a Gmail attachment (Google Drive link) THEN the system SHALL track clicks on that attachment

2.4 WHEN an email contains a Google Docs link rendered as a `<div role="button">` element THEN the system SHALL rewrite the link target for tracking

2.5 WHEN the rewriteLinks() function processes an email body THEN the system SHALL identify and rewrite both anchor tags and attachment button elements

2.6 WHEN a recipient clicks on a tracked attachment link THEN the system SHALL log the click with URL, timestamp, user agent, browser, OS, and device information

2.7 WHEN viewing the clicks table in the dashboard for an email with attachment clicks THEN the system SHALL display the attachment clicks with accurate data

**Issue #3: Outlook View Tracking Documentation**

2.8 WHEN an Outlook recipient receives a tracked email and manually enables image loading THEN the system SHALL record the view event

2.9 WHEN documentation is provided to users THEN the system SHALL clearly communicate that Outlook view tracking has known limitations due to Microsoft's privacy features

2.10 WHEN an Outlook recipient clicks a link in a tracked email THEN the system SHALL record the click event reliably (clicks work, views are limited)

2.11 WHEN the system architecture is reviewed for Outlook compatibility THEN Microsoft Graph API integration SHALL be identified as an alternative approach requiring separate approval and implementation

### Unchanged Behavior (Regression Prevention)

**Issue #1: Dashboard Preservation**

3.1 WHEN viewing an email in the dashboard THEN the system SHALL CONTINUE TO display the recipient email address

3.2 WHEN viewing an email in the dashboard THEN the system SHALL CONTINUE TO display the subject, timestamp, views count, unique IPs count, clicks count, and last view time

3.3 WHEN viewing an email in the dashboard THEN the system SHALL CONTINUE TO display all existing tables (views table, clicks table, recipients breakdown) with correct data

3.4 WHEN viewing the email list THEN the system SHALL CONTINUE TO display all emails with correct recipient information

3.5 WHEN the Email type is passed to EmailDetail component THEN the system SHALL CONTINUE TO include the sender field with correct data from the database

**Issue #2: Link Tracking Preservation**

3.6 WHEN an email contains normal website links in `<a href>` tags THEN the system SHALL CONTINUE TO track clicks correctly

3.7 WHEN a tracked link is clicked THEN the system SHALL CONTINUE TO redirect to the original URL immediately after logging

3.8 WHEN the click tracking API receives a request THEN the system SHALL CONTINUE TO validate the email ID and URL format

3.9 WHEN click rate limiting is triggered THEN the system SHALL CONTINUE TO prevent database flooding

3.10 WHEN the dashboard displays clicks THEN the system SHALL CONTINUE TO show browser, device, timestamp, and URL hostname for all clicks

3.11 WHEN the rewriteLinks() function processes links THEN the system SHALL CONTINUE TO skip mailto links, anchor links, already-rewritten links, and the tracking pixel

3.12 WHEN an email is sent THEN the system SHALL CONTINUE TO insert the tracking pixel correctly

3.13 WHEN a recipient opens an email THEN the system SHALL CONTINUE TO record views with IP address and user agent data

**Issue #3: View Tracking Preservation**

3.14 WHEN a Gmail recipient receives a tracked email THEN the system SHALL CONTINUE TO record views reliably

3.15 WHEN a non-Outlook email client receives a tracked email THEN the system SHALL CONTINUE TO record views with accurate IP addresses

3.16 WHEN the tracking pixel endpoint receives a request THEN the system SHALL CONTINUE TO log views with IP address, user agent, browser, OS, device, and geolocation data

3.17 WHEN sender self-open suppression is active THEN the system SHALL CONTINUE TO prevent recording views from the sender's own IP within 60 seconds of sending

3.18 WHEN rate limiting is triggered for view tracking THEN the system SHALL CONTINUE TO prevent abuse and database flooding

3.19 WHEN any email client clicks a tracked link THEN the system SHALL CONTINUE TO record the click regardless of view tracking limitations

---

## Bug Condition Methodology

### Issue #1: Missing Sender Display

**Bug Condition Function:**
```pascal
FUNCTION isBugCondition(X)
  INPUT: X of type DashboardEmailView
  OUTPUT: boolean
  
  // Returns true when viewing email detail in dashboard
  RETURN X.component = "EmailDetail" AND X.email.sender EXISTS IN DATABASE
END FUNCTION
```

**Property Specification:**
```pascal
// Property: Fix Checking - Sender Email Display
FOR ALL X WHERE isBugCondition(X) DO
  renderedHTML ← EmailDetail'(X.email, X.ipGroups, X.onClose)
  ASSERT renderedHTML CONTAINS X.email.sender
  ASSERT renderedHTML DISPLAYS sender IN header section
END FOR
```

**Preservation Goal:**
```pascal
// Property: Preservation Checking
FOR ALL X WHERE NOT isBugCondition(X) DO
  // All other dashboard displays (email list, stats, charts)
  ASSERT EmailDetail(X) = EmailDetail'(X)
  ASSERT ALL existing UI elements remain unchanged
END FOR
```

---

### Issue #2: Attachment Click Tracking Gap

**Bug Condition Function:**
```pascal
FUNCTION isBugCondition(X)
  INPUT: X of type EmailBodyElement
  OUTPUT: boolean
  
  // Returns true for attachment/button elements with link data
  RETURN (X.tagName = "DIV" AND X.role = "button" AND 
          (X.hasAttribute("data-url") OR X.hasAttribute("href") OR
           X.querySelector("a[href]") IS NOT NULL))
         OR (X.tagName = "A" AND X.hasAttribute("href"))
END FUNCTION
```

**Property Specification:**
```pascal
// Property: Fix Checking - Attachment Click Tracking
FOR ALL X WHERE isBugCondition(X) DO
  rewriteLinks'(emailBody, emailId)
  
  IF X represents attachment OR document link THEN
    ASSERT X contains tracking redirect URL
    ASSERT tracking URL = "${host}/api/track/click/${emailId}?url=${originalUrl}"
    
    // After click occurs
    WHEN recipient clicks X DO
      ASSERT ClickLog created IN database
      ASSERT ClickLog.url = originalUrl
      ASSERT ClickLog.emailId = emailId
      ASSERT recipient redirected TO originalUrl
    END WHEN
  END IF
END FOR
```

**Preservation Goal:**
```pascal
// Property: Preservation Checking
FOR ALL X WHERE isBugCondition(X) AND X.tagName = "A" DO
  // Normal anchor tags continue working as before
  ASSERT rewriteLinks(X, emailId) = rewriteLinks'(X, emailId)
  ASSERT click tracking works identically
  ASSERT redirect behavior unchanged
END FOR

// All non-link elements remain untouched
FOR ALL Y WHERE NOT isBugCondition(Y) DO
  ASSERT rewriteLinks'(Y, emailId) = rewriteLinks(Y, emailId)
END FOR
```

---

### Issue #3: Outlook View Tracking Limitation

**Bug Condition Function:**
```pascal
FUNCTION isBugCondition(X)
  INPUT: X of type EmailRecipient
  OUTPUT: boolean
  
  // Returns true when recipient uses Microsoft Outlook
  RETURN X.emailClient = "Outlook" OR 
         X.emailClient = "Outlook.com" OR
         X.userAgent CONTAINS "Outlook" OR
         X.ipAddress IN MicrosoftProxyIpRanges
END FUNCTION
```

**Property Specification:**
```pascal
// Property: Fix Checking - Documentation and Click Reliability
FOR ALL X WHERE isBugCondition(X) DO
  // Views may be unreliable, but clicks must work
  WHEN X clicks tracked link DO
    ASSERT ClickLog created IN database
    ASSERT ClickLog.url = originalUrl
    ASSERT redirect successful
  END WHEN
  
  // Documentation must exist
  ASSERT documentation EXISTS
  ASSERT documentation EXPLAINS Outlook limitations
  ASSERT documentation MENTIONS image blocking
  ASSERT documentation MENTIONS proxy loading
  ASSERT documentation MENTIONS Safe Links
  ASSERT documentation SUGGESTS Microsoft Graph API as alternative
END FOR
```

**Preservation Goal:**
```pascal
// Property: Preservation Checking
FOR ALL X WHERE NOT isBugCondition(X) DO
  // Non-Outlook clients continue working perfectly
  ASSERT view tracking works reliably
  ASSERT IP address accuracy maintained
  ASSERT all tracking features unchanged
END FOR

// Click tracking works for ALL clients including Outlook
FOR ALL X DO
  ASSERT click tracking functionality preserved
END FOR
```

---

## Protected Implementation Areas

The following system components MUST remain unchanged unless absolutely required for the fix:

1. **Gmail Send Interception Logic** (`content.ts`: `hookSendButton`, `injectPixelBeforeSend`)
   - Hook installation and event capture
   - Recipient snapshot timing
   - Send button click interception

2. **Tracking Pixel URL Formats** (`lib/api.ts`: `getPixelUrl`)
   - Pixel URL structure
   - Email ID encoding
   - `.gif` extension handling

3. **Database Schema Relationships** (`schema.prisma`)
   - Email ↔ User relationship
   - ViewLog ↔ Email relationship
   - ClickLog ↔ Email relationship
   - Session ↔ User relationship
   - Foreign key constraints and cascades

4. **Authentication and Session Handling** (`lib/auth/session.ts`, API route middleware)
   - Session token validation
   - User isolation logic
   - API token authentication

5. **Environment Variables** (`.env` files)
   - `DATABASE_URL`
   - `CLOUDFLARE_TUNNEL_URL`
   - `COLLECT_IP` flag behavior

6. **Existing Dashboard Features** (all current visualizations)
   - Email list table
   - Stats summary cards
   - View charts and time range toggles
   - Recipient IP groups
   - Existing views/clicks tables

---

## Implementation Constraints

### Pre-Implementation Requirements

1. **Create Complete Backup**
   - Commit all current working code to git
   - Tag the commit as `pre-bugfix-backup`
   - Document current HEAD commit hash

### Change Methodology

2. **Incremental Changes Only**
   - Implement one issue at a time
   - Issue #1 must be completed and verified before starting Issue #2
   - Issue #2 must be completed and verified before starting Issue #3
   - Each change must be isolated and reversible

3. **No Rewrites of Working Functions**
   - Add new logic, don't replace existing logic
   - Extend functions with minimal modifications
   - Preserve existing code paths

4. **Approval Gates**
   - Present implementation plan before coding
   - Wait for explicit approval before making changes
   - Present each completed change for verification

### Regression Testing

5. **Test Suite (Must Pass Before AND After Each Change)**

   **TEST 1: Email Registration**
   - Compose email in Gmail
   - Click Send
   - Verify: Email appears in database with correct subject, recipient, sender

   **TEST 2: View Tracking**
   - Open tracked email in Gmail
   - Verify: View is recorded in database
   - Verify: IP address, user agent, timestamp captured

   **TEST 3: Link Click Tracking**
   - Click normal website link in tracked email
   - Verify: Click is logged in database
   - Verify: Original URL opens correctly
   - Verify: No redirect delay perceived

   **TEST 4: Dashboard Display**
   - Open dashboard
   - View email details
   - Verify: Subject, recipient, views, clicks, IP groups visible
   - Verify: All counts accurate

   **TEST 5: Database Integrity**
   - Query database for Email record
   - Verify: Relationships to ViewLog and ClickLog intact
   - Verify: User isolation enforced

   **TEST 6: Authentication**
   - Log out and log in
   - Verify: Session persists correctly
   - Verify: User sees only their own emails

6. **Failure Response Protocol**
   - If ANY test fails: STOP immediately
   - Revert the change using git
   - Restore working behavior
   - Re-run all tests to confirm restoration
   - Do not continue until 100% working state restored
   - Analyze failure root cause before attempting alternative approach

---

## Success Criteria

### Issue #1: Sender Email Display
- **Fixed:** Sender email visible in dashboard email detail header
- **Preserved:** All existing dashboard UI elements remain functional and unchanged
- **Verified:** Regression test suite passes

### Issue #2: Attachment Click Tracking
- **Fixed:** Clicks on Gmail attachments and Google Docs links are tracked
- **Fixed:** Click counts and details appear in dashboard clicks table
- **Preserved:** Normal anchor tag click tracking continues working identically
- **Preserved:** View tracking, pixel insertion, and send interception unchanged
- **Verified:** Regression test suite passes

### Issue #3: Outlook View Tracking
- **Documented:** Known limitations clearly explained in user-facing documentation or README
- **Documented:** Microsoft Graph API mentioned as potential alternative approach
- **Preserved:** Click tracking works for Outlook recipients
- **Preserved:** View tracking works reliably for non-Outlook clients
- **Verified:** Regression test suite passes

---

## Key File References

**Dashboard UI:**
- `apps/web/src/components/email-detail.tsx` (EmailDetail component - Issue #1)

**Link Rewriting:**
- `apps/extension/content.ts` (rewriteLinks function - Issue #2)
- `apps/extension/lib/gmail.ts` (DOM selectors)

**Click Tracking API:**
- `apps/web/src/app/api/track/click/[id]/route.ts` (click logging endpoint - Issue #2)

**View Tracking API:**
- `apps/web/src/app/api/track/[id]/route.ts` (pixel tracking endpoint - Issue #3)

**Data Models:**
- `apps/web/prisma/schema.prisma` (database schema - all issues)
- `apps/web/src/lib/types.ts` (TypeScript types - all issues)

---

## Notes

- **Issue #1** is purely cosmetic and UI-only; no backend or tracking logic changes required
- **Issue #2** requires coordinated changes in both extension (link rewriting) and API (click tracking remains unchanged structurally)
- **Issue #3** is primarily documentation; no code changes required unless Microsoft Graph API integration is explicitly approved by user
- All three issues can be addressed independently without interdependencies
- The sender field already exists in the database schema and is populated correctly by the extension
