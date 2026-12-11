import { getDashboardData } from '@/lib/actions/email';
import { EmailsPage } from '@/components/pages/emails-page';
import { AutoRefresh } from '@/components/auto-refresh';

export const dynamic = 'force-dynamic';

export default async function Emails({
  searchParams,
}: {
  searchParams: Promise<{ emailId?: string }>;
}) {
  const [emails, resolvedParams] = await Promise.all([
    getDashboardData(),
    searchParams,
  ]);
  const initialSelectedEmailId =
    typeof resolvedParams?.emailId === 'string' && resolvedParams.emailId.trim()
      ? resolvedParams.emailId.trim()
      : null;

  return (
    <>
      <AutoRefresh interval={1500} />
      <EmailsPage emails={emails} initialSelectedEmailId={initialSelectedEmailId} />
    </>
  );
}
