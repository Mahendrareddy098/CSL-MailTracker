import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { after, describe, it } from 'node:test';

import {
  PREF_CSRF_COOKIE_NAME,
  appendTrackingPreferenceFooter,
  buildTrackingPreferenceUrl,
  checkPreferenceRateLimit,
  checkTrackingEligibility,
  checkTrackingEligibilityBatch,
  createPreferenceToken,
  getPreferenceStatus,
  hashPreferenceToken,
  issuePrefCsrfPair,
  normalizeOptOutEmail,
  setPreferenceStatus,
  validatePreferenceToken,
  verifyPrefCsrfPair,
  type PreferenceStoreDeps,
  type StoredPreferenceRecord,
  type StoredPreferenceToken,
} from '../src/lib/tracking/preferences';
import {
  buildPersonalizedSmtpMail,
  rewriteHtmlLinksForRecipient,
} from '../src/lib/mail/smtp';
import {
  deliverPreparedGroupSend,
  prepareGroupSend,
  type StoredGroupEmail,
} from '../src/lib/mail/group-send';
import { hasOptOutRecipient, isEmailFullyOptedOut } from '../src/hooks/use-dashboard';
import { prisma } from '../src/lib/db/client';
import { dbConnector } from '../src/lib/db/connector';

function createMemoryPreferenceStore() {
  const optOuts = new Map<string, StoredPreferenceRecord>();
  const tokens = new Map<string, StoredPreferenceToken>();
  let seq = 1;

  const deps: PreferenceStoreDeps = {
    findOptOutByEmail: async (email) => optOuts.get(email) ?? null,
    findOptOutsByEmails: async (emails) =>
      emails.map((e) => optOuts.get(e)).filter((v): v is StoredPreferenceRecord => Boolean(v)),
    upsertOptOut: async ({ email, status, now }) => {
      const existing = optOuts.get(email);
      const record: StoredPreferenceRecord = {
        id: existing?.id ?? `opt-${seq++}`,
        email,
        status,
        optedOutAt: status === 'OPT_OUT' ? now : (existing?.optedOutAt ?? null),
        optedInAt: status === 'OPT_IN' ? now : (existing?.optedInAt ?? null),
      };
      optOuts.set(email, record);
      return record;
    },
    createTokenRecord: async ({ tokenHash, email, expiresAt }) => {
      const id = `tok-${seq++}`;
      tokens.set(tokenHash, {
        id,
        tokenHash,
        email,
        expiresAt,
        usedAt: null,
      });
      return { id };
    },
    findTokenByHash: async (tokenHash) => tokens.get(tokenHash) ?? null,
    touchTokenUsedAt: async (tokenHash, now) => {
      const existing = tokens.get(tokenHash);
      if (existing) existing.usedAt = now;
      return existing ?? null;
    },
  };

  return { deps, optOuts, tokens };
}

describe('Unit: Global Email Tracking Opt-Out & Opt-In', () => {
  it('1. New recipient without opt-out record is eligible for tracking', async () => {
    const store = createMemoryPreferenceStore();
    const res = await checkTrackingEligibility('  New.User@Example.COM ', store.deps);
    assert.deepEqual(res, {
      email: 'new.user@example.com',
      trackingAllowed: true,
      status: 'OPT_IN',
    });
  });

  it('2 & 7. Opting out normalizes email, validates token, and prevents duplicate rows on repeat opt-out', async () => {
    const store = createMemoryPreferenceStore();
    const issued = await createPreferenceToken('  Alice@Example.COM  ', store.deps);

    const prefUrl = buildTrackingPreferenceUrl('https://eyes.example.com', issued.rawToken);
    const parsedPrefUrl = new URL(prefUrl);
    assert.equal(parsedPrefUrl.search.includes('alice'), false);
    assert.equal(parsedPrefUrl.search.includes('example.com'), false);
    assert.ok(prefUrl.startsWith('https://eyes.example.com/tracking-preferences?token='));

    const validated = await validatePreferenceToken(issued.rawToken, store.deps);
    assert.equal(validated.valid, true);
    if (!validated.valid) return;
    assert.equal(validated.email, 'alice@example.com');

    const first = await setPreferenceStatus(validated.email, 'OPT_OUT', store.deps);
    assert.equal(first.status, 'OPT_OUT');
    assert.ok(first.optedOutAt instanceof Date);

    // Duplicate opt-out updates the existing record rather than creating another row
    const second = await setPreferenceStatus('ALICE@example.com', 'OPT_OUT', store.deps);
    assert.equal(second.status, 'OPT_OUT');
    assert.equal(store.optOuts.size, 1);
  });

  it('4. Recipient opts back in after opting out using the same record', async () => {
    const store = createMemoryPreferenceStore();
    await setPreferenceStatus('bob@example.com', 'OPT_OUT', store.deps);
    const outRecord = store.optOuts.get('bob@example.com');
    assert.ok(outRecord);

    const eligOut = await checkTrackingEligibility('bob@example.com', store.deps);
    assert.equal(eligOut.trackingAllowed, false);
    assert.equal(eligOut.status, 'OPT_OUT');

    const optedIn = await setPreferenceStatus('  BOB@Example.com ', 'OPT_IN', store.deps);
    assert.equal(optedIn.status, 'OPT_IN');
    assert.ok(optedIn.optedInAt instanceof Date);
    assert.equal(store.optOuts.size, 1);
    assert.equal(store.optOuts.get('bob@example.com')?.id, outRecord?.id);

    const eligIn = await checkTrackingEligibility('bob@example.com', store.deps);
    assert.equal(eligIn.trackingAllowed, true);
    assert.equal(eligIn.status, 'OPT_IN');
  });

  it('3. SMTP builder omits pixel and click rewrites when disabled, while preserving preference link', () => {
    const prefUrl = 'https://eyes.example.com/tracking-preferences?token=opaque_tok_123';
    const rawHtml =
      '<p>Hello</p><p><a href="https://docs.example.org/spec">Spec</a></p>';

    const untracked = buildPersonalizedSmtpMail({
      from: 'sender@csl.com',
      envelopeRecipient: 'optout@example.com',
      to: ['optout@example.com'],
      cc: [],
      subject: 'Untracked test',
      html: rawHtml,
      publicHost: 'https://eyes.example.com',
      trackingId: 'rec_should_not_appear',
      disableTracking: true,
      preferenceFooterUrl: prefUrl,
    });

    assert.equal(untracked.html.includes('/api/track/'), false);
    assert.equal(untracked.html.includes('rec_should_not_appear'), false);
    assert.equal(untracked.html.includes('/api/track/click/'), false);
    assert.ok(untracked.html.includes('https://docs.example.org/spec'));
    assert.ok(untracked.html.includes(prefUrl));
    assert.ok(untracked.html.includes('Sender notified with CSL Eyes - '));
    assert.ok(untracked.html.includes('Manage Preferences'));

    const tracked = buildPersonalizedSmtpMail({
      from: 'sender@csl.com',
      envelopeRecipient: 'ok@example.com',
      to: ['ok@example.com'],
      cc: [],
      subject: 'Tracked test',
      html: rawHtml,
      publicHost: 'https://eyes.example.com',
      trackingId: 'rec_tracked_123',
      disableTracking: false,
      preferenceFooterUrl: prefUrl,
    });

    assert.ok(tracked.html.includes('/api/track/rec_tracked_123.gif'));
    assert.ok(tracked.html.includes('/api/track/click/rec_tracked_123?url='));
    // Manage Tracking Preferences link itself must NOT be wrapped with click tracking
    assert.ok(tracked.html.includes(`href="${prefUrl}"`));
  });

  it('5 & 6. Group send supports To, CC, BCC with mixed OPT_IN, OPT_OUT, and no-preference recipients independently', async () => {
    const store = createMemoryPreferenceStore();
    await setPreferenceStatus('user1@gmail.com', 'OPT_IN', store.deps);
    await setPreferenceStatus('user2@gmail.com', 'OPT_OUT', store.deps);
    // user3@gmail.com has no record (eligible by default)

    const sentPayloads: { to: string; html: string }[] = [];
    let createdEmail: StoredGroupEmail | null = null;
    let capturedDocRecipients: { id: string; address: string; trackingStatus?: string }[] = [];

    const prepared = await prepareGroupSend(
      {
        userId: 'u-1',
        subject: 'Mixed Group Test',
        html: '<p>See <a href="https://example.org/deck">deck</a></p>',
        sender: 'sender@csl.com',
        senderIp: '10.0.0.1',
        publicHost: 'https://eyes.example.com',
        idempotencyKey: 'idem-mixed-1',
        toList: ['user1@gmail.com'],
        ccList: ['user2@gmail.com'],
        bccList: ['user3@gmail.com'],
        deliveryMode: 'smtp',
        documentIds: ['doc-1'],
      },
      {
        checkEligibilityBatch: (emails) => checkTrackingEligibilityBatch(emails, store.deps),
        issuePreferenceUrl: async (email, host) => {
          const t = await createPreferenceToken(email, store.deps);
          return buildTrackingPreferenceUrl(host, t.rawToken);
        },
        findByIdempotencyKey: async () => null,
        createEmailWithRecipients: async (data) => {
          createdEmail = {
            id: 'email-mixed-1',
            deliveryMode: data.deliveryMode,
            recipients: data.recipients.map((r, i) => ({
              id: `rec-${i + 1}`,
              address: r.address,
              type: r.type,
              deliveryStatus: 'pending',
              trackingStatus: r.trackingStatus ?? 'TRACKED',
            })),
          };
          return createdEmail;
        },
        attachDocuments: async (params) => {
          capturedDocRecipients = params.recipients;
          return params.recipients.map((r, i) => ({
            documentId: 'doc-1',
            filename: 'proposal.pdf',
            sizeBytes: 1024,
            recipientId: r.id,
            linkId: `link-${i + 1}`,
          }));
        },
        sendSmtpMail: async () => ({ messageId: '<ok@csl>' }),
      },
    );

    assert.equal(prepared.email.recipients.length, 3);
    assert.deepEqual(
      prepared.email.recipients.map((r) => [r.address, r.type, r.trackingStatus]),
      [
        ['user1@gmail.com', 'to', 'TRACKED'],
        ['user2@gmail.com', 'cc', 'OPT_OUT'],
        ['user3@gmail.com', 'bcc', 'TRACKED'],
      ],
    );
    assert.equal(capturedDocRecipients[1]?.trackingStatus, 'OPT_OUT');

    const outcome = await deliverPreparedGroupSend(prepared, {
      markRecipientSent: async () => ({}),
      markRecipientFailed: async () => ({}),
      sendSmtpMail: async (mailOptions) => {
        sentPayloads.push({ to: mailOptions.envelope.to[0] ?? '', html: mailOptions.html });
        return { messageId: `<msg-${sentPayloads.length}@csl>` };
      },
    });

    assert.equal(outcome.sentCount, 3);
    assert.equal(outcome.failedCount, 0);

    const payloadUser1 = sentPayloads.find((p) => p.to === 'user1@gmail.com');
    const payloadUser2 = sentPayloads.find((p) => p.to === 'user2@gmail.com');
    const payloadUser3 = sentPayloads.find((p) => p.to === 'user3@gmail.com');
    assert.ok(payloadUser1 && payloadUser2 && payloadUser3);

    // user1 (OPT_IN): tracked
    assert.ok(payloadUser1.html.includes('/api/track/rec-1.gif'));
    assert.ok(payloadUser1.html.includes('/api/track/click/rec-1?url='));
    assert.ok(payloadUser1.html.includes('/tracking-preferences?token='));

    // user2 (OPT_OUT): NO tracking pixel, NO tracking ID, NO click rewrite, still has Manage Tracking Preferences link
    assert.equal(payloadUser2.html.includes('/api/track/'), false);
    assert.equal(payloadUser2.html.includes('rec-2'), false);
    assert.ok(payloadUser2.html.includes('/tracking-preferences?token='));

    // user3 (no preference): tracked independently despite user2 opting out
    assert.ok(payloadUser3.html.includes('/api/track/rec-3.gif'));
    assert.ok(payloadUser3.html.includes('/api/track/click/rec-3?url='));
    assert.ok(payloadUser3.html.includes('/tracking-preferences?token='));

    // Preference footer is never double-appended and tokens don't leak recipient email
    const doubleAppended = appendTrackingPreferenceFooter(payloadUser2.html, 'https://eyes.example.com/tracking-preferences?token=other');
    assert.equal(doubleAppended, payloadUser2.html);
    assert.equal(payloadUser2.html.includes('user2%40gmail.com'), false);
  });

  it('7. Invalid, expired, CSRF replay, and rate-limit protections work properly', async () => {
    const store = createMemoryPreferenceStore();

    const invalid = await validatePreferenceToken('not-valid', store.deps);
    assert.deepEqual(invalid, { valid: false, reason: 'invalid' });

    const unknown = await validatePreferenceToken('a'.repeat(40), store.deps);
    assert.deepEqual(unknown, { valid: false, reason: 'invalid' });

    const expiredIssued = await createPreferenceToken('exp@example.com', store.deps, -1000);
    const expired = await validatePreferenceToken(expiredIssued.rawToken, store.deps);
    assert.deepEqual(expired, { valid: false, reason: 'expired' });

    const tokHash = hashPreferenceToken('valid-token-hash-material-1234567890');
    const csrf = issuePrefCsrfPair(tokHash);
    assert.deepEqual(verifyPrefCsrfPair(tokHash, csrf.csrfToken, csrf.cookieValue), { ok: true });
    // Replay of same CSRF nonce must fail
    const replay = verifyPrefCsrfPair(tokHash, csrf.csrfToken, csrf.cookieValue);
    assert.equal(replay.ok, false);
    if (!replay.ok) assert.equal(replay.reason, 'csrf-replay');

    // Rate limit opens after maxRequests
    const bucket = `test-rl-${Date.now()}-${Math.random()}`;
    assert.equal(checkPreferenceRateLimit(bucket, 2, 60_000), false);
    assert.equal(checkPreferenceRateLimit(bucket, 2, 60_000), false);
    assert.equal(checkPreferenceRateLimit(bucket, 2, 60_000), true);
  });

  it('9. Fails closed (OPT_OUT / trackingAllowed=false) on DB connection failure during verification', async () => {
    const brokenDeps: Pick<PreferenceStoreDeps, 'findOptOutByEmail' | 'findOptOutsByEmails'> = {
      findOptOutByEmail: async () => {
        throw new Error('ECONNREFUSED database down');
      },
      findOptOutsByEmails: async () => {
        throw new Error('ECONNREFUSED database down');
      },
    };

    const single = await checkTrackingEligibility('person@example.com', brokenDeps);
    assert.deepEqual(single, {
      email: 'person@example.com',
      trackingAllowed: false,
      status: 'OPT_OUT',
    });

    const batch = await checkTrackingEligibilityBatch(
      ['a@example.com', 'b@example.com'],
      brokenDeps,
    );
    assert.equal(batch.get('a@example.com')?.trackingAllowed, false);
    assert.equal(batch.get('b@example.com')?.trackingAllowed, false);

    // Ensure rewriteHtmlLinksForRecipient skips /tracking-preferences URLs
    const htmlWithPref =
      '<a href="https://example.com/a">A</a><a href="https://host/tracking-preferences?token=abc">Pref</a>';
    const rewritten = rewriteHtmlLinksForRecipient(htmlWithPref, 'https://host', 'rec-99');
    assert.ok(rewritten.includes('/api/track/click/rec-99?url=https%3A%2F%2Fexample.com%2Fa'));
    assert.ok(rewritten.includes('href="https://host/tracking-preferences?token=abc"'));
  });

  it('10. Dashboard opt-out helper classification identifies single, partial, and full opt-out emails', () => {
    const trackedEmail = {
      id: 'e1',
      subject: 's',
      recipient: 'a@x.com',
      sender: 's@x.com',
      deliveryMode: 'shared_pixel',
      createdAt: new Date(),
      views: [],
      clicks: [],
      recipients: [{ id: 'r1', address: 'a@x.com', type: 'to', trackingStatus: 'TRACKED' }],
    };
    const optedOutEmail = {
      ...trackedEmail,
      id: 'e2',
      deliveryMode: 'opt_out',
      recipients: [{ id: 'r2', address: 'b@x.com', type: 'to', trackingStatus: 'OPT_OUT' }],
    };
    const mixedEmail = {
      ...trackedEmail,
      id: 'e3',
      deliveryMode: 'smtp',
      recipients: [
        { id: 'r1', address: 'a@x.com', type: 'to', trackingStatus: 'TRACKED' },
        { id: 'r2', address: 'b@x.com', type: 'cc', trackingStatus: 'OPT_OUT' },
      ],
    };

    assert.equal(isEmailFullyOptedOut(trackedEmail), false);
    assert.equal(hasOptOutRecipient(trackedEmail), false);

    assert.equal(isEmailFullyOptedOut(optedOutEmail), true);
    assert.equal(hasOptOutRecipient(optedOutEmail), true);

    assert.equal(isEmailFullyOptedOut(mixedEmail), false);
    assert.equal(hasOptOutRecipient(mixedEmail), true);
  });
});

describe('Integration: PostgreSQL & Live Next.js Endpoints', () => {
  const suffix = `${Date.now()}-${crypto.randomBytes(4).toString('hex')}`;
  const testUsername = `optout-test-${suffix}`;
  const testApiToken = `tok_${crypto.randomBytes(24).toString('hex')}`;
  const recipientEmail = `Recipient.${suffix}@Example.com`;
  const normalizedRecipient = normalizeOptOutEmail(recipientEmail);
  const createdEmailIds: string[] = [];
  let createdUserId: string | null = null;
  let dbReady = false;
  let serverUrl: string | null = null;

  after(async () => {
    if (!dbReady) return;
    await prisma.viewLog.deleteMany({ where: { emailId: { in: createdEmailIds } } }).catch(() => {});
    await prisma.clickLog.deleteMany({ where: { emailId: { in: createdEmailIds } } }).catch(() => {});
    await prisma.email.deleteMany({ where: { id: { in: createdEmailIds } } }).catch(() => {});
    await prisma.trackingPreferenceToken.deleteMany({ where: { email: normalizedRecipient } }).catch(() => {});
    await prisma.globalTrackingOptOut.deleteMany({ where: { email: normalizedRecipient } }).catch(() => {});
    if (createdUserId) {
      await prisma.user.delete({ where: { id: createdUserId } }).catch(() => {});
    }
    await prisma.$disconnect().catch(() => {});
  });

  it('End-to-end DB + API lifecycle: first email tracked -> opt-out -> second email untracked -> historical untouched -> opt-in -> third email tracked', async (t) => {
    try {
      await prisma.$queryRaw`SELECT 1`;
      dbReady = true;
    } catch {
      t.skip('PostgreSQL is not reachable in this test environment');
      return;
    }

    const user = await prisma.user.create({
      data: {
        username: testUsername,
        passwordHash: 'test-hash-unused',
        apiToken: testApiToken,
      },
    });
    createdUserId = user.id;

    // Detect if local Next.js dev server is running on localhost:3000 with updated schema/routes
    try {
      const probe = await fetch('http://127.0.0.1:3000/api/tracking-preferences?token=invalid');
      if (probe.status === 400) {
        serverUrl = 'http://127.0.0.1:3000';
      }
    } catch {
      serverUrl = null;
    }

    // 1. Pre-opt-out: eligibility allowed & first email tracked cleanly
    const eligBefore = await checkTrackingEligibility(recipientEmail);
    assert.equal(eligBefore.trackingAllowed, true);
    assert.equal(eligBefore.status, 'OPT_IN');

    const firstEmail = await dbConnector.createEmailWithRecipients({
      userId: user.id,
      subject: 'First Tracked Email',
      recipient: normalizedRecipient,
      sender: 'sender@cloudsciencelabs.com',
      deliveryMode: 'shared_pixel',
      recipients: [{ address: normalizedRecipient, type: 'to', trackingStatus: 'TRACKED' }],
    });
    createdEmailIds.push(firstEmail.id);

    await dbConnector.logEmailView(firstEmail.id, {
      recipientId: firstEmail.recipients[0].id,
      ipAddress: '203.0.113.10',
      userAgent: 'Mozilla/5.0 Chrome/120.0.0.0',
      browser: 'Chrome',
      os: 'Windows 10/11',
      device: 'Desktop',
    });

    // 2. Issue preference token and opt out (via live API if running, else direct service)
    const tokenRes = await createPreferenceToken(normalizedRecipient);
    if (serverUrl) {
      // Unauthenticated eligibility must return 401
      const unauthElig = await fetch(`${serverUrl}/api/tracking-preferences/eligibility?email=${encodeURIComponent(normalizedRecipient)}`);
      assert.equal(unauthElig.status, 401);

      // Authenticated eligibility before opt-out
      const authElig1 = await fetch(`${serverUrl}/api/tracking-preferences/eligibility?email=${encodeURIComponent(recipientEmail)}`, {
        headers: { Authorization: `Bearer ${testApiToken}` },
      });
      assert.equal(authElig1.status, 200);
      const eligJson1 = await authElig1.json();
      assert.deepEqual(eligJson1, {
        email: normalizedRecipient,
        trackingAllowed: true,
        status: 'OPT_IN',
      });

      // Public GET /tracking-preferences page renders Opt Out option when currently OPT_IN (and no pixels)
      const pageRes = await fetch(`${serverUrl}/tracking-preferences?token=${encodeURIComponent(tokenRes.rawToken)}`);
      assert.equal(pageRes.status, 200);
      const pageHtml = await pageRes.text();
      assert.ok(pageHtml.includes('Manage Your Email Tracking Preferences'));
      assert.ok(pageHtml.includes('Opt Out of Email Tracking'));
      assert.equal(pageHtml.includes('Opt In to Email Tracking'), false);
      assert.equal(pageHtml.includes('/api/track/'), false);

      // Public GET /api/tracking-preferences returns status + CSRF cookie + token
      const getPrefRes = await fetch(`${serverUrl}/api/tracking-preferences?token=${encodeURIComponent(tokenRes.rawToken)}`);
      assert.equal(getPrefRes.status, 200);
      const getPrefJson = await getPrefRes.json();
      assert.equal(getPrefJson.status, 'OPT_IN');
      const setCookie = getPrefRes.headers.get('set-cookie') ?? '';
      const cookiePair = setCookie
        .split(';')
        .find((c) => c.trim().startsWith(`${PREF_CSRF_COOKIE_NAME}=`))
        ?.trim();
      assert.ok(cookiePair, 'CSRF cookie must be set on GET /api/tracking-preferences');

      // Invalid CSRF token must be rejected
      const badPost = await fetch(`${serverUrl}/api/tracking-preferences`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Cookie: cookiePair!,
          'x-csrf-token': 'wrong-csrf',
        },
        body: JSON.stringify({ token: tokenRes.rawToken, status: 'OPT_OUT' }),
      });
      assert.equal(badPost.status, 403);

      // Valid POST OPT_OUT succeeds
      const postOutRes = await fetch(`${serverUrl}/api/tracking-preferences`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Cookie: cookiePair!,
          'x-csrf-token': getPrefJson.csrfToken,
        },
        body: JSON.stringify({ token: tokenRes.rawToken, status: 'OPT_OUT' }),
      });
      assert.equal(postOutRes.status, 200);
      const postOutJson = await postOutRes.json();
      assert.equal(postOutJson.status, 'OPT_OUT');

      // Reloading /tracking-preferences when OPT_OUT now displays Opt In option only
      const pageOutRes = await fetch(`${serverUrl}/tracking-preferences?token=${encodeURIComponent(tokenRes.rawToken)}`);
      assert.equal(pageOutRes.status, 200);
      const pageOutHtml = await pageOutRes.text();
      assert.ok(pageOutHtml.includes('Opt In to Email Tracking'));
      assert.equal(pageOutHtml.includes('Opt Out of Email Tracking'), false);

      // Live GET /api/tracking-preferences/records returns opt-out record & timestamp immediately
      const unauthRecs = await fetch(`${serverUrl}/api/tracking-preferences/records`);
      assert.equal(unauthRecs.status, 401);
      const recsRes = await fetch(`${serverUrl}/api/tracking-preferences/records`, {
        headers: { Authorization: `Bearer ${testApiToken}` },
      });
      assert.equal(recsRes.status, 200);
      const recsJson = await recsRes.json();
      const matchedRec = (recsJson.records as { email: string; status: string; optedOutAt: string | null }[]).find(
        (r) => r.email === normalizedRecipient,
      );
      assert.ok(matchedRec);
      assert.equal(matchedRec.status, 'OPT_OUT');
      assert.ok(matchedRec.optedOutAt);

      // Live POST /api/emails respects global OPT_OUT and returns id=null + trackingAllowed=false
      const secondSendRes = await fetch(`${serverUrl}/api/emails`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${testApiToken}`,
        },
        body: JSON.stringify({
          subject: 'Second Email While Opted Out',
          recipient: recipientEmail,
          sender: 'sender@cloudsciencelabs.com',
        }),
      });
      assert.equal(secondSendRes.status, 201);
      const secondSendJson = await secondSendRes.json();
      createdEmailIds.push(secondSendJson.emailRecordId);
      assert.equal(secondSendJson.id, null);
      assert.equal(secondSendJson.trackingAllowed, false);
      assert.equal(secondSendJson.trackingStatus, 'OPT_OUT');
      assert.ok(String(secondSendJson.preferenceUrl || '').includes('/tracking-preferences?token='));

      // Defense-in-depth: pixel hit for opted-out record logs zero views
      const recId = secondSendJson.recipients[0].id as string;
      const trackHit = await fetch(`${serverUrl}/api/track/${recId}.gif`);
      assert.equal(trackHit.status, 200);
      const optOutViews = await prisma.viewLog.count({
        where: { emailId: secondSendJson.emailRecordId },
      });
      assert.equal(optOutViews, 0);

      // Historical email #1 MUST remain intact with its view & TRACKED status
      const histEmail = await dbConnector.getEmailById(firstEmail.id);
      assert.ok(histEmail);
      assert.equal(histEmail.recipients[0].trackingStatus, 'TRACKED');
      assert.equal(histEmail.views.length, 1);

      // Opt back in via POST using rotated CSRF token
      const postOutSetCookie = postOutRes.headers.get('set-cookie') ?? '';
      const cookie2 = postOutSetCookie
        .split(';')
        .find((c) => c.trim().startsWith(`${PREF_CSRF_COOKIE_NAME}=`))
        ?.trim();
      assert.ok(cookie2);
      const postInRes = await fetch(`${serverUrl}/api/tracking-preferences`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Cookie: cookie2!,
          'x-csrf-token': postOutJson.csrfToken,
        },
        body: JSON.stringify({ token: tokenRes.rawToken, status: 'OPT_IN' }),
      });
      assert.equal(postInRes.status, 200);
      const postInJson = await postInRes.json();
      assert.equal(postInJson.status, 'OPT_IN');

      // Third email after opting back in gets tracked normally
      const thirdSendRes = await fetch(`${serverUrl}/api/emails`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${testApiToken}`,
        },
        body: JSON.stringify({
          subject: 'Third Email After Opt In',
          recipient: normalizedRecipient,
          sender: 'sender@cloudsciencelabs.com',
        }),
      });
      assert.equal(thirdSendRes.status, 201);
      const thirdSendJson = await thirdSendRes.json();
      createdEmailIds.push(thirdSendJson.emailRecordId);
      assert.ok(thirdSendJson.id);
      assert.equal(thirdSendJson.trackingAllowed, true);
      assert.equal(thirdSendJson.trackingStatus, 'TRACKED');
    } else {
      // Fallback DB integration check without HTTP server
      await setPreferenceStatus(normalizedRecipient, 'OPT_OUT');
      const eligOut = await checkTrackingEligibility(normalizedRecipient);
      assert.equal(eligOut.trackingAllowed, false);

      const secondEmail = await dbConnector.createEmailWithRecipients({
        userId: user.id,
        subject: 'Second Email While Opted Out',
        recipient: normalizedRecipient,
        sender: 'sender@cloudsciencelabs.com',
        deliveryMode: 'opt_out',
        recipients: [{ address: normalizedRecipient, type: 'to', trackingStatus: 'OPT_OUT' }],
      });
      createdEmailIds.push(secondEmail.id);

      const histEmail = await dbConnector.getEmailById(firstEmail.id);
      assert.equal(histEmail?.recipients[0].trackingStatus, 'TRACKED');
      assert.equal(histEmail?.views.length, 1);

      await setPreferenceStatus(normalizedRecipient, 'OPT_IN');
      const eligIn = await checkTrackingEligibility(normalizedRecipient);
      assert.equal(eligIn.trackingAllowed, true);
    }

    // Verify single DB record in global_tracking_opt_out (no duplicates)
    const rows = await prisma.globalTrackingOptOut.findMany({
      where: { email: normalizedRecipient },
    });
    assert.equal(rows.length, 1);
    assert.equal(rows[0].status, 'OPT_IN');
    assert.ok(rows[0].optedOutAt instanceof Date);
    assert.ok(rows[0].optedInAt instanceof Date);

    // Ensure unused variable warning does not appear
    const prefCheck = await getPreferenceStatus(normalizedRecipient);
    assert.equal(prefCheck.status, 'OPT_IN');
  });
});
