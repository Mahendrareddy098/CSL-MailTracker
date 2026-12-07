'use server';

import { revalidatePath } from 'next/cache';
import { dbConnector } from '@/lib/db/connector';
import { getCurrentUser } from '@/lib/auth/session';
import { encryptSecret } from '@/lib/auth/crypto';
import { createGmailTransporter } from '@/lib/mail/smtp';

export async function saveSmtpSettingsAction(smtpUserRaw: string, appPasswordRaw: string): Promise<{
  ok: boolean;
  smtpUser: string | null;
  error?: string;
}> {
  const user = await getCurrentUser();
  if (!user) {
    return { ok: false, smtpUser: null, error: 'No active account found in database.' };
  }

  const smtpUser = smtpUserRaw.trim().toLowerCase();
  const appPassword = appPasswordRaw.replace(/\s+/g, '');
  if (!smtpUser || !smtpUser.includes('@') || !appPassword) {
    return { ok: false, smtpUser: null, error: 'Gmail address and App Password are required.' };
  }

  const transporter = createGmailTransporter(smtpUser, appPassword);
  try {
    await transporter.verify();
  } catch {
    return {
      ok: false,
      smtpUser: null,
      error: 'Gmail SMTP authentication failed. Check your email and 16-character App Password.',
    };
  }

  const encrypted = encryptSecret(appPassword);
  await dbConnector.updateUserSmtpConfig(user.id, smtpUser, encrypted);
  revalidatePath('/settings');
  return { ok: true, smtpUser };
}

export async function clearSmtpSettingsAction(): Promise<{ ok: boolean }> {
  const user = await getCurrentUser();
  if (!user) return { ok: false };
  await dbConnector.clearUserSmtpConfig(user.id);
  revalidatePath('/settings');
  return { ok: true };
}
