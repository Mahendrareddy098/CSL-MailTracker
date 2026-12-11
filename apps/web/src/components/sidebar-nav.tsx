'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { LayoutDashboard, Mail, Radar, Settings, LogOut, ShieldCheck } from 'lucide-react';

const NAV_ITEMS = [
  { label: 'Overview', icon: <LayoutDashboard className="w-4 h-4" />, href: '/overview' },
  { label: 'Emails', icon: <Mail className="w-4 h-4" />, href: '/emails' },
  { label: 'Opt-Out History', icon: <ShieldCheck className="w-4 h-4" />, href: '/preferences' },
  { label: 'Settings', icon: <Settings className="w-4 h-4" />, href: '/settings' },
];

export function SidebarNav({ username, hasSession = false }: { username?: string; hasSession?: boolean }) {
  const pathname = usePathname();
  const router = useRouter();

  const handleSignOut = async () => {
    await fetch('/api/auth/logout', { method: 'POST' });
    router.refresh();
  };

  return (
    <aside className="w-56 border-r border-border/80 bg-sidebar/80 backdrop-blur-xl flex flex-col h-screen fixed left-0 top-0 z-30">
      <div className="p-5 border-b border-border/80">
        <Link href="/overview" className="group flex items-center gap-2.5">
          <div className="bg-primary/15 border border-primary/25 p-1.5 rounded-lg transition-transform duration-200 group-hover:scale-105">
            <Radar className="w-5 h-5 text-primary" />
          </div>
          <span className="text-base font-semibold tracking-tight text-foreground">CSL - MailTracker</span>
        </Link>
      </div>

      <nav className="flex-1 p-3 space-y-1">
        {NAV_ITEMS.map((item) => {
          const active = pathname === item.href;
          return (
            <Link
              key={item.href}
              href={item.href}
              className={`group flex items-center gap-3 px-3 py-2 rounded-lg text-[13px] font-medium transition-all duration-150 ${
                active
                  ? 'bg-accent/90 text-accent-foreground shadow-xs border border-primary/25'
                  : 'text-muted-foreground hover:text-foreground hover:bg-accent/55 hover:translate-x-0.5'
              }`}
            >
              <span className="transition-transform duration-150 group-hover:scale-110">
                {item.icon}
              </span>
              {item.label}
            </Link>
          );
        })}
      </nav>

      {username && (
        <div className="p-3 border-t border-border/80 space-y-2">
          <div className="px-3 py-1 text-[11px] text-muted-foreground truncate">
            Active account: <span className="font-medium text-foreground">{username}</span>
          </div>
          <a
            href={`/api/auth/google/start?mode=web&returnTo=${encodeURIComponent(pathname || '/overview')}`}
            className="flex items-center justify-center gap-1.5 w-full px-3 py-1.5 rounded-lg border border-border/80 bg-secondary/50 hover:bg-accent hover:border-primary/35 text-[11px] font-medium text-foreground transition-all duration-150"
          >
            {hasSession ? 'Switch Google account' : 'Sign in with Google'}
          </a>
          {hasSession && (
            <button
              onClick={handleSignOut}
              className="flex items-center justify-center gap-1.5 w-full px-3 py-1 rounded-lg text-[11px] text-muted-foreground hover:text-foreground hover:bg-accent/60 transition-colors cursor-pointer"
            >
              <LogOut className="w-3 h-3" />
              Sign out
            </button>
          )}
        </div>
      )}
    </aside>
  );
}
