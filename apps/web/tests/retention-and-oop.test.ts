import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';

import {
  DocumentStorageService,
  MAX_DOCUMENT_RETENTION_DAYS,
} from '../src/lib/docs/storage';
import { SmtpMailService } from '../src/lib/mail/smtp';
import { TrackingPreferenceService } from '../src/lib/tracking/preferences';

describe('OOP Services & 30-Day Document Retention', () => {
  it('Enforces maximum 30-day server retention even if configured higher', () => {
    const capped = new DocumentStorageService(os.tmpdir(), 90);
    assert.equal(capped.getRetentionDays(), MAX_DOCUMENT_RETENTION_DAYS);
    assert.equal(MAX_DOCUMENT_RETENTION_DAYS, 30);

    const now = new Date('2026-12-11T12:00:00.000Z');
    const age29Days = new Date(now.getTime() - 29 * 24 * 60 * 60 * 1000);
    const age30Days = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
    const age31Days = new Date(now.getTime() - 31 * 24 * 60 * 60 * 1000);

    assert.equal(capped.isExpired(age29Days, now), false);
    assert.equal(capped.isExpired(age30Days, now), true);
    assert.equal(capped.isExpired(age31Days, now), true);

    const expectedExpiry = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000);
    assert.equal(capped.getExpiresAt(now).getTime(), expectedExpiry.getTime());
  });

  it('DocumentStorageService saves, reads, and removes expired files cleanly', async () => {
    const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'csl-doc-test-'));
    try {
      const storage = new DocumentStorageService(tempDir, 30);
      const docId = 'doc_test_retention_1';
      const bytes = Buffer.from('Sample tracked PDF bytes');
      const savedPath = await storage.saveBytes(docId, bytes);

      const readBack = await storage.readBytes(savedPath, docId);
      assert.equal(readBack.toString('utf8'), 'Sample tracked PDF bytes');

      await storage.deleteFile(savedPath, docId);
      await assert.rejects(() => storage.readBytes(savedPath, docId));
      // Deleting an already-removed file must be idempotent
      await storage.deleteFile(savedPath, docId);
    } finally {
      await fs.rm(tempDir, { recursive: true, force: true });
    }
  });

  it('TrackingPreferenceService and SmtpMailService expose expected OOP methods and updated footer copy', () => {
    const prefSvc = new TrackingPreferenceService();
    const smtpSvc = new SmtpMailService();

    const footer = prefSvc.buildFooterHtml('https://eyes.csl.com/tracking-preferences?token=tok123');
    assert.ok(footer.includes('Sender notified with CSL Eyes - '));
    assert.ok(footer.includes('>Manage Preferences</a>'));

    const built = smtpSvc.buildPersonalizedMail({
      from: 'sender@csl.com',
      envelopeRecipient: 'rec@example.com',
      to: ['rec@example.com'],
      cc: [],
      subject: 'OOP Verification',
      html: '<p>Hello <a href="https://example.org">world</a></p>',
      publicHost: 'https://eyes.csl.com',
      trackingId: 'rec_oop_1',
      preferenceFooterUrl: 'https://eyes.csl.com/tracking-preferences?token=tok123',
    });

    assert.ok(built.text.includes('Sender notified with CSL Eyes - Manage Preferences'));
    assert.ok(built.html.includes('/api/track/rec_oop_1.gif'));
    assert.ok(built.html.includes('/api/track/click/rec_oop_1?url='));
  });
});
