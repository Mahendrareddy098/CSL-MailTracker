import { NextRequest, NextResponse } from 'next/server';
import { requireApiUser, isAuthResponse } from '@/lib/auth/api-auth';
import { dbConnector } from '@/lib/db/connector';
import { hasGmailSendScope } from '@/lib/mail/gmail-api';

// Used by the extension to verify a stored token is still valid, and by the
// dashboard to read the current session.
export async function GET(request: NextRequest) {
  const user = await requireApiUser(request);
  if (isAuthResponse(user)) return user;

  const [smtpCfg, gmailCfg] = await Promise.all([
    dbConnector.getUserSmtpConfig(user.id),
    dbConnector.getUserGmailOAuthConfig(user.id),
  ]);

  return NextResponse.json({
    user: {
      username: user.username,
      email: gmailCfg?.email ?? null,
      gmailSendEnabled: Boolean(
        gmailCfg?.googleRefreshTokenEnc && hasGmailSendScope(gmailCfg.googleScope),
      ),
      smtpConfigured: Boolean(smtpCfg?.smtpUser && smtpCfg?.smtpPassEnc),
    },
  });
}
