import { redirect } from 'next/navigation';
import { dbConnector } from '@/lib/db/connector';
import { getCurrentUser } from '@/lib/auth/session';
import { hasGmailSendScope } from '@/lib/mail/gmail-api';
import { SettingsPage } from '@/components/pages/settings-page';

export const dynamic = 'force-dynamic';

export default async function Settings() {
  const user = await getCurrentUser();
  if (!user) {
    redirect('/login');
  }

  const [cfg, gmailCfg] = await Promise.all([
    dbConnector.getUserSmtpConfig(user.id),
    dbConnector.getUserGmailOAuthConfig(user.id),
  ]);

  return (
    <SettingsPage
      initialConfigured={Boolean(cfg?.smtpUser && cfg?.smtpPassEnc)}
      initialSmtpUser={cfg?.smtpUser ?? null}
      initialGmailSendEnabled={Boolean(
        gmailCfg?.googleRefreshTokenEnc && hasGmailSendScope(gmailCfg.googleScope),
      )}
      initialGoogleEmail={gmailCfg?.email ?? null}
    />
  );
}
