import { TrackingPreferencesPanel } from '@/components/tracking-preferences-panel';
import { getPreferenceStatus, validatePreferenceToken } from '@/lib/tracking/preferences';

export const dynamic = 'force-dynamic';

export default async function TrackingPreferencesPage({
  searchParams,
}: {
  searchParams: Promise<{ token?: string }>;
}) {
  const resolved = await searchParams;
  const token = typeof resolved?.token === 'string' ? resolved.token.trim() : '';

  if (!token) {
    return (
      <TrackingPreferencesPanel
        token=""
        initialError="Missing tracking preference token."
      />
    );
  }

  const validation = await validatePreferenceToken(token).catch(() => null);
  if (!validation) {
    return (
      <TrackingPreferencesPanel
        token={token}
        initialError="Could not validate tracking preference link."
      />
    );
  }
  if (!validation.valid) {
    return (
      <TrackingPreferencesPanel
        token={token}
        initialError={
          validation.reason === 'expired'
            ? 'This preference link has expired. Please use the link from a newer email.'
            : 'Invalid tracking preference link.'
        }
      />
    );
  }

  const status = await getPreferenceStatus(validation.email).catch(() => null);

  return (
    <TrackingPreferencesPanel
      token={token}
      initialPref={
        status
          ? {
              email: status.email,
              status: status.status,
              optedOutAt: status.optedOutAt?.toISOString() ?? null,
              optedInAt: status.optedInAt?.toISOString() ?? null,
            }
          : undefined
      }
    />
  );
}
