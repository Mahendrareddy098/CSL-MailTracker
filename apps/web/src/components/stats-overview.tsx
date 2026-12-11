'use client';

import { Card, CardContent } from '@/components/ui/card';
import { Mail, Eye, MousePointerClick, TrendingUp, Zap, Send } from 'lucide-react';
import type { DashboardStats } from '@/lib/types';

type StatCardProps = {
  label: string;
  value: string | number;
  sublabel?: string;
  icon: React.ReactNode;
};

function StatCard({ label, value, sublabel, icon }: StatCardProps) {
  return (
    <Card className="glass-surface glass-interactive group">
      <CardContent className="p-5">
        <div className="flex items-center justify-between gap-2">
          <div className="min-w-0">
            <p className="text-[11px] font-medium text-muted-foreground uppercase tracking-wider truncate">{label}</p>
            <p className="text-2xl font-bold text-foreground mt-1.5 tracking-tight">{value}</p>
            {sublabel && <p className="text-[11px] text-muted-foreground mt-1 truncate">{sublabel}</p>}
          </div>
          <div className="p-2.5 rounded-xl bg-secondary/70 border border-border/70 text-muted-foreground group-hover:text-primary group-hover:bg-primary/10 group-hover:border-primary/25 transition-all duration-200 group-hover:scale-105 flex-shrink-0">
            {icon}
          </div>
        </div>
      </CardContent>
    </Card>
  );
}

export function StatsOverview({ stats }: { stats: DashboardStats }) {
  const breakdownParts = [
    stats.proxyViews > 0 ? `${stats.proxyViews} proxy` : null,
    stats.senderViews > 0 ? `${stats.senderViews} self` : null,
    stats.unknownViews > 0 ? `${stats.unknownViews} unknown` : null,
  ].filter(Boolean).join(' · ');

  return (
    <div className="grid grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 gap-3">
      <StatCard label="Total Emails" value={stats.totalEmails} icon={<Mail className="w-5 h-5" />} />
      <StatCard
        label="Opens"
        value={stats.confirmedViews}
        sublabel={breakdownParts || `${stats.totalViews} total hits`}
        icon={<Eye className="w-5 h-5" />}
      />
      <StatCard
        label="Link & Doc Clicks"
        value={stats.totalClicks}
        icon={<MousePointerClick className="w-5 h-5" />}
      />
      <StatCard label="Avg. Opens" value={stats.avgViewsPerEmail} icon={<TrendingUp className="w-5 h-5" />} />
      <StatCard
        label="Opens Today"
        value={stats.confirmedViewsToday}
        sublabel={`${stats.viewsToday} total hits`}
        icon={<Zap className="w-5 h-5" />}
      />
      <StatCard label="Sent Today" value={stats.emailsToday} icon={<Send className="w-5 h-5" />} />
    </div>
  );
}
