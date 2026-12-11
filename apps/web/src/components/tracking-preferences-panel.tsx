'use client';

import { useEffect, useState } from 'react';
import { ShieldCheck, ShieldOff, CheckCircle2, AlertCircle, Loader2, Mail } from 'lucide-react';
import { Card, CardContent } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';

type PrefState = {
  email: string;
  status: 'OPT_OUT' | 'OPT_IN';
  optedOutAt: string | null;
  optedInAt: string | null;
  csrfToken: string;
};

type InitialPref = Omit<PrefState, 'csrfToken'>;

const inflightPrefFetches = new Map<string, Promise<PrefState>>();

function loadPrefWithCsrf(token: string, forceFresh = false): Promise<PrefState> {
  if (!forceFresh) {
    const existing = inflightPrefFetches.get(token);
    if (existing) return existing;
  }

  const req = fetch(`/api/tracking-preferences?token=${encodeURIComponent(token)}`, {
    cache: 'no-store',
    credentials: 'same-origin',
  })
    .then(async (res) => {
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || 'Could not validate tracking preference link.');
      }
      return data as PrefState;
    })
    .finally(() => {
      inflightPrefFetches.delete(token);
    });

  inflightPrefFetches.set(token, req);
  return req;
}

export function TrackingPreferencesPanel({
  token,
  initialPref,
  initialError = '',
}: {
  token: string;
  initialPref?: InitialPref;
  initialError?: string;
}) {
  const [loading, setLoading] = useState(Boolean(token) && !initialPref && !initialError);
  const [submitting, setSubmitting] = useState<'OPT_OUT' | 'OPT_IN' | null>(null);
  const [pref, setPref] = useState<PrefState | null>(
    initialPref ? { ...initialPref, csrfToken: '' } : null,
  );
  const [error, setError] = useState<string>(
    initialError || (token ? '' : 'Missing tracking preference token.'),
  );
  const [confirmation, setConfirmation] = useState<string>('');

  useEffect(() => {
    if (!token || initialError) return;
    let cancelled = false;

    loadPrefWithCsrf(token)
      .then((data) => {
        if (!cancelled) {
          setPref(data);
          setError('');
          setLoading(false);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Invalid tracking preference link.');
          setLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [token, initialError]);

  async function submitPreference(targetStatus: 'OPT_OUT' | 'OPT_IN', csrfToken: string) {
    const res = await fetch('/api/tracking-preferences', {
      method: 'POST',
      credentials: 'same-origin',
      headers: {
        'Content-Type': 'application/json',
        'X-CSRF-Token': csrfToken,
      },
      body: JSON.stringify({
        token,
        preference: targetStatus,
      }),
    });
    const data = await res.json().catch(() => ({}));
    return { res, data };
  }

  async function handleUpdate(targetStatus: 'OPT_OUT' | 'OPT_IN') {
    if (!pref || submitting) return;
    setSubmitting(targetStatus);
    setError('');
    setConfirmation('');

    try {
      let activeCsrf = pref.csrfToken;
      if (!activeCsrf) {
        const fresh = await loadPrefWithCsrf(token, true);
        activeCsrf = fresh.csrfToken;
      }

      let { res, data } = await submitPreference(targetStatus, activeCsrf);

      // Recover automatically if CSRF cookie/token raced or became stale before first click.
      if (res.status === 403) {
        const fresh = await loadPrefWithCsrf(token, true);
        ({ res, data } = await submitPreference(targetStatus, fresh.csrfToken));
      }

      if (!res.ok) {
        throw new Error(data.error || 'Could not update tracking preference.');
      }

      setPref({
        email: data.email,
        status: data.status,
        optedOutAt: data.optedOutAt ?? null,
        optedInAt: data.optedInAt ?? null,
        csrfToken: data.csrfToken,
      });
      setConfirmation(data.message || '');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update tracking preference.');
    } finally {
      setSubmitting(null);
    }
  }

  return (
    <div className="min-h-screen bg-background text-foreground flex items-center justify-center p-4 sm:p-6">
      <div className="w-full max-w-2xl space-y-5">
        <div className="text-center space-y-2">
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full border border-border bg-secondary/40 text-xs font-medium text-muted-foreground">
            <Mail className="w-3.5 h-3.5 text-primary" />
            CSL Eyes · Email Privacy Controls
          </div>
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-foreground">
            Manage Your Email Tracking Preferences
          </h1>
          <p className="text-sm text-muted-foreground max-w-xl mx-auto">
            CSL Eyes helps senders understand email engagement and provide better assistance. You have full control over your tracking preferences.
          </p>
        </div>

        <Card className="glass-surface shadow-lg">
          <CardContent className="p-6 space-y-5">
            {loading ? (
              <div className="py-12 flex flex-col items-center justify-center gap-3 text-muted-foreground text-sm">
                <Loader2 className="w-6 h-6 animate-spin text-primary" />
                Validating your preference link...
              </div>
            ) : error && !pref ? (
              <div className="rounded-lg border border-red-500/30 bg-red-500/10 p-4 flex items-start gap-3">
                <AlertCircle className="w-5 h-5 text-red-500 dark:text-red-400 flex-shrink-0 mt-0.5" />
                <div className="space-y-1">
                  <p className="text-sm font-medium text-red-700 dark:text-red-300">Unable to load preferences</p>
                  <p className="text-xs text-red-600/90 dark:text-red-200/80">{error}</p>
                </div>
              </div>
            ) : pref ? (
              <>
                <div className="rounded-lg border border-border/80 bg-secondary/40 p-4 flex flex-wrap items-center justify-between gap-3">
                  <div className="space-y-0.5 min-w-0">
                    <p className="text-xs text-muted-foreground">Recipient Email</p>
                    <p className="text-sm font-semibold text-foreground break-all">{pref.email}</p>
                  </div>
                  <div className="flex flex-col items-end gap-1">
                    <span className="text-[11px] text-muted-foreground">Current Status</span>
                    {pref.status === 'OPT_OUT' ? (
                      <Badge className="bg-rose-500/15 text-rose-600 dark:text-rose-400 border-rose-500/30 text-xs px-2.5 py-0.5">
                        OPT_OUT (Tracking Disabled)
                      </Badge>
                    ) : (
                      <Badge className="bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border-emerald-500/30 text-xs px-2.5 py-0.5">
                        OPT_IN (Tracking Enabled)
                      </Badge>
                    )}
                  </div>
                </div>

                {confirmation && (
                  <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 p-4 flex items-start gap-3">
                    <CheckCircle2 className="w-5 h-5 text-emerald-600 dark:text-emerald-400 flex-shrink-0 mt-0.5" />
                    <p className="text-xs sm:text-sm text-emerald-800 dark:text-emerald-200 leading-relaxed">{confirmation}</p>
                  </div>
                )}

                {error && (
                  <div className="rounded-lg border border-red-500/30 bg-red-500/10 p-3 flex items-start gap-2.5">
                    <AlertCircle className="w-4 h-4 text-red-500 dark:text-red-400 flex-shrink-0 mt-0.5" />
                    <p className="text-xs text-red-700 dark:text-red-300">{error}</p>
                  </div>
                )}

                {pref.status === 'OPT_IN' ? (
                  <div className="rounded-xl border border-border/80 bg-secondary/25 hover:bg-secondary/40 transition-colors p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                    <div className="space-y-1.5">
                      <div className="flex items-center gap-2">
                        <ShieldOff className="w-4 h-4 text-rose-500 dark:text-rose-400" />
                        <h2 className="text-sm font-semibold text-foreground">Opt Out of Email Tracking</h2>
                      </div>
                      <p className="text-xs text-muted-foreground leading-relaxed max-w-md">
                        Prevent CSL Eyes from tracking your email opens through tracking pixels in future emails.
                      </p>
                    </div>
                    <Button
                      type="button"
                      variant="destructive"
                      disabled={submitting !== null}
                      onClick={() => void handleUpdate('OPT_OUT')}
                      className="sm:w-40 w-full cursor-pointer flex-shrink-0"
                    >
                      {submitting === 'OPT_OUT' ? (
                        <>
                          <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                          Updating...
                        </>
                      ) : (
                        'Opt Out'
                      )}
                    </Button>
                  </div>
                ) : (
                  <div className="rounded-xl border border-border/80 bg-secondary/25 hover:bg-secondary/40 transition-colors p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                    <div className="space-y-1.5">
                      <div className="flex items-center gap-2">
                        <ShieldCheck className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                        <h2 className="text-sm font-semibold text-foreground">Opt In to Email Tracking</h2>
                      </div>
                      <p className="text-xs text-muted-foreground leading-relaxed max-w-md">
                        Allow CSL Eyes to track your email engagement through tracking pixels in future emails.
                      </p>
                    </div>
                    <Button
                      type="button"
                      disabled={submitting !== null}
                      onClick={() => void handleUpdate('OPT_IN')}
                      className="sm:w-40 w-full bg-emerald-600 hover:bg-emerald-500 text-white cursor-pointer flex-shrink-0"
                    >
                      {submitting === 'OPT_IN' ? (
                        <>
                          <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                          Updating...
                        </>
                      ) : (
                        'Opt In'
                      )}
                    </Button>
                  </div>
                )}

                <p className="text-[11px] text-muted-foreground text-center pt-1">
                  Changes apply globally to all future emails sent to your address via CSL Eyes. Previously sent emails are not modified.
                </p>
              </>
            ) : null}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
