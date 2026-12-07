import { redirect } from 'next/navigation';
import { SidebarNav } from '@/components/sidebar-nav';
import { getCurrentUser, getSessionCookieUser } from '@/lib/auth/session';

export default async function DashboardLayout({ children }: { children: React.ReactNode }) {
  const [user, explicitSession] = await Promise.all([
    getCurrentUser(),
    getSessionCookieUser(),
  ]);
  if (!user) {
    redirect('/login');
  }

  return (
    <div className="flex min-h-screen">
      <SidebarNav username={user.username} hasSession={Boolean(explicitSession)} />
      <div className="flex-1 ml-56">
        {children}
      </div>
    </div>
  );
}
