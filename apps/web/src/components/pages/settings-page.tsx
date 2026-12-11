'use client';

import { useState } from 'react';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { PageHeader } from '@/components/ui/page-header';
import { CheckCircle2, KeyRound, Mail, Trash2 } from 'lucide-react';
import { clearSmtpSettingsAction, saveSmtpSettingsAction } from '@/lib/actions/settings';

export function SettingsPage({
  initialConfigured,
  initialSmtpUser,
  initialGmailSendEnabled = false,
  initialGoogleEmail = null,
}: {
  initialConfigured: boolean;
  initialSmtpUser: string | null;
  initialGmailSendEnabled?: boolean;
  initialGoogleEmail?: string | null;
}) {
  const [configured, setConfigured] = useState(initialConfigured);
  const [savedUser, setSavedUser] = useState<string | null>(initialSmtpUser);
  const [smtpUser, setSmtpUser] = useState(initialSmtpUser ?? '');
  const [appPassword, setAppPassword] = useState('');
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setMessage(null);
    try {
      const result = await saveSmtpSettingsAction(smtpUser, appPassword);
      if (!result.ok) {
        setMessage({ kind: 'err', text: result.error || 'Failed to verify SMTP settings' });
      } else {
        setConfigured(true);
        setSavedUser(result.smtpUser);
        setAppPassword('');
        setMessage({
          kind: 'ok',
          text: 'Gmail SMTP verified and saved. Multi-recipient emails will now use per-recipient tracking.',
        });
      }
    } catch {
      setMessage({ kind: 'err', text: 'Failed to save SMTP settings.' });
    } finally {
      setSaving(false);
    }
  };

  const remove = async () => {
    setSaving(true);
    setMessage(null);
    try {
      const res = await clearSmtpSettingsAction();
      if (res.ok) {
        setConfigured(false);
        setSavedUser(null);
        setAppPassword('');
        setMessage({ kind: 'ok', text: 'SMTP credentials removed.' });
      }
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <PageHeader title="Settings" />
      <main className="p-6 max-w-2xl space-y-6">
        <Card className="glass-surface">
          <CardContent className="p-6 space-y-4">
            <div className="flex items-start justify-between gap-4">
              <div>
                <h2 className="text-sm font-semibold text-foreground flex items-center gap-2">
                  <Mail className="w-4 h-4 text-primary" />
                  Gmail API Fallback (No App Password)
                </h2>
                <p className="text-xs text-muted-foreground mt-1 leading-relaxed">
                  Used automatically only when SMTP is not configured below. Uses <code className="text-[11px] bg-secondary px-1 py-0.5 rounded">gmail.send</code> to deliver 1-on-1 tracked copies without shared To/Cc Reply-All headers.
                </p>
              </div>
              {initialGmailSendEnabled ? (
                <Badge className="bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border-emerald-500/20 text-[10px] flex-shrink-0">
                  <CheckCircle2 className="w-3 h-3 mr-1" />
                  Authorized
                </Badge>
              ) : (
                <Badge variant="secondary" className="text-[10px] flex-shrink-0">Not Authorized</Badge>
              )}
            </div>

            {initialGoogleEmail && (
              <div className="text-xs text-muted-foreground">
                Google account: <span className="text-foreground font-medium">{initialGoogleEmail}</span>
              </div>
            )}

            <div>
              <a
                href="/api/auth/google/start?mode=web&returnTo=/settings"
                className="inline-flex items-center justify-center rounded-md bg-primary px-3.5 py-2 text-xs font-medium text-primary-foreground hover:bg-primary/90 transition-colors"
              >
                {initialGmailSendEnabled ? 'Re-authorize Gmail Send' : 'Authorize Gmail Send'}
              </a>
            </div>
          </CardContent>
        </Card>

        <Card className="glass-surface">
          <CardContent className="p-6 space-y-5">
            <div className="flex items-start justify-between gap-4">
              <div>
                <h2 className="text-sm font-semibold text-foreground flex items-center gap-2">
                  <Mail className="w-4 h-4 text-primary" />
                  Gmail SMTP (Recommended for Group Emails &amp; Reply All)
                </h2>
                <p className="text-xs text-muted-foreground mt-1 leading-relaxed">
                  Sends a separate personalized MIME copy per envelope recipient (`envelope.to`) with unique pixel and link tracking IDs while preserving full shared To/Cc headers for native Reply All and keeping Bcc private.
                </p>
              </div>
              {configured ? (
                <Badge className="bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border-emerald-500/20 text-[10px] flex-shrink-0">
                  <CheckCircle2 className="w-3 h-3 mr-1" />
                  Connected
                </Badge>
              ) : (
                <Badge variant="secondary" className="text-[10px] flex-shrink-0">Not Configured</Badge>
              )}
            </div>

            {configured && savedUser && (
              <div className="rounded-md bg-secondary/40 border border-border px-3.5 py-2.5 flex items-center justify-between gap-3">
                <div className="text-xs text-muted-foreground">
                  Active sender account: <span className="text-foreground font-medium">{savedUser}</span>
                </div>
                <Button variant="outline" size="sm" onClick={remove} disabled={saving} className="h-7 text-xs text-destructive">
                  <Trash2 className="w-3 h-3 mr-1" />
                  Remove
                </Button>
              </div>
            )}

            <form onSubmit={save} className="space-y-4">
              <div>
                <label className="text-xs font-medium text-muted-foreground">Gmail Address</label>
                <Input
                  type="email"
                  value={smtpUser}
                  onChange={(e) => setSmtpUser(e.target.value)}
                  placeholder="you@gmail.com"
                  required
                  className="mt-1.5"
                />
              </div>

              <div>
                <label className="text-xs font-medium text-muted-foreground flex items-center gap-1.5">
                  <KeyRound className="w-3.5 h-3.5" />
                  Gmail App Password (16 characters)
                </label>
                <Input
                  type="password"
                  value={appPassword}
                  onChange={(e) => setAppPassword(e.target.value)}
                  placeholder="xxxx xxxx xxxx xxxx"
                  required
                  autoComplete="off"
                  className="mt-1.5"
                />
                <p className="text-[11px] text-muted-foreground mt-1.5">
                  Stored encrypted with AES-256-GCM. Generate an App Password in your Google Account under Security &rarr; 2-Step Verification &rarr; App passwords.
                </p>
              </div>

              <Button type="submit" disabled={saving}>
                {saving ? 'Verifying & saving...' : configured ? 'Update & Verify SMTP' : 'Verify & Save SMTP'}
              </Button>

              {message && (
                <p className={`text-xs ${message.kind === 'ok' ? 'text-emerald-600 dark:text-emerald-400' : 'text-destructive'}`}>
                  {message.text}
                </p>
              )}
            </form>
          </CardContent>
        </Card>
      </main>
    </>
  );
}
