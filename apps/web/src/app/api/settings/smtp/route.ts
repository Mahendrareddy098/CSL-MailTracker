import { NextRequest, NextResponse } from 'next/server';
import { dbConnector } from '@/lib/db/connector';
import { requireApiUser, isAuthResponse } from '@/lib/auth/api-auth';
import { encryptSecret } from '@/lib/auth/crypto';
import { createGmailTransporter } from '@/lib/mail/smtp';

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  const auth = await requireApiUser(request);
  if (isAuthResponse(auth)) return auth;

  const cfg = await dbConnector.getUserSmtpConfig(auth.id);
  return NextResponse.json({
    configured: Boolean(cfg?.smtpUser && cfg?.smtpPassEnc),
    smtpUser: cfg?.smtpUser ?? null,
  });
}

export async function PUT(request: NextRequest) {
  try {
    const auth = await requireApiUser(request);
    if (isAuthResponse(auth)) return auth;

    const body = await request.json().catch(() => ({}));
    const smtpUser = typeof body.smtpUser === 'string' ? body.smtpUser.trim().toLowerCase() : '';
    const appPassword = typeof body.appPassword === 'string' ? body.appPassword.replace(/\s+/g, '') : '';

    if (!smtpUser || !smtpUser.includes('@') || !appPassword) {
      return NextResponse.json(
        { error: 'Gmail address and App Password are required.' },
        { status: 400 },
      );
    }

    // Verify SMTP credentials against Gmail before persisting.
    const transporter = createGmailTransporter(smtpUser, appPassword);
    try {
      await transporter.verify();
    } catch {
      return NextResponse.json(
        { error: 'Gmail SMTP authentication failed. Check your email and 16-character App Password.' },
        { status: 400 },
      );
    }

    const encrypted = encryptSecret(appPassword);
    await dbConnector.updateUserSmtpConfig(auth.id, smtpUser, encrypted);

    return NextResponse.json({ configured: true, smtpUser });
  } catch (error) {
    console.error('[API] PUT /api/settings/smtp <- Error:', error);
    return NextResponse.json({ error: 'Failed to save SMTP settings' }, { status: 500 });
  }
}

export async function DELETE(request: NextRequest) {
  const auth = await requireApiUser(request);
  if (isAuthResponse(auth)) return auth;

  await dbConnector.clearUserSmtpConfig(auth.id);
  return NextResponse.json({ configured: false, smtpUser: null });
}
