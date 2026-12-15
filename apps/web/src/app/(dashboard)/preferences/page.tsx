import { redirect } from 'next/navigation';
import { getCurrentUser } from '@/lib/auth/session';
import { listGlobalOptOutRecords } from '@/lib/tracking/preferences';
import { PreferencesPage } from '@/components/pages/preferences-page';

export const dynamic = 'force-dynamic';

export default async function TrackingPreferencesDashboardPage() {
  const user = await getCurrentUser();
  if (!user) redirect('/login');

  const data = await listGlobalOptOutRecords(user.id);

  return (
    <PreferencesPage
      initialRecords={data.records.map((r) => ({
        id: r.id,
        email: r.email,
        status: r.status,
        optedOutAt: r.optedOutAt ? r.optedOutAt.toISOString() : null,
        optedInAt: r.optedInAt ? r.optedInAt.toISOString() : null,
        createdAt: r.createdAt.toISOString(),
        updatedAt: r.updatedAt.toISOString(),
      }))}
      initialSummary={data.summary}
      initialSyncedAt={new Date().toISOString()}
    />
  );
}
