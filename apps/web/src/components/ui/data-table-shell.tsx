'use client';

import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Search } from 'lucide-react';

export function DataTableShell({
  title,
  subtitle,
  search,
  onSearchChange,
  headerExtra,
  count,
  countLabel,
  children,
}: {
  title: string;
  subtitle: string;
  search: string;
  onSearchChange: (val: string) => void;
  headerExtra?: React.ReactNode;
  count: number;
  countLabel: string;
  children: React.ReactNode;
}) {
  return (
    <Card className="glass-surface">
      <CardContent className="p-0">
        <div className="p-5 flex flex-wrap items-center justify-between gap-3 border-b border-border/80">
          <div>
            <h3 className="text-sm font-semibold text-foreground">{title}</h3>
            <p className="text-xs text-muted-foreground mt-0.5">{subtitle}</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {headerExtra}
            <div className="relative w-64">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-muted-foreground" />
              <Input
                value={search}
                onChange={(e) => onSearchChange(e.target.value)}
                placeholder="Search"
                className="pl-9 h-8 text-xs bg-secondary/60 border-border/80 focus-visible:border-primary/50 transition-colors"
              />
            </div>
          </div>
        </div>
        <ScrollArea className="h-[calc(100vh-15rem)] min-h-[420px]">
          {children}
        </ScrollArea>
        <div className="px-5 py-3 border-t border-border/80">
          <p className="text-[11px] text-muted-foreground">
            {count} {countLabel}{count !== 1 ? 's' : ''}
          </p>
        </div>
      </CardContent>
    </Card>
  );
}
