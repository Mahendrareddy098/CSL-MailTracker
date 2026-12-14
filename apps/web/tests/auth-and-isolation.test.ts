import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import { after, describe, it } from 'node:test';

import { prisma } from '../src/lib/db/client';
import { dbConnector } from '../src/lib/db/connector';
import {
  checkTrackingEligibility,
  listGlobalOptOutRecords,
  setPreferenceStatus,
} from '../src/lib/tracking/preferences';

const TEST_BASE_URL = process.env.TEST_BASE_URL || 'http://localhost:3000';
const REQUIRE_HTTP_TESTS = process.env.TEST_HTTP === '1';

const createdUserIds: string[] = [];
const createdSessionTokens: string[] = [];
const createdDocIds: string[] = [];
const createdDocPaths: string[] = [];
const createdOptOutEmails: string[] = [];
const createdPrefEmails: string[] = [];

async function isHttpServerReachable(): Promise<boolean> {
  try {
    const res = await fetch(`${TEST_BASE_URL}/login`, { redirect: 'manual' });
    return res.status >= 200 && res.status < 500;
  } catch {
    return false;
  }
}

async function createTestUserWithSession(label: string) {
  const nonce = crypto.randomBytes(6).toString('hex');
  const email = `sec-test-${label}-${nonce}@example.com`;
  const user = await prisma.user.create({
    data: {
      username: email,
      email,
      name: `Test User ${label}`,
      googleSub: `google-sub-${label}-${nonce}`,
      passwordHash: crypto.randomBytes(32).toString('hex'),
      apiToken: crypto.randomBytes(24).toString('hex'),
    },
  });
  createdUserIds.push(user.id);

  const sessionToken = crypto.randomBytes(32).toString('hex');
  await dbConnector.createSession({
    token: sessionToken,
    userId: user.id,
    expiresAt: new Date(Date.now() + 60 * 60 * 1000),
  });
  createdSessionTokens.push(sessionToken);

  return { user, sessionToken };
}

after(async () => {
  if (createdSessionTokens.length > 0) {
    await prisma.session.deleteMany({
      where: { token: { in: createdSessionTokens } },
    });
  }
  if (createdOptOutEmails.length > 0) {
    await prisma.globalTrackingOptOut.deleteMany({
      where: { email: { in: createdOptOutEmails } },
    });
  }
  if (createdPrefEmails.length > 0) {
    await prisma.trackingPreferenceToken.deleteMany({
      where: { email: { in: createdPrefEmails } },
    });
  }
  for (const filePath of createdDocPaths) {
    await fs.unlink(filePath).catch(() => {});
  }
  if (createdDocIds.length > 0) {
    await prisma.document.deleteMany({
      where: { id: { in: createdDocIds } },
    });
  }
  if (createdUserIds.length > 0) {
    await prisma.user.deleteMany({
      where: { id: { in: createdUserIds } },
    });
  }
});

describe('Authentication & Multi-User Data Isolation', () => {
  it('DB repository isolates emails, documents, and opt-out history per userId while keeping global opt-out enforcement', async () => {
    const accountA = await createTestUserWithSession('repo-a');
    const accountB = await createTestUserWithSession('repo-b');

    const recipientA = `rec-a-${crypto.randomBytes(4).toString('hex')}@example.com`;
    const recipientB = `rec-b-${crypto.randomBytes(4).toString('hex')}@example.com`;
    createdOptOutEmails.push(recipientA, recipientB);

    const emailA = await dbConnector.createEmailWithRecipients({
      userId: accountA.user.id,
      subject: `Confidential A ${crypto.randomBytes(3).toString('hex')}`,
      recipient: recipientA,
      sender: accountA.user.email!,
      recipients: [{ address: recipientA, type: 'to', trackingStatus: 'TRACKED' }],
    });

    const emailB = await dbConnector.createEmailWithRecipients({
      userId: accountB.user.id,
      subject: `Confidential B ${crypto.randomBytes(3).toString('hex')}`,
      recipient: recipientB,
      sender: accountB.user.email!,
      recipients: [{ address: recipientB, type: 'to', trackingStatus: 'TRACKED' }],
    });

    const listA = await dbConnector.getAllEmails(accountA.user.id);
    const listB = await dbConnector.getAllEmails(accountB.user.id);
    assert.ok(listA.some((e) => e.id === emailA.id));
    assert.ok(!listA.some((e) => e.id === emailB.id));
    assert.ok(listB.some((e) => e.id === emailB.id));
    assert.ok(!listB.some((e) => e.id === emailA.id));

    // Opt out both recipients globally; each user's audit history should only see their own recipient.
    await setPreferenceStatus(recipientA, 'OPT_OUT');
    await setPreferenceStatus(recipientB, 'OPT_OUT');

    // Global opt-out enforcement remains shared across CSL Eyes regardless of sender.
    const eligFromAnySender = await checkTrackingEligibility(recipientA);
    assert.equal(eligFromAnySender.trackingAllowed, false);
    assert.equal(eligFromAnySender.status, 'OPT_OUT');

    // Dashboard Opt-Out History is strictly scoped per authenticated userId.
    const auditA = await listGlobalOptOutRecords(accountA.user.id);
    const auditB = await listGlobalOptOutRecords(accountB.user.id);
    assert.deepEqual(
      auditA.records.map((r) => r.email),
      [recipientA],
    );
    assert.deepEqual(
      auditB.records.map((r) => r.email),
      [recipientB],
    );

    // Account B cannot attach Account A's document ID to Account B's email.
    const docIdA = `doc_${crypto.randomBytes(6).toString('hex')}`;
    createdDocIds.push(docIdA);
    await dbConnector.createDocument({
      id: docIdA,
      userId: accountA.user.id,
      filename: 'secret-a.pdf',
      contentType: 'application/pdf',
      sizeBytes: 128,
      storagePath: '/tmp/nonexistent-test-doc.pdf',
    });

    const crossLinks = await dbConnector.attachDocumentsAndCreateLinks({
      userId: accountB.user.id,
      emailId: emailB.id,
      documentIds: [docIdA],
      recipients: [],
    });
    assert.equal(crossLinks.length, 0);
  });

  it('HTTP security checks: unauthenticated redirects, 401/403 APIs, multi-account isolation, logout & expired session', async (t) => {
    const reachable = await isHttpServerReachable();
    if (!reachable) {
      if (REQUIRE_HTTP_TESTS) {
        assert.fail(`HTTP server not reachable at ${TEST_BASE_URL}`);
      }
      t.skip(`Skipping live HTTP checks (${TEST_BASE_URL} not running)`);
      return;
    }

    // 1. Unauthenticated requests to protected pages redirect to /login without leaking data.
    for (const pagePath of ['/', '/overview', '/emails', '/preferences', '/settings']) {
      const res = await fetch(`${TEST_BASE_URL}${pagePath}`, { redirect: 'manual' });
      assert.equal(
        res.status,
        307,
        `Expected 307 redirect for unauthenticated GET ${pagePath}, got ${res.status}`,
      );
      const location = res.headers.get('location') || '';
      assert.ok(
        location.includes('/login'),
        `Expected redirect Location to include /login for ${pagePath}, got ${location}`,
      );
    }

    const loginRes = await fetch(`${TEST_BASE_URL}/login`, { redirect: 'manual' });
    assert.equal(loginRes.status, 200);
    const loginHtml = await loginRes.text();
    assert.ok(loginHtml.includes('Continue with Google'));

    // 2. Unauthenticated requests to all private APIs must return 401.
    const unauthApiCalls: Array<{ method: string; path: string; body?: unknown }> = [
      { method: 'GET', path: '/api/auth/me' },
      { method: 'GET', path: '/api/auth/dashboard-link' },
      { method: 'GET', path: '/api/emails' },
      { method: 'POST', path: '/api/emails', body: { subject: 'x', recipient: 'x@example.com', sender: 'y@example.com' } },
      { method: 'GET', path: '/api/emails/search?subject=test' },
      { method: 'GET', path: '/api/emails/status' },
      { method: 'GET', path: '/api/emails/events' },
      { method: 'DELETE', path: '/api/emails/nonexistent/views/latest' },
      { method: 'POST', path: '/api/emails/send', body: {} },
      { method: 'POST', path: '/api/documents', body: {} },
      { method: 'GET', path: '/api/settings/smtp' },
      { method: 'GET', path: '/api/tracking-preferences/records' },
      { method: 'POST', path: '/api/tracking-preferences/eligibility', body: { emails: ['test@example.com'] } },
    ];

    for (const call of unauthApiCalls) {
      const res = await fetch(`${TEST_BASE_URL}${call.path}`, {
        method: call.method,
        headers: call.body ? { 'Content-Type': 'application/json' } : undefined,
        body: call.body ? JSON.stringify(call.body) : undefined,
      });
      assert.equal(
        res.status,
        401,
        `Expected 401 for unauthenticated ${call.method} ${call.path}, got ${res.status}`,
      );
    }

    // Also test a forged session cookie on /overview and private APIs.
    const forgedCookie = 'csl_mailsuite_session=forged-invalid-token-value';
    const forgedPage = await fetch(`${TEST_BASE_URL}/overview`, {
      redirect: 'manual',
      headers: { Cookie: forgedCookie },
    });
    assert.equal(forgedPage.status, 307);
    assert.ok((forgedPage.headers.get('location') || '').includes('/login'));

    const forgedApi = await fetch(`${TEST_BASE_URL}/api/emails`, {
      headers: { Cookie: forgedCookie },
    });
    assert.equal(forgedApi.status, 401);

    // 3 & 4. Separate sessions for Account A and Account B have completely isolated dashboards and APIs.
    const accountA = await createTestUserWithSession('http-a');
    const accountB = await createTestUserWithSession('http-b');
    const cookieA = `csl_mailsuite_session=${accountA.sessionToken}`;
    const cookieB = `csl_mailsuite_session=${accountB.sessionToken}`;

    const secretSubjectA = `SecretAlpha_${crypto.randomBytes(5).toString('hex')}`;
    const secretSubjectB = `SecretBeta_${crypto.randomBytes(5).toString('hex')}`;
    const recA = `alpha-${crypto.randomBytes(4).toString('hex')}@example.com`;
    const recB = `beta-${crypto.randomBytes(4).toString('hex')}@example.com`;
    createdPrefEmails.push(recA, recB);

    const createARes = await fetch(`${TEST_BASE_URL}/api/emails`, {
      method: 'POST',
      headers: { Cookie: cookieA, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        subject: secretSubjectA,
        recipient: recA,
        sender: accountA.user.email,
      }),
    });
    assert.equal(createARes.status, 201);
    const createdA = await createARes.json();
    assert.ok(createdA.id);

    const createBRes = await fetch(`${TEST_BASE_URL}/api/emails`, {
      method: 'POST',
      headers: { Cookie: cookieB, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        subject: secretSubjectB,
        recipient: recB,
        sender: accountB.user.email,
      }),
    });
    assert.equal(createBRes.status, 201);
    const createdB = await createBRes.json();
    assert.ok(createdB.id);

    // Account A dashboard & API only show Account A's email.
    const overviewARes = await fetch(`${TEST_BASE_URL}/overview`, {
      redirect: 'manual',
      headers: { Cookie: cookieA },
    });
    assert.equal(overviewARes.status, 200);
    const overviewAHtml = await overviewARes.text();
    assert.ok(overviewAHtml.includes(accountA.user.username));
    assert.ok(!overviewAHtml.includes(secretSubjectB));

    const apiEmailsARes = await fetch(`${TEST_BASE_URL}/api/emails`, {
      headers: { Cookie: cookieA },
    });
    assert.equal(apiEmailsARes.status, 200);
    const apiEmailsA = (await apiEmailsARes.json()) as Array<{ id: string; subject: string }>;
    assert.ok(apiEmailsA.some((e) => e.id === createdA.id));
    assert.ok(!apiEmailsA.some((e) => e.id === createdB.id));

    const apiEmailsBRes = await fetch(`${TEST_BASE_URL}/api/emails`, {
      headers: { Cookie: cookieB },
    });
    assert.equal(apiEmailsBRes.status, 200);
    const apiEmailsB = (await apiEmailsBRes.json()) as Array<{ id: string; subject: string }>;
    assert.ok(apiEmailsB.some((e) => e.id === createdB.id));
    assert.ok(!apiEmailsB.some((e) => e.id === createdA.id));

    // Cross-account search yields null.
    const crossSearch = await fetch(
      `${TEST_BASE_URL}/api/emails/search?subject=${encodeURIComponent(secretSubjectA)}`,
      { headers: { Cookie: cookieB } },
    );
    assert.equal(crossSearch.status, 200);
    const crossSearchResult = await crossSearch.json();
    assert.equal(crossSearchResult, null);

    // Cross-account modification returns 403 Forbidden.
    const crossDeleteRes = await fetch(
      `${TEST_BASE_URL}/api/emails/${createdA.id}/views/latest`,
      { method: 'DELETE', headers: { Cookie: cookieB } },
    );
    assert.equal(crossDeleteRes.status, 403);

    // Forged Bearer token fails 401.
    const forgedBearerRes = await fetch(`${TEST_BASE_URL}/api/emails`, {
      headers: { Authorization: 'Bearer invalid_token_123' },
    });
    assert.equal(forgedBearerRes.status, 401);

    // 7. Existing tracking pixel continues working publicly without auth or leaking private dashboard data.
    const trackRes = await fetch(`${TEST_BASE_URL}/api/track/${createdA.id}.gif`, {
      headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/120.0.0.0' },
    });
    assert.equal(trackRes.status, 200);
    assert.equal(trackRes.headers.get('content-type'), 'image/gif');

    // Public tracking preferences page/API works with issued token without session auth.
    assert.ok(createdA.preferenceUrl, 'Expected preferenceUrl on single-recipient email');
    const prefToken = new URL(createdA.preferenceUrl).searchParams.get('token');
    assert.ok(prefToken);
    const prefApiRes = await fetch(
      `${TEST_BASE_URL}/api/tracking-preferences?token=${encodeURIComponent(prefToken!)}`,
    );
    assert.equal(prefApiRes.status, 200);

    // 5. Logout revokes session from DB and subsequent requests fail with 307 /login & 401.
    const logoutRes = await fetch(`${TEST_BASE_URL}/api/auth/logout`, {
      method: 'POST',
      headers: { Cookie: cookieA },
    });
    assert.equal(logoutRes.status, 200);

    const postLogoutOverview = await fetch(`${TEST_BASE_URL}/overview`, {
      redirect: 'manual',
      headers: { Cookie: cookieA },
    });
    assert.equal(postLogoutOverview.status, 307);
    assert.ok((postLogoutOverview.headers.get('location') || '').includes('/login'));

    const postLogoutApi = await fetch(`${TEST_BASE_URL}/api/emails`, {
      headers: { Cookie: cookieA },
    });
    assert.equal(postLogoutApi.status, 401);

    // 6. Expired session is rejected and purged.
    const expiredToken = crypto.randomBytes(32).toString('hex');
    await dbConnector.createSession({
      token: expiredToken,
      userId: accountB.user.id,
      expiresAt: new Date(Date.now() - 60_000),
    });
    createdSessionTokens.push(expiredToken);

    const expiredOverview = await fetch(`${TEST_BASE_URL}/overview`, {
      redirect: 'manual',
      headers: { Cookie: `csl_mailsuite_session=${expiredToken}` },
    });
    assert.equal(expiredOverview.status, 307);
    assert.ok((expiredOverview.headers.get('location') || '').includes('/login'));

    const expiredApi = await fetch(`${TEST_BASE_URL}/api/emails`, {
      headers: { Cookie: `csl_mailsuite_session=${expiredToken}` },
    });
    assert.equal(expiredApi.status, 401);
  });
});
