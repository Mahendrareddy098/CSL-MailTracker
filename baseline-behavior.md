# Baseline Behavior Documentation

## Document Purpose
This document establishes the baseline behavior of the Magio Gmail email tracking system BEFORE any bugfix changes are applied. This serves as the reference for regression testing to ensure all existing functionality continues working after each fix.

**Documentation Date:** 2024
**Working Version Confirmed:** User has confirmed all 6 regression tests pass in current code

---

## Database Schema (Current Working Version)

### Email Table
- **Fields:**
  - `id` (String, PK, CUID)
  - `userId` (String, FK to User)
  - `subject` (String)
  - `recipient` (String)
  - `sender` (String) ← **Field exists and is populated**
  - `senderIp` (String, nullable)
  - `createdAt` (DateTime)
- **Relationships:**
  - One-to-Many: Email → ViewLog (cascade delete)
  - One-to-Many: Email → ClickLog (cascade delete)
  - Many-to-One: Email → User (cascade delete)

### ViewLog Table
- **Fields:**
  - `id` (String, PK, CUID)
  - `emailId` (String, FK to Email)
  - `viewedAt` (DateTime)
  - `ipAddress` (String, nullable)
  - `userAgent` (String, nullable)
  - `city`, `region`, `country` (String, nullable)
  - `browser`, `os`, `device` (String, nullable)
- **Relationships:**
  - Many-to-One: ViewLog → Email (cascade delete)

### ClickLog Table
- **Fields:**
  - `id` (String, PK, CUID)
  - `emailId` (String, FK to Email)
  - `clickedAt` (DateTime)
  - `url` (String)
  - `ipAddress` (String, nullable)
  - `userAgent` (String, nullable)
  - `browser`, `os`, `device` (String, nullable)
- **Relationships:**
  - Many-to-One: ClickLog → Email (cascade delete)

---

## Component 1: Dashboard UI (email-detail.tsx)

### Current Email Detail Header Display
**File:** `apps/web/src/components/email-detail.tsx` (Lines ~230-235)

**What IS Currently Displayed:**
- Email subject (bold, truncated)
- Recipient line: "To / Cc / Bcc: {email.recipient} · {formatted date}"
- Email ID (monospace font with copy button)
- 4 stat cards: Views count, Unique IPs count, Clicks count, Last View time

**What IS NOT Currently Displayed:**
- **Sender email address** ← Issue #1 bug

**Current Header Code Structure:**
```tsx
<div className="flex-1 min-w-0 pr-4">
  <h2 className="text-sm font-bold text-foreground truncate">{email.subject}</h2>
  <p className="text-xs text-muted-foreground mt-1">
    To / Cc / Bcc: {email.recipient} · {format date}
  </p>
  <div className="flex items-center gap-1 mt-1.5">
    <span className="text-[10px] text-muted-foreground font-mono">{email.id}</span>
    <CopyButton text={email.id} />
  </div>
</div>
```

### Dashboard Tables and Sections (All Working)
1. **Email Chart**: Hourly/Daily/Monthly view distribution (TimeRangeToggle with BarChart)
2. **Recipients Breakdown**: Unique IPs with view counts, browser/OS/device info
3. **Clicks Table**: 
   - Summary by URL with click counts
   - Full click log with URL hostname, browser, device, timestamp
   - Title: "Link & Attachment Clicks"
4. **Views Table**: All views with IP, browser, OS, device, timestamp

### Styling Patterns (Preserve)
- Text sizes: `text-xs`, `text-[11px]`, `text-[12px]`
- Colors: `text-foreground`, `text-muted-foreground`, `text-primary`
- Spacing: `mt-1`, `gap-1.5`, `px-3`, `py-2`
- Font styles: `font-bold`, `font-semibold`, `font-mono`

---

## Component 2: Link Rewriting (content.ts)

### Current rewriteLinks() Function
**File:** `apps/extension/content.ts` (Lines ~84-100)

**Current Behavior:**
```typescript
function rewriteLinks(body: Element, emailId: string) {
  const { host } = getApiConfigSync();
  const links = body.querySelectorAll<HTMLAnchorElement>('a[href]');
  for (const link of Array.from(links)) {
    const original = link.getAttribute('href') || '';
    // Skip mailto, anchors, already-rewritten links, and the pixel
    if (!original || original.startsWith('mailto:') || original.startsWith('#')) continue;
    if (original.includes('/api/track/click/')) continue;
    try {
      new URL(original); // validate absolute URL
      link.setAttribute('href', 
        `${host}/api/track/click/${emailId}?url=${encodeURIComponent(original)}`
      );
    } catch {
      // Relative/invalid URL — leave unchanged
    }
  }
}
```

**What IS Currently Tracked:**
- Standard anchor tags: `<a href="https://example.com">Link</a>`
- Absolute URLs only
- Excludes: mailto links, anchor links (#), already-rewritten links, tracking pixel

**What IS NOT Currently Tracked:**
- Gmail attachment elements: `<div role="button" data-tooltip="Drive">` ← Issue #2 bug
- Document preview divs: `<div class="aQy">`
- Attachment spans: `<span class="aV3">`
- Document links: `<a data-action="open">`

### Send Interception Flow (Working)
1. `hookSendButton()` attaches click listener with capture phase
2. Snapshots recipient BEFORE Gmail mutates DOM
3. Calls `injectPixelBeforeSend(composeWindow, recipientSnapshot)`
4. Calls `registerEmail(subject, recipient, sender)` API
5. Calls `rewriteLinks(body, emailId)` to transform links
6. Inserts tracking pixel: `<img src="{host}/api/track/{id}.gif" width="1" height="1" />`
7. Allows send to proceed

---

## Component 3: View Tracking API (route.ts)

### Tracking Pixel Endpoint
**File:** `apps/web/src/app/api/track/[id]/route.ts`

**Current Behavior:**
- Returns 1x1 transparent GIF (always returns pixel, even on errors)
- Rate limiting: 20 views per 60 seconds per email
- Sender self-open suppression: Blocks views from sender's IP within 60s of sending
- IP address collection: Controlled by `COLLECT_IP` env var (default: true)
- Logs to database: `dbConnector.logEmailView(emailId, { ipAddress, userAgent, browser, os, device, city, region, country })`

**Rate Limit Logic:**
```typescript
const RATE_LIMIT_WINDOW_MS = 60_000;
const RATE_LIMIT_MAX = 20;
// In-memory Map: emailId → { count, windowStart }
```

**IP Normalization:**
- Handles IPv4 and IPv6
- Strips `::ffff:` prefix
- Detects local/private IPs (127.x, 10.x, 192.168.x, 172.16-31.x)

**Current Issues (Known):**
- No Outlook-specific detection ← Issue #3
- No special handling for Microsoft proxy IPs ← Issue #3
- No UI communication of Outlook limitations ← Issue #3

---

## Component 4: Click Tracking API (route.ts)

### Click Redirect Endpoint
**File:** `apps/web/src/app/api/track/click/[id]/route.ts`

**Current Behavior:**
- Validates email ID exists in database
- Immediately redirects to original URL (302 redirect)
- Logs click in background (fire-and-forget, doesn't block redirect)
- Rate limiting: 30 clicks per 60 seconds per email
- URL validation: Only allows http:// and https:// protocols
- Falls back to '/' if email not found or URL invalid

**Click Log Fields:**
- `url` (original URL before rewrite)
- `ipAddress` (from x-forwarded-for or x-real-ip headers)
- `userAgent`
- `browser`, `os`, `device` (parsed from user agent)
- `clickedAt` (timestamp)

**Rate Limit Logic:**
```typescript
const CLICK_WINDOW_MS = 60_000;
const CLICK_MAX = 30;
// In-memory Map: emailId → { count, windowStart }
```

---

## Component 5: Authentication & User Isolation

### Session Handling
**File:** `apps/web/src/lib/auth/session.ts`

**Current Behavior:**
- Session tokens stored in `Session` table
- Each email linked to `userId` via foreign key
- API endpoints query emails filtered by authenticated user's ID
- Cascade delete: User deleted → Sessions deleted, Emails deleted → Views/Clicks deleted

**Expected Preservation:**
- Different users cannot see each other's emails
- Session expiration enforced
- API token authentication works for extension

---

## 6 Mandatory Regression Tests (Baseline Checklist)

### TEST 1: Send Gmail Email → Email Registers in Database
**Current Working Behavior:**
- Compose email in Gmail
- Extension intercepts send button click
- API POST to `/api/register` creates Email record
- Database Email table contains:
  - Correct subject
  - Correct recipient
  - Correct sender (populated)
  - User ID matches authenticated user
  - Tracking pixel URL generated
  - `createdAt` timestamp set

**Verification SQL:**
```sql
SELECT id, subject, recipient, sender, userId, createdAt 
FROM Email 
WHERE subject = '[test subject]' 
ORDER BY createdAt DESC 
LIMIT 1;
```

**Expected Result:** 1 row with all fields populated correctly

---

### TEST 2: Open Email in Gmail → View is Recorded
**Current Working Behavior:**
- Recipient opens tracked email
- Tracking pixel loads: `GET /api/track/{emailId}.gif`
- API creates ViewLog entry
- Database ViewLog table contains:
  - emailId matches Email.id
  - ipAddress captured (unless COLLECT_IP=false)
  - userAgent captured
  - browser, os, device parsed
  - viewedAt timestamp set
  - Geolocation fields populated (city, region, country)

**Verification SQL:**
```sql
SELECT v.id, v.emailId, v.ipAddress, v.userAgent, v.browser, v.os, v.device, v.viewedAt 
FROM ViewLog v 
WHERE v.emailId = '[email_id]' 
ORDER BY v.viewedAt DESC;
```

**Expected Result:** 1+ rows with IP, user agent, timestamp

**Edge Cases Working:**
- Sender self-open suppression (view NOT logged if sender opens within 60s)
- Rate limiting (view NOT logged if 20+ views in 60s)

---

### TEST 3: Click Normal Website Link → Click Recorded, Original URL Opens
**Current Working Behavior:**
- Email contains rewritten link: `https://cloudflare-tunnel/api/track/click/{emailId}?url=https%3A%2F%2Fexample.com`
- Recipient clicks link
- API logs click to ClickLog
- API immediately redirects (302) to `https://example.com`
- No perceived delay (redirect happens first, logging is background)

**Verification SQL:**
```sql
SELECT c.id, c.emailId, c.url, c.ipAddress, c.userAgent, c.browser, c.device, c.clickedAt 
FROM ClickLog c 
WHERE c.emailId = '[email_id]' 
ORDER BY c.clickedAt DESC;
```

**Expected Result:** 1 row with:
- `url` = original URL (https://example.com)
- IP address captured
- Browser/OS/device parsed
- Timestamp set

**Edge Cases Working:**
- Rate limiting (click NOT logged if 30+ clicks in 60s)
- Invalid URLs redirect to '/'
- mailto links not rewritten (preserved)
- Anchor links (#section) not rewritten (preserved)

---

### TEST 4: Check Dashboard → Email, Views, Clicks Visible and Accurate
**Current Working Behavior:**
- User logs into dashboard at `https://localhost:3000` (or deployed URL)
- Email list displays all tracked emails
- Click email to view detail panel
- Detail panel shows:
  - ✅ Subject line (bold)
  - ✅ Recipient: "To / Cc / Bcc: recipient@example.com"
  - ❌ Sender: NOT DISPLAYED (Issue #1 bug)
  - ✅ Date/time
  - ✅ Email ID (with copy button)
  - ✅ 4 stat cards: Views count, Unique IPs count, Clicks count, Last View time
  - ✅ Hourly/Daily/Monthly chart
  - ✅ Recipients breakdown (unique IPs with view counts)
  - ✅ Clicks table (URL summary + full log)
  - ✅ Views table (all views with IP/browser/device/time)

**Dashboard Components Working:**
- TimeRangeToggle switches between 24h/7d/30d
- BarChart displays view distribution
- Tables show correct data
- Responsive layout
- Copy button copies email ID
- Close button returns to email list

---

### TEST 5: Verify Database → Email and View Relationships Intact
**Current Working Behavior:**
- Foreign key constraints enforced
- Cascade deletes work correctly

**Verification SQL:**
```sql
-- Check Email → User relationship
SELECT e.id, e.userId, u.username 
FROM Email e 
JOIN User u ON e.userId = u.id 
WHERE e.id = '[email_id]';

-- Check Email → ViewLog relationship
SELECT e.id, e.subject, COUNT(v.id) as view_count 
FROM Email e 
LEFT JOIN ViewLog v ON e.id = v.emailId 
WHERE e.id = '[email_id]' 
GROUP BY e.id, e.subject;

-- Check Email → ClickLog relationship
SELECT e.id, e.subject, COUNT(c.id) as click_count 
FROM Email e 
LEFT JOIN ClickLog c ON e.id = c.emailId 
WHERE e.id = '[email_id]' 
GROUP BY e.id, e.subject;
```

**Expected Results:**
- Email.userId matches User.id
- ViewLog.emailId matches Email.id
- ClickLog.emailId matches Email.id
- Counts match dashboard display

**Cascade Delete Testing:**
```sql
-- Delete email (should cascade delete views and clicks)
DELETE FROM Email WHERE id = '[test_email_id]';

-- Verify cascades
SELECT COUNT(*) FROM ViewLog WHERE emailId = '[test_email_id]'; -- Should be 0
SELECT COUNT(*) FROM ClickLog WHERE emailId = '[test_email_id]'; -- Should be 0
```

---

### TEST 6: Verify Auth → User Isolation Remains Unchanged
**Current Working Behavior:**
- User A cannot see User B's emails
- Session tokens properly validated
- API endpoints filter by authenticated user ID

**Manual Test Steps:**
1. Log in as User A
2. Send tracked email (Email #1)
3. View dashboard → Email #1 visible
4. Log out
5. Log in as User B
6. Send tracked email (Email #2)
7. View dashboard → Only Email #2 visible (Email #1 NOT visible)
8. Log out
9. Log in as User A
10. View dashboard → Only Email #1 visible (Email #2 NOT visible)

**Expected Result:** Complete user isolation - no data leakage between users

---

## Known Limitations (Current)

### Issue #1: Missing Sender Display
- Dashboard does NOT show sender email
- Database HAS sender field populated
- API returns sender in Email object
- Component receives sender in props
- JSX does NOT render sender ← Pure UI gap

### Issue #2: Attachment Click Tracking Gap
- `rewriteLinks()` only queries for `a[href]` anchor tags
- Gmail attachments rendered as `<div role="button">` NOT tracked
- Google Drive links NOT tracked
- Document preview buttons NOT tracked
- Standard website links work correctly ← Partial functionality

### Issue #3: Outlook View Tracking Issues
- No detection of Outlook/Hotmail recipients
- No special rate limiting for Microsoft proxy servers
- No UI indicator warning users about limitations
- No documentation explaining Outlook behavior
- Click tracking works for Outlook (only views affected) ← Partial functionality

---

## Protected Areas (DO NOT CHANGE)

### Critical Preservation Requirements
1. **Gmail Send Interception:** `hookSendButton()`, `injectPixelBeforeSend()` logic
2. **Tracking Pixel URL Format:** `.gif` extension, email ID encoding
3. **Database Schema:** Foreign keys, cascade deletes, field types
4. **Authentication:** Session validation, user isolation
5. **Environment Variables:** DATABASE_URL, CLOUDFLARE_TUNNEL_URL, COLLECT_IP
6. **Existing Dashboard Features:** All charts, tables, stat cards
7. **Standard Link Tracking:** `<a href>` rewriting must continue working identically

### Files That Must Continue Working
- `apps/extension/lib/gmail.ts` (DOM selectors)
- `apps/extension/lib/api.ts` (API calls)
- `apps/extension/lib/storage.ts` (settings)
- `apps/web/src/lib/db/connector.ts` (database queries)
- `apps/web/src/lib/tracking/view-details.ts` (user agent parsing)
- `apps/web/src/lib/types.ts` (TypeScript types)

---

## Verification Commands

### Database Inspection
```bash
# Connect to PostgreSQL
psql $DATABASE_URL

# Check email with all relationships
SELECT 
  e.id, e.subject, e.recipient, e.sender, e.createdAt,
  COUNT(DISTINCT v.id) as views,
  COUNT(DISTINCT c.id) as clicks
FROM Email e
LEFT JOIN ViewLog v ON e.id = v.emailId
LEFT JOIN ClickLog c ON e.id = c.emailId
GROUP BY e.id
ORDER BY e.createdAt DESC
LIMIT 10;
```

### Extension Build
```bash
cd apps/extension
pnpm run build
# Output: build/chrome-mv3-dev/
```

### Web App Run
```bash
cd apps/web
npm run dev
# Access: http://localhost:3000
```

---

## Next Steps

After documenting this baseline:
1. **Task 1 Complete:** Backup created with git tag `pre-bugfix-backup`
2. **Task 2 (Current):** Baseline behavior documented
3. **Task 3+:** Begin Issue #1 exploration tests (sender display)

**CRITICAL SAFETY RULE:** If ANY regression test fails after a change, immediately revert using git and restore working state before continuing.

---

## Document Maintenance

This document should be updated if:
- Current working behavior is found to be inaccurate
- New baseline tests are added
- Database schema changes in working code
- API endpoints change in working code

**Last Verified:** Current session (user confirmed all 6 tests pass)
