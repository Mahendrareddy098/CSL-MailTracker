'use client';

import { memo } from 'react';
import { format } from 'date-fns';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { Badge } from '@/components/ui/badge';
import { DataTableShell } from '@/components/ui/data-table-shell';
import { Eye, MousePointerClick, ArrowUp, ArrowDown, ArrowUpDown } from 'lucide-react';
import { summarizeViews } from '@/components/view-category-badge';
import { classifyUrl } from '@/lib/ua-parser';
import type { Email, SortKey, SortDir, StatusFilter } from '@/lib/types';

type Props = {
  emails: Email[];
  search: string;
  onSearchChange: (val: string) => void;
  statusFilter?: StatusFilter;
  onStatusFilterChange?: (val: StatusFilter) => void;
  sortKey: SortKey;
  sortDir: SortDir;
  onToggleSort: (key: SortKey) => void;
  selectedEmailId: string | null;
  onSelectEmail: (id: string | null) => void;
};

function SortIcon({ active, dir }: { active: boolean; dir: SortDir }) {
  if (!active) return <ArrowUpDown className="w-3 h-3 opacity-30" />;
  return dir === 'desc' ? <ArrowDown className="w-3 h-3" /> : <ArrowUp className="w-3 h-3" />;
}

function SortableHead({ label, sortKeyVal, currentKey, dir, onToggle }: {
  label: string; sortKeyVal: SortKey; currentKey: SortKey; dir: SortDir; onToggle: (key: SortKey) => void;
}) {
  return (
    <TableHead>
      <button onClick={() => onToggle(sortKeyVal)} className="flex items-center gap-1 text-xs font-medium text-muted-foreground hover:text-foreground transition-colors">
        {label} <SortIcon active={currentKey === sortKeyVal} dir={dir} />
      </button>
    </TableHead>
  );
}

const EmailRow = memo(function EmailRow({
  email,
  selected,
  onSelect,
}: {
  email: Email;
  selected: boolean;
  onSelect: (id: string) => void;
}) {
  const summary = summarizeViews(email.views);
  const docClicks = email.clicks.filter((c) => classifyUrl(c.url) === 'document').length;
  const docCount = email.documents?.length ?? 0;
  const docViewsCount = (email.documents ?? []).reduce((sum, d) => sum + d.views.length, 0);
  const recList = email.recipients ?? [];
  const optedOutCount = recList.filter((r) => r.trackingStatus === 'OPT_OUT').length;
  const allOptedOut =
    email.deliveryMode === 'opt_out' ||
    (recList.length > 0 && optedOutCount === recList.length);
  const extraParts = [
    summary.appleProxy > 0 ? `${summary.appleProxy} apple` : null,
    summary.proxy > 0 ? `${summary.proxy} proxy` : null,
    summary.sender > 0 ? `${summary.sender} self` : null,
    summary.unknown > 0 ? `${summary.unknown} unknown` : null,
  ].filter(Boolean);

  return (
    <TableRow
      onClick={() => onSelect(email.id)}
      className={`border-border/70 cursor-pointer glass-row csl-virtual-row ${selected ? 'bg-primary/10' : ''}`}
    >
      <TableCell><p className="text-[13px] font-medium text-foreground truncate max-w-[200px]">{email.subject}</p></TableCell>
      <TableCell><p className="text-[13px] text-muted-foreground truncate max-w-[160px]">{email.recipient}</p></TableCell>
      <TableCell><p className="text-[13px] text-muted-foreground">{format(new Date(email.createdAt), 'MMM d, HH:mm')}</p></TableCell>
      <TableCell>
        <div className="flex items-center gap-1.5">
          <Eye className="w-3.5 h-3.5 text-primary" />
          <span className="text-[13px] font-semibold text-foreground">{summary.opens}</span>
          {extraParts.length > 0 && (
            <span className="text-[10px] text-muted-foreground">({extraParts.join(', ')})</span>
          )}
        </div>
      </TableCell>
      <TableCell>
        <div className="flex items-center gap-1">
          <MousePointerClick className="w-3.5 h-3.5 text-muted-foreground/80" />
          <span className="text-[13px] font-medium text-foreground">{email.clicks.length}</span>
          {docClicks > 0 && (
            <span className="text-[10px] text-blue-700 dark:text-blue-400">({docClicks} doc)</span>
          )}
          {docCount > 0 && (
            <span className="text-[10px] text-indigo-700 dark:text-indigo-400">
              · {docViewsCount > 0 ? `${docViewsCount} doc view${docViewsCount !== 1 ? 's' : ''}` : `${docCount} doc`}
            </span>
          )}
        </div>
      </TableCell>
      <TableCell className="text-right">
        <div className="inline-flex items-center justify-end gap-1.5">
          {allOptedOut ? (
            <Badge className="bg-rose-500/15 text-rose-700 dark:text-rose-400 border-rose-500/25 hover:bg-rose-500/20 text-[10px] font-semibold">
              OPT_OUT
            </Badge>
          ) : summary.opens > 0 ? (
            <Badge className="bg-emerald-500/15 text-emerald-700 dark:text-emerald-400 border-emerald-500/25 hover:bg-emerald-500/20 text-[10px]">Opened</Badge>
          ) : docViewsCount > 0 ? (
            <Badge className="bg-indigo-500/15 text-indigo-700 dark:text-indigo-400 border-indigo-500/25 hover:bg-indigo-500/20 text-[10px]">Doc Viewed</Badge>
          ) : email.clicks.length > 0 ? (
            <Badge className="bg-blue-500/15 text-blue-700 dark:text-blue-400 border-blue-500/25 hover:bg-blue-500/20 text-[10px]">Clicked</Badge>
          ) : summary.appleProxy > 0 ? (
            <Badge variant="secondary" className="text-violet-700 dark:text-violet-400 bg-violet-500/15 border-violet-500/25 text-[10px]">Apple Prefetch</Badge>
          ) : summary.sender > 0 || summary.unknown > 0 ? (
            <Badge variant="secondary" className="text-sky-700 dark:text-sky-400 bg-sky-500/15 border-sky-500/25 text-[10px]">Unverified</Badge>
          ) : (
            <Badge variant="secondary" className="text-[10px]">Not Opened</Badge>
          )}
          {!allOptedOut && optedOutCount > 0 && (
            <Badge className="bg-rose-500/15 text-rose-700 dark:text-rose-400 border-rose-500/25 text-[9px] px-1.5 py-0 font-semibold">
              +{optedOutCount} OPT_OUT
            </Badge>
          )}
        </div>
      </TableCell>
    </TableRow>
  );
});

export function EmailList({
  emails,
  search,
  onSearchChange,
  statusFilter = 'all',
  onStatusFilterChange,
  sortKey,
  sortDir,
  onToggleSort,
  selectedEmailId,
  onSelectEmail,
}: Props) {
  const filterControls = onStatusFilterChange ? (
    <div className="inline-flex items-center rounded-md border border-border bg-secondary/50 p-0.5 text-[11px]">
      {(
        [
          { key: 'all', label: 'All' },
          { key: 'tracked', label: 'Tracked' },
          { key: 'opt_out', label: 'OPT_OUT' },
        ] as const
      ).map((opt) => {
        const active = statusFilter === opt.key;
        return (
          <button
            key={opt.key}
            type="button"
            onClick={() => onStatusFilterChange(opt.key)}
            className={`px-2.5 py-1 rounded-sm font-medium transition-colors ${
              active
                ? opt.key === 'opt_out'
                  ? 'bg-rose-500/20 text-rose-300'
                  : 'bg-background text-foreground shadow-sm'
                : 'text-muted-foreground hover:text-foreground'
            }`}
          >
            {opt.label}
          </button>
        );
      })}
    </div>
  ) : undefined;

  return (
    <DataTableShell
      title="Tracked Emails"
      subtitle="All emails with embedded tracker"
      search={search}
      onSearchChange={onSearchChange}
      headerExtra={filterControls}
      count={emails.length}
      countLabel="email"
    >
      <Table>
        <TableHeader>
          <TableRow className="border-border hover:bg-transparent">
            <SortableHead label="Subject" sortKeyVal="subject" currentKey={sortKey} dir={sortDir} onToggle={onToggleSort} />
            <SortableHead label="Recipient" sortKeyVal="recipient" currentKey={sortKey} dir={sortDir} onToggle={onToggleSort} />
            <SortableHead label="Sent" sortKeyVal="createdAt" currentKey={sortKey} dir={sortDir} onToggle={onToggleSort} />
            <SortableHead label="Views" sortKeyVal="views" currentKey={sortKey} dir={sortDir} onToggle={onToggleSort} />
            <TableHead className="text-xs font-medium text-muted-foreground">Clicks</TableHead>
            <TableHead className="text-xs font-medium text-muted-foreground text-right">Status</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {emails.length === 0 ? (
            <TableRow className="border-border">
              <TableCell colSpan={6} className="text-center py-12 text-muted-foreground text-sm">No emails found.</TableCell>
            </TableRow>
          ) : (
            emails.map((email) => (
              <EmailRow
                key={email.id}
                email={email}
                selected={selectedEmailId === email.id}
                onSelect={(id) => onSelectEmail(selectedEmailId === id ? null : id)}
              />
            ))
          )}
        </TableBody>
      </Table>
    </DataTableShell>
  );
}
