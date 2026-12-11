import { useMemo, useState, useCallback } from 'react';
import { classifyView, isCountedOpen } from '@/lib/ua-parser';
import type { Email, SortKey, SortDir, StatusFilter, DashboardStats, IpGroup } from '@/lib/types';

export function isEmailFullyOptedOut(email: Email): boolean {
  if (email.deliveryMode === 'opt_out') return true;
  const recs = email.recipients ?? [];
  return recs.length > 0 && recs.every((r) => r.trackingStatus === 'OPT_OUT');
}

export function hasOptOutRecipient(email: Email): boolean {
  if (email.deliveryMode === 'opt_out') return true;
  return (email.recipients ?? []).some((r) => r.trackingStatus === 'OPT_OUT');
}

export function useDashboard(emails: Email[], initialSelectedEmailId: string | null = null) {
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [sortKey, setSortKey] = useState<SortKey>('createdAt');
  const [sortDir, setSortDir] = useState<SortDir>('desc');
  const [selectedEmailId, setSelectedEmailId] = useState<string | null>(initialSelectedEmailId);

  const toggleSort = useCallback((key: SortKey) => {
    if (sortKey === key) {
      setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortKey(key);
      setSortDir('desc');
    }
  }, [sortKey]);

  const filteredEmails = useMemo(() => {
    const q = search.toLowerCase().trim();
    return emails.filter((e) => {
      if (statusFilter === 'opt_out' && !hasOptOutRecipient(e)) return false;
      if (statusFilter === 'tracked' && isEmailFullyOptedOut(e)) return false;
      if (!q) return true;
      return (
        e.subject.toLowerCase().includes(q) ||
        e.recipient.toLowerCase().includes(q) ||
        e.sender.toLowerCase().includes(q)
      );
    });
  }, [emails, search, statusFilter]);

  const sortedEmails = useMemo(() => {
    return [...filteredEmails].sort((a, b) => {
      const dir = sortDir === 'asc' ? 1 : -1;
      switch (sortKey) {
        case 'createdAt':
          return dir * (new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime());
        case 'views': {
          const aOpens = a.views.filter(isCountedOpen).length;
          const bOpens = b.views.filter(isCountedOpen).length;
          if (aOpens !== bOpens) return dir * (aOpens - bOpens);
          return dir * (a.clicks.length - b.clicks.length);
        }
        case 'subject':
          return dir * a.subject.localeCompare(b.subject);
        case 'recipient':
          return dir * a.recipient.localeCompare(b.recipient);
        default:
          return 0;
      }
    });
  }, [filteredEmails, sortKey, sortDir]);

  const stats: DashboardStats = useMemo(() => {
    const allViews = emails.flatMap((e) => e.views);
    const countedOpens = allViews.filter(isCountedOpen);
    const proxyList = allViews.filter((v) => {
      const cat = classifyView(v);
      return cat === 'proxy' || cat === 'apple_proxy';
    });
    const senderList = allViews.filter((v) => classifyView(v) === 'sender');
    const unknownList = allViews.filter((v) => classifyView(v) === 'unknown');
    const totalClicks = emails.reduce((sum, e) => sum + e.clicks.length, 0);
    const uniqueIps = new Set(allViews.map((v) => v.ipAddress).filter(Boolean));
    const todayStart = new Date();
    todayStart.setHours(0, 0, 0, 0);

    return {
      totalEmails: emails.length,
      totalViews: allViews.length,
      confirmedViews: countedOpens.length,
      proxyViews: proxyList.length,
      senderViews: senderList.length,
      unknownViews: unknownList.length,
      totalClicks,
      uniqueIps: uniqueIps.size,
      avgViewsPerEmail: emails.length > 0 ? Math.round((countedOpens.length / emails.length) * 10) / 10 : 0,
      viewsToday: allViews.filter((v) => new Date(v.viewedAt) >= todayStart).length,
      confirmedViewsToday: countedOpens.filter((v) => new Date(v.viewedAt) >= todayStart).length,
      emailsToday: emails.filter((e) => new Date(e.createdAt) >= todayStart).length,
    };
  }, [emails]);

  const selectedEmail = useMemo(
    () => emails.find((e) => e.id === selectedEmailId) || null,
    [emails, selectedEmailId]
  );

  const getIpGroups = useCallback((email: Email): IpGroup[] => {
    const map = new Map<string, IpGroup>();
    email.views.forEach((v) => {
      const ip = v.ipAddress || 'Unknown';
      const recAddr = v.recipientAddress ?? null;
      const key = `${recAddr ?? ''}::${ip}`;
      const existing = map.get(key);
      if (existing) {
        existing.views.push(v);
        if (v.isSenderOpen) existing.hasSenderOpen = true;
        if (new Date(v.viewedAt) > existing.lastSeen) {
          existing.lastSeen = new Date(v.viewedAt);
          existing.userAgent = v.userAgent || 'Unknown';
          existing.browser = v.browser ?? null;
        }
      } else {
        map.set(key, {
          ip,
          recipientAddress: recAddr,
          views: [v],
          lastSeen: new Date(v.viewedAt),
          userAgent: v.userAgent || 'Unknown',
          browser: v.browser ?? null,
          hasSenderOpen: Boolean(v.isSenderOpen),
        });
      }
    });
    return Array.from(map.values()).sort((a, b) => b.views.length - a.views.length);
  }, []);

  const allSessions = useMemo(() => {
    return emails.flatMap((e) =>
      e.views.map((v) => ({
        ...v,
        emailSubject: e.subject,
        emailRecipient: e.recipient,
        category: classifyView(v),
      }))
    ).sort((a, b) => new Date(b.viewedAt).getTime() - new Date(a.viewedAt).getTime());
  }, [emails]);

  return {
    search, setSearch,
    statusFilter, setStatusFilter,
    sortKey, sortDir, toggleSort,
    sortedEmails,
    stats,
    selectedEmailId, setSelectedEmailId,
    selectedEmail,
    getIpGroups,
    allSessions,
  };
}
