import { redirect } from 'next/navigation';
import { getCurrentUser } from '@/lib/auth/session';
import { sanitizeReturnPath } from '@/lib/auth/google';
import { AuthForm } from '@/components/auth-form';

export const dynamic = 'force-dynamic';

export default async function SignupPage({
  searchParams,
}: {
  searchParams: Promise<{ returnTo?: string; authError?: string }>;
}) {
  const [user, params] = await Promise.all([getCurrentUser(), searchParams]);
  const returnTo = sanitizeReturnPath(params?.returnTo);

  if (user) {
    redirect(returnTo);
  }

  const authError =
    typeof params?.authError === 'string' && params.authError.trim()
      ? params.authError.trim()
      : undefined;

  return <AuthForm mode="register" returnTo={returnTo} authError={authError} />;
}
