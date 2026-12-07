'use client';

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
import type { Email, SortKey, SortDir } from '@/lib/types';

type Props = {
  emails: Email[];
  search: string;
  onSearchChange: (val: string) => void;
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

export function EmailList({ emails, search, onSearchChange, sortKey, sortDir, onToggleSort, selectedEmailId, onSelectEmail }: Props) {
  return (
    <DataTableShell title="Tracked Emails" subtitle="All emails with embedded tracker" search={search} onSearchChange={onSearchChange} count={emails.length} countLabel="email">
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
            emails.map((email) => {
              const summary = summarizeViews(email.views);
              const docClicks = email.clicks.filter((c) => classifyUrl(c.url) === 'document').length;
              const extraParts = [
                summary.proxy > 0 ? `${summary.proxy} proxy` : null,
                summary.sender > 0 ? `${summary.sender} self` : null,
                summary.unknown > 0 ? `${summary.unknown} unknown` : null,
              ].filter(Boolean);

              return (
                <TableRow
                  key={email.id}
                  onClick={() => onSelectEmail(selectedEmailId === email.id ? null : email.id)}
                  className={`border-border cursor-pointer transition-colors ${selectedEmailId === email.id ? 'bg-accent/50' : ''}`}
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
                      <MousePointerClick className="w-3.5 h-3.5 text-muted-foreground/70" />
                      <span className="text-[13px] font-medium text-foreground">{email.clicks.length}</span>
                      {docClicks > 0 && (
                        <span className="text-[10px] text-blue-400">({docClicks} doc)</span>
                      )}
                    </div>
                  </TableCell>
                  <TableCell className="text-right">
                    {summary.opens > 0 ? (
                      <Badge className="bg-emerald-500/15 text-emerald-400 border-emerald-500/20 hover:bg-emerald-500/20 text-[10px]">Opened</Badge>
                    ) : email.clicks.length > 0 ? (
                      <Badge className="bg-blue-500/15 text-blue-400 border-blue-500/20 hover:bg-blue-500/20 text-[10px]">Clicked</Badge>
                    ) : summary.sender > 0 || summary.unknown > 0 ? (
                      <Badge variant="secondary" className="text-sky-400 bg-sky-500/10 border-sky-500/20 text-[10px]">Unverified</Badge>
                    ) : (
                      <Badge variant="secondary" className="text-[10px]">Not Opened</Badge>
                    )}
                  </TableCell>
                </TableRow>
              );
            })
          )}
        </TableBody>
      </Table>
    </DataTableShell>
  );
}
