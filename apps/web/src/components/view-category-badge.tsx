'use client';

import { Badge } from '@/components/ui/badge';
import { classifyView, getProxyKind } from '@/lib/ua-parser';
import type { ViewCategory, ViewLog } from '@/lib/types';

export type ViewSummary = {
  opens: number;
  confirmed: number;
  directClient: number;
  imageProxy: number;
  proxy: number;
  sender: number;
  unknown: number;
  total: number;
};

export function summarizeViews(views: ViewLog[]): ViewSummary {
  let confirmed = 0;
  let directClient = 0;
  let imageProxy = 0;
  let proxy = 0;
  let sender = 0;
  let unknown = 0;
  for (const v of views) {
    const cat = classifyView(v);
    if (cat === 'confirmed') {
      confirmed++;
      if (getProxyKind(v.userAgent || '')) {
        imageProxy++;
      } else {
        directClient++;
      }
    }
    else if (cat === 'proxy') proxy++;
    else if (cat === 'sender') sender++;
    else unknown++;
  }
  return {
    opens: confirmed,
    confirmed,
    directClient,
    imageProxy,
    proxy,
    sender,
    unknown,
    total: views.length,
  };
}

export function ViewCategoryBadge({
  category,
  userAgent,
}: {
  category: ViewCategory;
  userAgent?: string | null;
}) {
  if (category === 'confirmed') {
    const kind = getProxyKind(userAgent || '');
    if (kind === 'gmail' || kind === 'outlook') {
      const label = kind === 'gmail' ? 'Gmail proxy' : 'Outlook proxy';
      const hint =
        kind === 'gmail'
          ? 'Gmail image proxy request — does not prove a human read the email'
          : 'Microsoft image proxy request — may be automated prefetch rather than a human open';
      return (
        <Badge
          title={hint}
          className="text-[9px] font-medium px-1.5 py-0 bg-amber-500/10 text-amber-400 border-amber-500/20"
        >
          {label}
        </Badge>
      );
    }
    return (
      <Badge className="text-[9px] font-medium px-1.5 py-0 bg-emerald-500/15 text-emerald-400 border-emerald-500/20">
        Direct
      </Badge>
    );
  }
  if (category === 'proxy') {
    return (
      <Badge
        variant="secondary"
        title="Loaded while the sender viewed their own Sent copy through an image proxy"
        className="text-[9px] font-medium px-1.5 py-0 text-amber-500 bg-amber-500/10 border-amber-500/20"
      >
        Sender proxy
      </Badge>
    );
  }
  if (category === 'sender') {
    return (
      <Badge variant="secondary" className="text-[9px] font-medium px-1.5 py-0 text-sky-400 bg-sky-500/10 border-sky-500/20">
        Self-open
      </Badge>
    );
  }
  return (
    <Badge variant="secondary" className="text-[9px] font-medium px-1.5 py-0 text-muted-foreground">
      Unknown
    </Badge>
  );
}
