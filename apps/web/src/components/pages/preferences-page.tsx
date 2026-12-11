'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { format } from 'date-fns';
import { ShieldAlert, ShieldCheck, RefreshCw, Search, Users, Clock } from 'lucide-react';
import { Card, CardContent } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { PageHeader } from '@/components/ui/page-header';
import { formatRelativeTime } from '@/lib/ua-parser';

export type OptOutRecordItem = {
  id: string;
  email: string;
  status: 'OPT_OUT' | 'OPT_IN';
  optedOutAt: string | null;
  optedInAt: string | null;
  createdAt: string;
  updatedAt: string;
};

export type OptOutSummary = {
  total: number;
  optedOut: number;
  optedIn: number;
};

type FilterTab = 'all' | 'OPT_OUT' | 'OPT_IN';

function formatDateTimeCell(iso: string | null) {
  if (!iso) return <span className="text-muted-foreground/60">—</span>;
  const date = new Date(iso);
  return (
    <div className="flex flex-col">
      <span className="text-[12px] font-medium text-foreground">
        {format(date, 'MMM d, yyyy · HH:mm:ss')}
      </span>
      <span className="text-[10px] text-muted-foreground">{formatRelativeTime(date)}</span>
    </div>
  );
}

export function PreferencesPage({
  initialRecords,
  initialSummary,
  initialSyncedAt,
}: {
  initialRecords: OptOutRecordItem[];
  initialSummary: OptOutSummary;
  initialSyncedAt: string;
}) {
  const [records, setRecords] = useState<OptOutRecordItem[]>(initialRecords);
  const [summary, setSummary] = useState<OptOutSummary>(initialSummary);
  const [syncedAt, setSyncedAt] = useState<string>(initialSyncedAt);
  const [latencyMs, setLatencyMs] = useState<number | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<FilterTab>('all');
  const abortRef = useRef<AbortController | null>(null);

  const syncNow = useCallback(async (manual = false) => {
    if (abortRef.current) {
      abortRef.current.abort();
    }
    const controller = new AbortController();
    abortRef.current = controller;
    if (manual) setRefreshing(true);
    const t0 = performance.now();

    try {
      const res = await fetch('/api/tracking-preferences/records', {
        cache: 'no-store',
        signal: controller.signal,
      });
      if (!res.ok) return;
      const data = await res.json();
      setRecords(Array.isArray(data.records) ? data.records : []);
      if (data.summary) setSummary(data.summary);
      if (typeof data.syncedAt === 'string') setSyncedAt(data.syncedAt);
      setLatencyMs(Math.max(1, Math.round(performance.now() - t0)));
    } catch {
      // Ignore aborted / transient polling errors
    } finally {
      if (manual) setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    const syncIfVisible = () => {
      if (document.visibilityState === 'visible') {
        void syncNow(false);
      }
    };

    const timer = setInterval(syncIfVisible, 1500);
    window.addEventListener('focus', syncIfVisible);
    document.addEventListener('visibilitychange', syncIfVisible);
    return () => {
      clearInterval(timer);
      window.removeEventListener('focus', syncIfVisible);
      document.removeEventListener('visibilitychange', syncIfVisible);
      abortRef.current?.abort();
    };
  }, [syncNow]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return records.filter((r) => {
      if (filter !== 'all' && r.status !== filter) return false;
      if (!q) return true;
      return r.email.toLowerCase().includes(q);
    });
  }, [records, filter, search]);

  return (
    <>
      <PageHeader title="Opt-Out History" />
      <main className="p-6 space-y-6">
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <Card className="glass-surface glass-interactive">
            <CardContent className="p-5 flex items-center justify-between">
              <div>
                <p className="text-xs font-medium text-muted-foreground uppercase tracking-wider">
                  Total Preference Records
                </p>
                <p className="text-2xl font-bold text-foreground mt-1.5 tracking-tight">
                  {summary.total}
                </p>
              </div>
              <div className="p-2.5 rounded-xl bg-primary/10 border border-primary/20 text-primary">
                <Users className="w-5 h-5" />
              </div>
            </CardContent>
          </Card>

          <Card className="glass-surface glass-interactive">
            <CardContent className="p-5 flex items-center justify-between">
              <div>
                <p className="text-xs font-medium text-muted-foreground uppercase tracking-wider">
                  Currently Opted Out
                </p>
                <p className="text-2xl font-bold text-rose-600 dark:text-rose-400 mt-1.5 tracking-tight">
                  {summary.optedOut}
                </p>
              </div>
              <div className="p-2.5 rounded-xl bg-rose-500/10 border border-rose-500/20 text-rose-500">
                <ShieldAlert className="w-5 h-5" />
              </div>
            </CardContent>
          </Card>

          <Card className="glass-surface glass-interactive">
            <CardContent className="p-5 flex items-center justify-between">
              <div>
                <p className="text-xs font-medium text-muted-foreground uppercase tracking-wider">
                  Currently Opted In
                </p>
                <p className="text-2xl font-bold text-emerald-600 dark:text-emerald-400 mt-1.5 tracking-tight">
                  {summary.optedIn}
                </p>
              </div>
              <div className="p-2.5 rounded-xl bg-emerald-500/10 border border-emerald-500/20 text-emerald-500">
                <ShieldCheck className="w-5 h-5" />
              </div>
            </CardContent>
          </Card>
        </div>

        <Card className="glass-surface">
          <CardContent className="p-0">
            <div className="p-5 flex flex-wrap items-center justify-between gap-3 border-b border-border/80">
              <div>
                <h3 className="text-sm font-semibold text-foreground">
                  Recipient Opt-Out &amp; Opt-In Audit Log
                </h3>
                <p className="text-xs text-muted-foreground mt-0.5 flex items-center gap-1.5">
                  <Clock className="w-3 h-3 text-emerald-500" />
                  <span>
                    Synced from PostgreSQL ({format(new Date(syncedAt), 'HH:mm:ss')}
                    {latencyMs !== null ? ` · ${latencyMs}ms` : ''})
                  </span>
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <div className="inline-flex items-center rounded-lg border border-border/80 bg-secondary/60 p-0.5 text-[11px]">
                  {(
                    [
                      { key: 'all', label: 'All' },
                      { key: 'OPT_OUT', label: 'OPT_OUT' },
                      { key: 'OPT_IN', label: 'OPT_IN' },
                    ] as const
                  ).map((opt) => {
                    const active = filter === opt.key;
                    return (
                      <button
                        key={opt.key}
                        type="button"
                        onClick={() => setFilter(opt.key)}
                        className={`px-2.5 py-1 rounded-md font-medium transition-all cursor-pointer ${
                          active
                            ? opt.key === 'OPT_OUT'
                              ? 'bg-rose-500/20 text-rose-600 dark:text-rose-300 shadow-xs'
                              : opt.key === 'OPT_IN'
                                ? 'bg-emerald-500/20 text-emerald-600 dark:text-emerald-300 shadow-xs'
                                : 'bg-background text-foreground shadow-xs'
                            : 'text-muted-foreground hover:text-foreground'
                        }`}
                      >
                        {opt.label}
                      </button>
                    );
                  })}
                </div>

                <div className="relative w-60">
                  <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-muted-foreground" />
                  <Input
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="Filter by email..."
                    className="pl-9 h-8 text-xs bg-secondary/60 border-border/80"
                  />
                </div>

                <button
                  type="button"
                  onClick={() => void syncNow(true)}
                  className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg border border-border/80 bg-secondary/60 hover:bg-accent hover:border-primary/35 text-xs font-medium text-foreground transition-all cursor-pointer"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin text-primary' : ''}`} />
                  Sync
                </button>
              </div>
            </div>

            <div className="max-h-[calc(100vh-22rem)] min-h-[320px] overflow-y-auto csl-scrollbar">
              <Table>
                <TableHeader>
                  <TableRow className="border-border/80 hover:bg-transparent">
                    <TableHead className="text-xs font-medium text-muted-foreground">Recipient Email</TableHead>
                    <TableHead className="text-xs font-medium text-muted-foreground">Current Status</TableHead>
                    <TableHead className="text-xs font-medium text-muted-foreground">Opted Out Date &amp; Time</TableHead>
                    <TableHead className="text-xs font-medium text-muted-foreground">Opted In Date &amp; Time</TableHead>
                    <TableHead className="text-xs font-medium text-muted-foreground text-right">Last Updated</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {filtered.length === 0 ? (
                    <TableRow className="border-border/80">
                      <TableCell colSpan={5} className="text-center py-14 text-muted-foreground text-sm">
                        No global preference records match the current filter.
                      </TableCell>
                    </TableRow>
                  ) : (
                    filtered.map((rec) => (
                      <TableRow key={rec.id} className="border-border/60 glass-row csl-virtual-row">
                        <TableCell>
                          <span className="text-[13px] font-medium text-foreground">{rec.email}</span>
                        </TableCell>
                        <TableCell>
                          {rec.status === 'OPT_OUT' ? (
                            <Badge className="bg-rose-500/15 text-rose-600 dark:text-rose-400 border-rose-500/25 text-[10px] font-semibold">
                              OPT_OUT
                            </Badge>
                          ) : (
                            <Badge className="bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border-emerald-500/25 text-[10px] font-semibold">
                              OPT_IN
                            </Badge>
                          )}
                        </TableCell>
                        <TableCell>{formatDateTimeCell(rec.optedOutAt)}</TableCell>
                        <TableCell>{formatDateTimeCell(rec.optedInAt)}</TableCell>
                        <TableCell className="text-right">
                          <span className="text-[12px] text-muted-foreground">
                            {format(new Date(rec.updatedAt), 'MMM d, yyyy · HH:mm:ss')}
                          </span>
                        </TableCell>
                      </TableRow>
                    ))
                  )}
                </TableBody>
              </Table>
            </div>

            <div className="px-5 py-3 border-t border-border/80 flex items-center justify-between text-[11px] text-muted-foreground">
              <span>
                {filtered.length} record{filtered.length !== 1 ? 's' : ''} shown
              </span>
              <span>Auto-refreshing every 1.5s</span>
            </div>
          </CardContent>
        </Card>
      </main>
    </>
  );
}
