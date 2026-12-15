
'use client';

import { useState } from 'react';
import { Radar } from 'lucide-react';
import { buttonVariants } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';

type Mode = 'login' | 'register';

export function AuthForm({
  mode,
  returnTo = '/overview',
  authError,
}: {
  mode: Mode;
  returnTo?: string;
  authError?: string;
}) {
  const [loading, setLoading] = useState(false);
  const googleStartHref = `/api/auth/google/start?mode=web&returnTo=${encodeURIComponent(returnTo)}`;

  return (
    <div className="min-h-screen flex items-center justify-center p-4">
      <div className="w-full max-w-sm">
        <div className="flex items-center justify-center gap-2.5 mb-6">
          <div className="bg-primary/20 p-1.5 rounded-lg">
            <Radar className="w-5 h-5 text-primary" />
          </div>
          <span className="text-lg font-semibold tracking-tight">
            CSL - MailTracker
          </span>
        </div>

        <Card>
          <CardHeader>
            <CardTitle>
              {mode === 'login' ? 'Sign in to CSL - MailTracker' : 'Get started'}
            </CardTitle>
            <CardDescription>
              Sign in with your Google account to view your private email and document tracking dashboard.
            </CardDescription>
          </CardHeader>

          <CardContent>
            {authError && (
              <div
                role="alert"
                className="mb-4 rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive"
              >
                {authError}
              </div>
            )}

            <a
              href={googleStartHref}
              onClick={() => setLoading(true)}
              aria-disabled={loading}
              className={buttonVariants({
                variant: 'outline',
                size: 'lg',
                className: loading ? 'w-full pointer-events-none opacity-60' : 'w-full',
              })}
            >
              {loading ? 'Redirecting to Google...' : 'Continue with Google'}
            </a>

            <p className="mt-4 text-center text-xs text-muted-foreground">
              By continuing, you agree to use your Google account
              to access CSL - MailTracker.
            </p>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
