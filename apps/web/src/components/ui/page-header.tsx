'use client';

import { ThemeToggle } from '@/components/ui/theme-toggle';

export function PageHeader({ title }: { title: string }) {
  return (
    <header className="h-14 border-b border-border/80 flex items-center justify-between px-6 bg-card/70 backdrop-blur-xl sticky top-0 z-40">
      <h2 className="text-sm font-semibold text-foreground tracking-tight">{title}</h2>
      <div className="flex items-center gap-2.5">
        <div
          className="inline-flex items-center gap-2 h-7 px-2.5 rounded-full border border-emerald-500/25 bg-emerald-500/10 text-[11px] text-emerald-700 dark:text-emerald-300 font-medium"
          title="Auto-syncing live database updates"
        >
          <span className="h-1.5 w-1.5 rounded-full bg-emerald-500 animate-pulse" />
          <span>Live</span>
        </div>
        <ThemeToggle />
      </div>
    </header>
  );
}
