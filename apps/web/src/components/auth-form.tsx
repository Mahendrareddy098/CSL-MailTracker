
'use client';

import { useState } from 'react';
import { Radar } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';

type Mode = 'login' | 'register';

export function AuthForm({ mode }: { mode: Mode }) {
  const [loading, setLoading] = useState(false);

  const handleGoogleSignIn = () => {
    setLoading(true);
    window.location.assign('/api/auth/google/start');
  };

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
              {mode === 'login' ? 'Welcome back' : 'Get started'}
            </CardTitle>
            <CardDescription>
              Continue securely with your Google account.
              New users will automatically get an account.
            </CardDescription>
          </CardHeader>

          <CardContent>
            <Button
              type="button"
              size="lg"
              variant="outline"
              className="w-full"
              onClick={handleGoogleSignIn}
              disabled={loading}
            >
              {loading ? 'Redirecting to Google...' : 'Continue with Google'}
            </Button>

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
