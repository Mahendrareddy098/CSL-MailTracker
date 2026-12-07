'use client';

import { useState, useMemo } from 'react';
import { format } from 'date-fns';
import { Card, CardContent } from '@/components/ui/card';
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from '@/components/ui/table';
import { Badge } from '@/components/ui/badge';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Separator } from '@/components/ui/separator';
import { X, Globe, Eye, Copy, Check, MousePointerClick, Link as LinkIcon, AlertTriangle, FileText, Mail } from 'lucide-react';
import { parseBrowser, parseOS, parseDevice, formatRelativeTime, classifyUrl, classifyView, isCountedOpen } from '@/lib/ua-parser';
import { ViewCategoryBadge, summarizeViews } from '@/components/view-category-badge';
import type { Email, IpGroup, ClickLog } from '@/lib/types';

function CopyButton({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      onClick={() => { navigator.clipboard.writeText(text); setCopied(true); setTimeout(() => setCopied(false), 2000); }}
      className="p-1 rounded hover:bg-accent text-muted-foreground hover:text-foreground transition-colors"
    >
      {copied ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
    </button>
  );
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/**
 * Formats the email's recipient field for display in Who Opened, All Views, and Clicks.
 * For single-recipient emails, shows the exact address. For multi-recipient emails on
 * a shared pixel, avoids falsely attributing an individual open to all recipients.
 */
function getRecipientDisplay(recipient: string): {
  label: string;
  title: string;
  isShared: boolean;
  isUnknown: boolean;
} {
  const parts = recipient
    .split(',')
    .map((s) => s.trim())
    .filter((s) => s && s.includes('@'));
  if (parts.length === 1) {
    return { label: parts[0], title: parts[0], isShared: false, isUnknown: false };
  }
  if (parts.length > 1) {
    return {
      label: `Shared (${parts.length} recipients)`,
      title: parts.join(', '),
      isShared: true,
      isUnknown: false,
    };
  }
  return { label: 'Recipient unknown', title: 'Recipient unknown', isShared: false, isUnknown: true };
}

/** Returns true when ANY recipient address is a Microsoft-hosted service. */
function hasOutlookRecipient(recipient: string): boolean {
  const OUTLOOK_DOMAINS = ['outlook.com', 'hotmail.com', 'live.com', 'msn.com', 'live.co.uk'];
  const addresses = recipient.split(',').map((s) => s.trim().toLowerCase());
  return addresses.some((addr) =>
    OUTLOOK_DOMAINS.some((d) => addr.endsWith('@' + d) || addr.endsWith('.' + d))
  );
}

function OutlookBadge() {
  return (
    <span className="inline-flex items-center gap-1 text-[10px] text-amber-600 dark:text-amber-400 bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 rounded px-1.5 py-0.5 font-medium">
      <AlertTriangle className="w-3 h-3 flex-shrink-0" aria-hidden="true" />
      Outlook recipient - image proxy may limit view accuracy
    </span>
  );
}

function UrlTypeBadge({ url }: { url: string }) {
  const kind = classifyUrl(url);
  if (kind === 'document') {
    return (
      <Badge variant="secondary" className="text-[9px] font-medium px-1.5 py-0 gap-0.5 bg-blue-500/10 text-blue-400 border-blue-500/20">
        <FileText className="w-2.5 h-2.5" />
        doc
      </Badge>
    );
  }
  return (
    <Badge variant="secondary" className="text-[9px] font-medium px-1.5 py-0">
      link
    </Badge>
  );
}

// ---------------------------------------------------------------------------
// Sub-components
// ---------------------------------------------------------------------------

function renderRecipientCell(
  specificAddress: string | null | undefined,
  fallback: { label: string; title: string; isShared: boolean; isUnknown: boolean },
  fontWeight = ''
) {
  if (specificAddress) {
    return (
      <span className={`text-[12px] text-foreground ${fontWeight} truncate`} title={specificAddress}>
        {specificAddress}
      </span>
    );
  }
  if (fallback.isUnknown || fallback.isShared) {
    return (
      <span className="text-[11px] text-muted-foreground italic truncate" title={fallback.title}>
        {fallback.label}
      </span>
    );
  }
  return (
    <span className={`text-[12px] text-foreground ${fontWeight} truncate`} title={fallback.title}>
      {fallback.label}
    </span>
  );
}

function RecipientStatusList({ email }: { email: Email }) {
  const recipients = email.recipients ?? [];
  if (recipients.length <= 1) return null;

  const hasAttributedEvents =
    email.views.some((v) => Boolean(v.recipientId)) ||
    email.clicks.some((c) => Boolean(c.recipientId));
  const isSharedPixelMode =
    !hasAttributedEvents &&
    (email.deliveryMode === 'shared_pixel' || !email.deliveryMode);

  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
        <h4 className="text-xs font-semibold text-foreground flex items-center gap-1.5">
          <Mail className="w-3.5 h-3.5 text-primary" />
          Recipient Activity
          <span className="text-muted-foreground font-normal">({recipients.length} recipients)</span>
        </h4>
        {email.deliveryMode === 'smtp' && (
          <Badge variant="secondary" className="text-[10px]">
            SMTP · Shared To/Cc · Individual tracking
          </Badge>
        )}
        {email.deliveryMode === 'gmail_api' && (
          <Badge variant="secondary" className="text-[10px]">
            Gmail API fallback · 1-on-1 copies
          </Badge>
        )}
        {isSharedPixelMode && (
          <Badge variant="secondary" className="text-[10px] text-amber-500">
            Shared pixel · No individual attribution
          </Badge>
        )}
      </div>

      {isSharedPixelMode && (
        <p className="text-[11px] text-muted-foreground mb-2.5 rounded-md border border-border bg-secondary/20 px-3 py-2">
          Sent with a single shared tracking pixel. Opens and clicks below cannot be attributed to individual recipients unless SMTP or Gmail API group delivery is used.
        </p>
      )}

      <div className="space-y-1.5">
        {recipients.map((rec) => {
          const allRecViews = email.views
            .filter((v) => v.recipientId === rec.id)
            .sort((a, b) => new Date(b.viewedAt).getTime() - new Date(a.viewedAt).getTime());
          const countedViews = allRecViews.filter((v) => isCountedOpen(v));
          const recClicks = email.clicks
            .filter((c) => c.recipientId === rec.id)
            .sort((a, b) => new Date(b.clickedAt).getTime() - new Date(a.clickedAt).getTime());
          const opened = countedViews.length > 0;
          const clicked = recClicks.length > 0;
          const latestView = countedViews[0] ?? null;
          const latestTime = latestView
            ? latestView.viewedAt
            : recClicks[0]
              ? recClicks[0].clickedAt
              : null;
          const latestCategory = latestView ? classifyView(latestView) : null;

          return (
            <div
              key={rec.id}
              className="flex flex-col gap-1 rounded-md border border-border bg-secondary/25 px-3 py-2"
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <Mail className="w-3.5 h-3.5 text-primary/60 flex-shrink-0" />
                  <span className="text-[12px] text-foreground font-medium truncate">{rec.address}</span>
                  <Badge variant="secondary" className="text-[9px] px-1.5 py-0 uppercase">{rec.type}</Badge>
                  <span className="text-[10px] text-muted-foreground/70 font-mono truncate hidden sm:inline" title={`Tracking ID: ${rec.id}`}>
                    {rec.id}
                  </span>
                  {rec.deliveryStatus === 'failed' && (
                    <Badge className="bg-red-500/15 text-red-400 border-red-500/20 text-[9px] px-1.5 py-0" title={rec.deliveryError || undefined}>
                      Delivery failed
                    </Badge>
                  )}
                </div>
                <div className="flex items-center gap-2 flex-shrink-0">
                  {!isSharedPixelMode && (opened || clicked) && (
                    <span className="text-[11px] text-muted-foreground">
                      {countedViews.length} open{countedViews.length !== 1 ? 's' : ''}
                      {clicked ? ` · ${recClicks.length} click${recClicks.length !== 1 ? 's' : ''}` : ''}
                    </span>
                  )}
                  {isSharedPixelMode ? (
                    <Badge variant="secondary" className="text-[10px]">Shared</Badge>
                  ) : opened ? (
                    <Badge className="bg-emerald-500/15 text-emerald-400 border-emerald-500/20 text-[10px]">Opened</Badge>
                  ) : clicked ? (
                    <Badge className="bg-blue-500/15 text-blue-400 border-blue-500/20 text-[10px]">Clicked</Badge>
                  ) : (
                    <Badge variant="secondary" className="text-[10px]">Not Opened</Badge>
                  )}
                </div>
              </div>
              {!isSharedPixelMode && latestView && (
                <div className="flex flex-wrap items-center gap-2 pl-5 text-[10px] text-muted-foreground">
                  {latestCategory && <ViewCategoryBadge category={latestCategory} userAgent={latestView.userAgent || ''} />}
                  {latestView.ipAddress && <span className="font-mono">{latestView.ipAddress}</span>}
                  <span>{parseBrowser(latestView.userAgent || '')}</span>
                  <span>{parseOS(latestView.userAgent || '')}</span>
                  <span>{parseDevice(latestView.userAgent || '')}</span>
                  {latestTime && <span>· {format(new Date(latestTime), 'HH:mm:ss')} ({formatRelativeTime(latestTime)})</span>}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

function ViewsTable({ email }: { email: Email }) {
  const sortedViews = useMemo(
    () => [...email.views].sort((a, b) => new Date(b.viewedAt).getTime() - new Date(a.viewedAt).getTime()),
    [email.views]
  );
  const summary = useMemo(() => summarizeViews(sortedViews), [sortedViews]);
  if (email.views.length === 0) return null;

  const fallbackRecipient = getRecipientDisplay(email.recipient);

  return (
    <div>
      <h4 className="text-xs font-semibold text-foreground mb-3 flex flex-wrap items-center gap-1.5">
        <Eye className="w-3.5 h-3.5 text-primary" />
        All Views
        <span className="text-muted-foreground font-normal">({email.views.length})</span>
        {summary.directClient > 0 && (
          <span className="text-[9px] text-emerald-400 font-normal">({summary.directClient} direct)</span>
        )}
        {summary.imageProxy > 0 && (
          <span className="text-[9px] text-amber-400 font-normal">({summary.imageProxy} image proxy)</span>
        )}
        {summary.proxy > 0 && (
          <span className="text-[9px] text-amber-500 font-normal">({summary.proxy} sender proxy)</span>
        )}
        {summary.sender > 0 && (
          <span className="text-[9px] text-sky-400 font-normal">({summary.sender} self-open)</span>
        )}
        {summary.unknown > 0 && (
          <span className="text-[9px] text-muted-foreground font-normal">({summary.unknown} unknown)</span>
        )}
      </h4>
      <div className="border border-border rounded-lg overflow-hidden">
        <Table>
          <TableHeader>
            <TableRow className="border-border hover:bg-transparent">
              <TableHead className="text-[11px] font-medium text-muted-foreground h-8">#</TableHead>
              <TableHead className="text-[11px] font-medium text-muted-foreground h-8">Recipient</TableHead>
              <TableHead className="text-[11px] font-medium text-muted-foreground h-8">Type</TableHead>
              <TableHead className="text-[11px] font-medium text-muted-foreground h-8">IP Address</TableHead>
              <TableHead className="text-[11px] font-medium text-muted-foreground h-8">Browser</TableHead>
              <TableHead className="text-[11px] font-medium text-muted-foreground h-8">OS</TableHead>
              <TableHead className="text-[11px] font-medium text-muted-foreground h-8">Device</TableHead>
              <TableHead className="text-[11px] font-medium text-muted-foreground h-8 text-right">Time</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {sortedViews.map((view, i) => {
              const ua = view.userAgent || '';
              const category = classifyView(view);
              const isNonOpen = category === 'sender' || category === 'unknown';
              const isSenderInitiated = category === 'proxy' || category === 'sender';
              const recipientTitle = view.recipientAddress
                ? `Triggered while viewing the copy sent to ${view.recipientAddress}`
                : undefined;
              const browserDisplay =
                category === 'proxy' && view.browser === 'Sender proxy'
                  ? 'Sender proxy'
                  : parseBrowser(ua);
              return (
                <TableRow key={view.id} className={`border-border ${isNonOpen || category === 'proxy' ? 'opacity-75' : ''}`}>
                  <TableCell className="text-[11px] text-muted-foreground font-mono py-2">{sortedViews.length - i}</TableCell>
                  <TableCell className="py-2">
                    <div className="flex items-center gap-1.5 min-w-0 max-w-[180px]">
                      <Mail className="w-3 h-3 text-primary/60 flex-shrink-0" />
                      {isSenderInitiated ? (
                        <span
                          className="text-[11px] text-muted-foreground italic truncate"
                          title={recipientTitle}
                        >
                          {category === 'proxy' ? 'Sender (Sent folder)' : 'Sender (Self-open)'}
                        </span>
                      ) : (
                        renderRecipientCell(view.recipientAddress, fallbackRecipient)
                      )}
                    </div>
                  </TableCell>
                  <TableCell className="py-2">
                    <ViewCategoryBadge category={category} userAgent={ua} />
                  </TableCell>
                  <TableCell className="py-2">
                    <div className="flex items-center gap-1.5">
                      <Globe className="w-3 h-3 text-muted-foreground/50 flex-shrink-0" />
                      <span className="text-[12px] text-foreground font-mono">{view.ipAddress || '—'}</span>
                    </div>
                  </TableCell>
                  <TableCell className="text-[12px] text-muted-foreground py-2">{browserDisplay}</TableCell>
                  <TableCell className="py-2"><Badge variant="secondary" className="text-[9px] font-medium px-1.5 py-0">{parseOS(ua)}</Badge></TableCell>
                  <TableCell className="text-[12px] text-muted-foreground py-2">{parseDevice(ua)}</TableCell>
                  <TableCell className="text-right py-2">
                    <span className="text-[12px] text-foreground font-medium">{format(new Date(view.viewedAt), 'HH:mm:ss')}</span>
                    <span className="text-[10px] text-muted-foreground ml-1.5">{formatRelativeTime(view.viewedAt)}</span>
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </div>
    </div>
  );
}

function ClicksTable({ clicks, recipient }: { clicks: ClickLog[]; recipient: string }) {
  const sorted = useMemo(
    () => [...clicks].sort((a, b) => new Date(b.clickedAt).getTime() - new Date(a.clickedAt).getTime()),
    [clicks]
  );
  const byUrl = useMemo(() => {
    const map = new Map<string, { count: number; last: Date }>();
    for (const c of clicks) {
      const existing = map.get(c.url);
      const t = new Date(c.clickedAt);
      if (existing) {
        existing.count++;
        if (t > existing.last) existing.last = t;
      } else {
        map.set(c.url, { count: 1, last: t });
      }
    }
    return Array.from(map.entries()).sort((a, b) => b[1].count - a[1].count);
  }, [clicks]);
  if (clicks.length === 0) return null;

  const fallbackRecipient = getRecipientDisplay(recipient);

  return (
    <div>
      <h4 className="text-xs font-semibold text-foreground mb-3 flex items-center gap-1.5">
        <MousePointerClick className="w-3.5 h-3.5 text-primary" />
        Link &amp; Document Clicks
        <span className="text-muted-foreground font-normal">({clicks.length})</span>
      </h4>

      {/* Summary by URL */}
      <div className="mb-3 space-y-1">
        {byUrl.map(([url, { count, last }]) => (
          <div key={url} className="flex items-center justify-between gap-2 rounded-md bg-secondary/40 px-3 py-2">
            <div className="flex items-center gap-1.5 min-w-0">
              <LinkIcon className="w-3 h-3 text-muted-foreground/60 flex-shrink-0" />
              <span className="text-[11px] text-foreground truncate max-w-[220px]" title={url}>{url}</span>
              <UrlTypeBadge url={url} />
            </div>
            <div className="flex items-center gap-3 flex-shrink-0">
              <Badge variant="secondary" className="text-[10px] px-1.5 py-0">{count} click{count !== 1 ? 's' : ''}</Badge>
              <span className="text-[10px] text-muted-foreground">{formatRelativeTime(last)}</span>
            </div>
          </div>
        ))}
      </div>

      {/* Full click log */}
      <div className="border border-border rounded-lg overflow-hidden">
        <Table>
          <TableHeader>
            <TableRow className="border-border hover:bg-transparent">
              <TableHead className="text-[11px] font-medium text-muted-foreground h-8">Recipient</TableHead>
              <TableHead className="text-[11px] font-medium text-muted-foreground h-8">URL</TableHead>
              <TableHead className="text-[11px] font-medium text-muted-foreground h-8">Type</TableHead>
              <TableHead className="text-[11px] font-medium text-muted-foreground h-8">Browser</TableHead>
              <TableHead className="text-[11px] font-medium text-muted-foreground h-8">OS</TableHead>
              <TableHead className="text-[11px] font-medium text-muted-foreground h-8">Device</TableHead>
              <TableHead className="text-[11px] font-medium text-muted-foreground h-8 text-right">Time</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {sorted.map((click) => {
              const ua = click.userAgent || '';
              const shortUrl = (() => { try { return new URL(click.url).hostname; } catch { return click.url.slice(0, 30); } })();
              return (
                <TableRow key={click.id} className="border-border">
                  <TableCell className="py-2">
                    <div className="flex items-center gap-1.5 min-w-0 max-w-[150px]">
                      <Mail className="w-3 h-3 text-primary/60 flex-shrink-0" />
                      {renderRecipientCell(click.recipientAddress, fallbackRecipient)}
                    </div>
                  </TableCell>
                  <TableCell className="py-2">
                    <span className="text-[11px] text-foreground font-mono" title={click.url}>{shortUrl}</span>
                  </TableCell>
                  <TableCell className="py-2">
                    <UrlTypeBadge url={click.url} />
                  </TableCell>
                  <TableCell className="text-[12px] text-muted-foreground py-2">{parseBrowser(ua)}</TableCell>
                  <TableCell className="py-2"><Badge variant="secondary" className="text-[9px] font-medium px-1.5 py-0">{parseOS(ua)}</Badge></TableCell>
                  <TableCell className="py-2"><Badge variant="secondary" className="text-[9px] font-medium px-1.5 py-0">{parseDevice(ua)}</Badge></TableCell>
                  <TableCell className="text-right py-2">
                    <span className="text-[12px] text-foreground font-medium">{format(new Date(click.clickedAt), 'HH:mm:ss')}</span>
                    <span className="text-[10px] text-muted-foreground ml-1.5">{formatRelativeTime(click.clickedAt)}</span>
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </div>
    </div>
  );
}

function formatDocBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1).replace(/\.0$/, '')} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1).replace(/\.0$/, '')} MB`;
}

function formatDurationSeconds(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return '< 1s';
  if (seconds < 60) return `${seconds}s`;
  const mins = Math.floor(seconds / 60);
  const rem = seconds % 60;
  return rem > 0 ? `${mins}m ${rem}s` : `${mins}m`;
}

function DocumentTrackingSection({ email }: { email: Email }) {
  const docs = email.documents ?? [];
  if (docs.length === 0) return null;

  const fallbackRecipient = getRecipientDisplay(email.recipient);

  return (
    <div className="space-y-3">
      <h4 className="text-xs font-semibold text-foreground flex items-center gap-1.5">
        <FileText className="w-3.5 h-3.5 text-primary" />
        Attached Documents (Tracked)
        <span className="text-muted-foreground font-normal">({docs.length})</span>
      </h4>
      {docs.map((doc) => {
        const downloads = doc.views.filter((v) => v.downloaded).length;
        const rows = doc.links.map((link) => {
          const linkViews = doc.views.filter((v) => v.linkId === link.id);
          const latest = linkViews[0] ?? null;
          const totalDuration = linkViews.reduce((max, v) => Math.max(max, v.durationSeconds), 0);
          const didDownload = linkViews.some((v) => v.downloaded);
          return {
            link,
            viewsCount: linkViews.length,
            latest,
            totalDuration,
            didDownload,
          };
        });

        return (
          <div key={doc.id} className="rounded-lg border border-border bg-secondary/20 p-3 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <FileText className="w-3.5 h-3.5 text-blue-400 flex-shrink-0" />
                <span className="text-[12px] font-medium text-foreground truncate">{doc.filename}</span>
                <Badge variant="secondary" className="text-[9px] px-1.5 py-0">{formatDocBytes(doc.sizeBytes)}</Badge>
              </div>
              <div className="flex items-center gap-2 text-[11px] text-muted-foreground">
                <span>{doc.views.length} view{doc.views.length !== 1 ? 's' : ''}</span>
                <span>·</span>
                <span>{downloads} download{downloads !== 1 ? 's' : ''}</span>
              </div>
            </div>

            <div className="space-y-1.5">
              {rows.map(({ link, viewsCount, latest, totalDuration, didDownload }) => (
                <div
                  key={link.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border bg-card/60 px-2.5 py-1.5"
                >
                  <div className="flex items-center gap-1.5 min-w-0">
                    {renderRecipientCell(link.recipientAddress, fallbackRecipient)}
                  </div>
                  <div className="flex flex-wrap items-center gap-2 text-[10px]">
                    {viewsCount > 0 ? (
                      <>
                        <span className="text-muted-foreground">
                          {viewsCount} view{viewsCount !== 1 ? 's' : ''} · {formatDurationSeconds(totalDuration)}
                        </span>
                        {latest?.browser && (
                          <span className="text-muted-foreground">
                            {latest.browser}{latest.os ? ` / ${latest.os}` : ''}
                          </span>
                        )}
                        {didDownload ? (
                          <Badge className="bg-indigo-500/15 text-indigo-400 border-indigo-500/20 text-[9px] px-1.5 py-0">
                            Downloaded
                          </Badge>
                        ) : (
                          <Badge className="bg-emerald-500/15 text-emerald-400 border-emerald-500/20 text-[9px] px-1.5 py-0">
                            Viewed
                          </Badge>
                        )}
                        {latest?.viewedAt && (
                          <span className="text-muted-foreground">
                            {format(new Date(latest.viewedAt), 'HH:mm:ss')} ({formatRelativeTime(latest.viewedAt)})
                          </span>
                        )}
                      </>
                    ) : (
                      <Badge variant="secondary" className="text-[9px] px-1.5 py-0">Not Viewed</Badge>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>
        );
      })}
    </div>
  );
}

/**
 * Who Opened section.
 *
 * Each IpGroup represents a unique IP that loaded the tracking pixel.
 * Because emails are now created one-per-recipient, email.recipient is a
 * single address and all views on this email belong to that recipient.
 * For old records where recipient was a comma-joined list (or is unknown),
 * we fall back to "Recipient unknown".
 */
// ---------------------------------------------------------------------------
// Main exported component
// ---------------------------------------------------------------------------

export function EmailDetail({ email, ipGroups, onClose }: { email: Email; ipGroups: IpGroup[]; onClose: () => void }) {
  const countedViews = email.views.filter((v) => isCountedOpen(v));
  const docActivityTimes = (email.documents ?? []).flatMap((d) =>
    d.views.map((dv) => new Date(dv.viewedAt).getTime()),
  );
  const activityTimes = [
    ...countedViews.map((v) => new Date(v.viewedAt).getTime()),
    ...email.clicks.map((c) => new Date(c.clickedAt).getTime()),
    ...docActivityTimes,
  ];
  const lastView = activityTimes.length > 0 ? new Date(Math.max(...activityTimes)) : null;
  const summary = useMemo(() => summarizeViews(email.views), [email.views]);

  return (
    <Card className="bg-card border-border">
      <CardContent className="p-0">
        <div className="p-5 border-b border-border">
          <div className="flex items-start justify-between">
            <div className="flex-1 min-w-0 pr-4">
              <h2 className="text-sm font-bold text-foreground truncate">{email.subject}</h2>
              <p className="text-xs text-muted-foreground mt-0.5">From: <span className="text-foreground font-medium">{email.sender}</span></p>
              <p className="text-xs text-muted-foreground mt-1">To: {email.recipient} &middot; {format(new Date(email.createdAt), 'MMM d, yyyy HH:mm')}</p>
              {hasOutlookRecipient(email.recipient) && (
                <div className="mt-1.5"><OutlookBadge /></div>
              )}
              <div className="flex items-center gap-1 mt-1.5">
                <span className="text-[10px] text-muted-foreground font-mono">{email.id}</span>
                <CopyButton text={email.id} />
              </div>
            </div>
            <button onClick={onClose} className="p-1.5 rounded-md hover:bg-accent text-muted-foreground hover:text-foreground transition-colors">
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="grid grid-cols-4 gap-3 mt-4">
            {[
              { icon: <Eye className="w-4 h-4 text-primary" />, value: summary.opens, label: 'Opens' },
              { icon: <Globe className="w-4 h-4 text-primary" />, value: ipGroups.length, label: 'Unique IPs' },
              { icon: <MousePointerClick className="w-4 h-4 text-primary" />, value: email.clicks.length, label: 'Clicks' },
              { icon: null, value: lastView ? format(lastView, 'HH:mm') : '—', label: 'Last Activity' },
            ].map((stat) => (
              <div key={stat.label} className="bg-secondary/50 rounded-lg p-3 text-center">
                <div className={`flex items-center justify-center gap-1.5 ${stat.icon ? 'text-lg' : 'text-sm'} font-bold text-foreground`}>
                  {stat.icon}
                  {stat.value}
                </div>
                <p className="text-[10px] text-muted-foreground mt-0.5">{stat.label}</p>
              </div>
            ))}
          </div>

          {summary.total > 0 && (
            <div className="mt-3 space-y-1">
              <div className="flex flex-wrap items-center gap-3 text-[11px] text-muted-foreground">
                <span>Direct: <strong className="text-emerald-400">{summary.directClient}</strong></span>
                {summary.imageProxy > 0 && (
                  <span>Image proxy: <strong className="text-amber-400">{summary.imageProxy}</strong></span>
                )}
                <span>Sender proxy: <strong className="text-amber-500">{summary.proxy}</strong></span>
                <span>Possible self-open: <strong className="text-sky-400">{summary.sender}</strong></span>
                <span>Unknown: <strong className="text-foreground">{summary.unknown}</strong></span>
              </div>
              {summary.imageProxy > 0 && (
                <p className="text-[10px] text-muted-foreground">
                  Image proxy hits come from Gmail or Outlook image servers and do not guarantee a human opened the email.
                </p>
              )}
            </div>
          )}
        </div>

        <ScrollArea className="h-[500px]">
          <div className="p-5 space-y-5">
            {(email.recipients?.length ?? 0) > 1 && (
              <RecipientStatusList email={email} />
            )}

            {(email.documents?.length ?? 0) > 0 && (
              <>
                {(email.recipients?.length ?? 0) > 1 && <Separator className="bg-border" />}
                <DocumentTrackingSection email={email} />
              </>
            )}

            {email.clicks.length > 0 && (
              <>
                {((email.recipients?.length ?? 0) > 1 || (email.documents?.length ?? 0) > 0) && (
                  <Separator className="bg-border" />
                )}
                <ClicksTable clicks={email.clicks} recipient={email.recipient} />
              </>
            )}

            {email.views.length > 0 && (
              <>
                {((email.recipients?.length ?? 0) > 1 || (email.documents?.length ?? 0) > 0 || email.clicks.length > 0) && (
                  <Separator className="bg-border" />
                )}
                <ViewsTable email={email} />
              </>
            )}

            {email.views.length === 0 && email.clicks.length === 0 && (email.documents?.length ?? 0) === 0 && (
              <div className="text-center py-10">
                <Eye className="w-8 h-8 mx-auto text-muted-foreground/30 mb-2" />
                <p className="text-sm text-muted-foreground">No views yet</p>
              </div>
            )}
          </div>
        </ScrollArea>
      </CardContent>
    </Card>
  );
}