'use client';

import { useEffect, useRef } from 'react';
import { Download, FileText, Eye } from 'lucide-react';

type DocumentViewerProps = {
  token: string;
  viewId: string | null;
  filename: string;
  contentType: string;
  sizeLabel: string;
  subject: string | null;
  isSenderPreview: boolean;
};

export function DocumentViewer({
  token,
  viewId,
  filename,
  contentType,
  sizeLabel,
  subject,
  isSenderPreview,
}: DocumentViewerProps) {
  const activeSecondsRef = useRef(0);
  const lastTickRef = useRef<number>(0);

  useEffect(() => {
    if (!viewId || isSenderPreview) return;
    lastTickRef.current = Date.now();

    const flush = (useBeacon: boolean) => {
      const elapsed = activeSecondsRef.current;
      if (elapsed <= 0) return;
      const payload = JSON.stringify({ viewId, durationSeconds: elapsed });
      const url = `/api/docs/${encodeURIComponent(token)}/heartbeat`;
      if (useBeacon && typeof navigator.sendBeacon === 'function') {
        const blob = new Blob([payload], { type: 'application/json' });
        navigator.sendBeacon(url, blob);
      } else {
        fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: payload,
          keepalive: true,
        }).catch(() => {});
      }
    };

    const tickTimer = setInterval(() => {
      const now = Date.now();
      if (document.visibilityState === 'visible') {
        const delta = Math.max(0, Math.round((now - lastTickRef.current) / 1000));
        activeSecondsRef.current += Math.min(delta, 10);
      }
      lastTickRef.current = now;
    }, 1000);

    const syncTimer = setInterval(() => flush(false), 5000);
    const onVisibility = () => {
      lastTickRef.current = Date.now();
      if (document.visibilityState === 'hidden') {
        flush(true);
      }
    };
    const onPageHide = () => flush(true);

    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pagehide', onPageHide);

    return () => {
      flush(true);
      clearInterval(tickTimer);
      clearInterval(syncTimer);
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pagehide', onPageHide);
    };
  }, [token, viewId, isSenderPreview]);

  const lowerName = filename.toLowerCase();
  const isPdf = contentType.toLowerCase().includes('pdf') || lowerName.endsWith('.pdf');
  const isImage = contentType.toLowerCase().startsWith('image/');
  const fileUrl = `/api/docs/${encodeURIComponent(token)}/file`;
  const downloadUrl = `${fileUrl}?download=1${viewId ? `&viewId=${encodeURIComponent(viewId)}` : ''}${isSenderPreview ? '&preview=1' : ''}`;

  return (
    <div className="min-h-screen flex flex-col bg-zinc-950 text-zinc-100">
      <header className="h-16 px-4 sm:px-6 border-b border-zinc-800 bg-zinc-900/90 flex items-center justify-between gap-4">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-9 h-9 rounded-lg bg-indigo-500/15 border border-indigo-500/30 flex items-center justify-center flex-shrink-0">
            <FileText className="w-4 h-4 text-indigo-400" />
          </div>
          <div className="min-w-0">
            <h1 className="text-sm font-semibold text-zinc-100 truncate">{filename}</h1>
            <p className="text-xs text-zinc-400 truncate" suppressHydrationWarning>
              {sizeLabel}
              {subject ? ` · ${subject}` : ''}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-3 flex-shrink-0">
          {isSenderPreview && (
            <span className="hidden sm:inline-flex items-center gap-1.5 text-[11px] px-2.5 py-1 rounded-full bg-amber-500/10 text-amber-300 border border-amber-500/20">
              <Eye className="w-3 h-3" />
              Sender preview (not counted)
            </span>
          )}
          <a
            href={downloadUrl}
            className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-medium transition-colors"
          >
            <Download className="w-3.5 h-3.5" />
            Download
          </a>
        </div>
      </header>

      <main className="flex-1 flex flex-col">
        {isPdf ? (
          <iframe
            src={fileUrl}
            title={filename}
            className="w-full flex-1 min-h-[calc(100vh-4rem)] border-0 bg-white"
          />
        ) : isImage ? (
          <div className="flex-1 flex items-center justify-center p-6">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={fileUrl}
              alt={filename}
              className="max-w-full max-h-[calc(100vh-8rem)] rounded-lg border border-zinc-800 shadow-lg"
            />
          </div>
        ) : (
          <div className="flex-1 flex items-center justify-center p-6">
            <div className="max-w-md w-full rounded-xl border border-zinc-800 bg-zinc-900 p-6 text-center space-y-4">
              <div className="w-12 h-12 rounded-xl bg-indigo-500/15 border border-indigo-500/30 flex items-center justify-center mx-auto">
                <FileText className="w-6 h-6 text-indigo-400" />
              </div>
              <div className="space-y-1">
                <h2 className="text-base font-semibold text-zinc-100 break-all">{filename}</h2>
                <p className="text-xs text-zinc-400">{sizeLabel} · Ready to download</p>
              </div>
              <a
                href={downloadUrl}
                className="inline-flex items-center justify-center gap-2 w-full px-4 py-2.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-sm font-medium transition-colors"
              >
                <Download className="w-4 h-4" />
                Download {filename}
              </a>
            </div>
          </div>
        )}
      </main>
    </div>
  );
}
