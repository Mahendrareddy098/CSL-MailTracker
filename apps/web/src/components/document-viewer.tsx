'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Download, FileText, Eye, ZoomIn, ZoomOut, Loader2 } from 'lucide-react';
import { classifyPreviewKind, type DocumentPreviewPayload } from '@/lib/docs/preview';

type DocumentViewerProps = {
  token: string;
  viewId: string | null;
  filename: string;
  contentType: string;
  sizeLabel: string;
  subject: string | null;
  isSenderPreview: boolean;
};

const MIN_ZOOM = 50;
const MAX_ZOOM = 200;
const ZOOM_STEP = 15;

function PdfCanvasViewer({
  fileUrl,
  filename,
  zoom,
  onPageChange,
}: {
  fileUrl: string;
  filename: string;
  zoom: number;
  onPageChange: (page: number, total: number, visiblePages: number[]) => void;
}) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [numPages, setNumPages] = useState(0);
  const [loading, setLoading] = useState(true);
  const [fallbackToIframe, setFallbackToIframe] = useState(false);
  const pdfDocRef = useRef<import('pdfjs-dist').PDFDocumentProxy | null>(null);

  useEffect(() => {
    let cancelled = false;
    let loadingTask: import('pdfjs-dist').PDFDocumentLoadingTask | null = null;

    async function loadPdf() {
      try {
        const pdfjs = await import('pdfjs-dist');
        pdfjs.GlobalWorkerOptions.workerSrc = new URL(
          'pdfjs-dist/build/pdf.worker.min.mjs',
          import.meta.url,
        ).toString();

        loadingTask = pdfjs.getDocument({ url: fileUrl, withCredentials: false });
        const doc = await loadingTask.promise;
        if (cancelled) {
          void doc.cleanup();
          return;
        }
        pdfDocRef.current = doc;
        setNumPages(doc.numPages);
        onPageChange(1, doc.numPages, doc.numPages > 0 ? [1] : []);
        setLoading(false);
      } catch (err) {
        console.warn('[CSL] PDF.js render failed, falling back to iframe:', err);
        if (!cancelled) {
          setFallbackToIframe(true);
          setLoading(false);
        }
      }
    }

    void loadPdf();
    return () => {
      cancelled = true;
      if (pdfDocRef.current) {
        void pdfDocRef.current.cleanup();
        pdfDocRef.current = null;
      }
      if (loadingTask) {
        void loadingTask.destroy();
      }
    };
  }, [fileUrl, onPageChange]);

  useEffect(() => {
    const doc = pdfDocRef.current;
    const container = containerRef.current;
    if (!doc || !container || numPages <= 0) return;

    let cancelled = false;
    const renderTasks: { cancel: () => void }[] = [];

    async function renderPages() {
      if (!doc || !container) return;
      const canvases = Array.from(container.querySelectorAll<HTMLCanvasElement>('canvas[data-pdf-page]'));
      const availableWidth = Math.max(280, Math.min(820, container.clientWidth - 32));
      const dpr = Math.min(window.devicePixelRatio || 1, 2);

      for (const canvas of canvases) {
        if (cancelled) break;
        const pageNum = Number(canvas.getAttribute('data-pdf-page'));
        if (!pageNum) continue;
        const page = await doc.getPage(pageNum);
        if (cancelled) break;

        const baseViewport = page.getViewport({ scale: 1 });
        const fitScale = availableWidth / baseViewport.width;
        const cssScale = fitScale * (zoom / 100);
        const cssViewport = page.getViewport({ scale: cssScale });
        const renderViewport = page.getViewport({ scale: cssScale * dpr });

        canvas.width = Math.floor(renderViewport.width);
        canvas.height = Math.floor(renderViewport.height);
        canvas.style.width = `${Math.floor(cssViewport.width)}px`;
        canvas.style.height = `${Math.floor(cssViewport.height)}px`;

        const ctx = canvas.getContext('2d');
        if (!ctx) continue;

        const task = page.render({ canvas, canvasContext: ctx, viewport: renderViewport });
        renderTasks.push(task);
        try {
          await task.promise;
        } catch (err) {
          if (!cancelled && (err as { name?: string })?.name !== 'RenderingCancelledException') {
            console.warn('[CSL] PDF page render warning:', err);
          }
        }
      }
    }

    void renderPages();
    return () => {
      cancelled = true;
      for (const t of renderTasks) {
        try {
          t.cancel();
        } catch {
          // ignore
        }
      }
    };
  }, [numPages, zoom]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container || numPages <= 0) return;

    const wrappers = Array.from(container.querySelectorAll<HTMLElement>('[data-page-wrapper]'));
    if (wrappers.length === 0 || typeof IntersectionObserver === 'undefined') return;

    const visibility = new Map<number, number>();
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          const p = Number(entry.target.getAttribute('data-page-wrapper'));
          if (p) visibility.set(p, entry.intersectionRatio);
        }
        let bestPage = 1;
        let bestRatio = -1;
        const visiblePages: number[] = [];
        for (const [p, ratio] of visibility.entries()) {
          if (ratio >= 0.1) visiblePages.push(p);
          if (ratio > bestRatio) {
            bestRatio = ratio;
            bestPage = p;
          }
        }
        if (bestRatio > 0) {
          onPageChange(bestPage, numPages, visiblePages.length > 0 ? visiblePages : [bestPage]);
        }
      },
      { threshold: [0.1, 0.35, 0.65, 0.9] },
    );

    wrappers.forEach((w) => observer.observe(w));
    return () => observer.disconnect();
  }, [numPages, onPageChange]);

  if (fallbackToIframe) {
    return (
      <iframe
        src={`${fileUrl}#toolbar=0`}
        title={filename}
        className="w-full flex-1 min-h-[calc(100vh-3.5rem)] border-0 bg-white"
      />
    );
  }

  return (
    <div
      ref={containerRef}
      className="flex-1 overflow-y-auto bg-[#e5e7eb] px-3 sm:px-6 py-6 flex flex-col items-center gap-5"
    >
      {loading ? (
        <div className="flex items-center gap-2 text-sm text-zinc-600 py-16">
          <Loader2 className="w-4 h-4 animate-spin" />
          Loading document preview...
        </div>
      ) : (
        Array.from({ length: numPages }, (_, idx) => idx + 1).map((pageNum) => (
          <div
            key={pageNum}
            data-page-wrapper={pageNum}
            className="bg-white shadow-md border border-zinc-300/70 rounded-[2px] overflow-hidden"
          >
            <canvas data-pdf-page={pageNum} className="block" />
          </div>
        ))
      )}
    </div>
  );
}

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
  const viewedPagesRef = useRef<Set<number>>(new Set());
  const totalPagesRef = useRef<number>(0);
  const lastSyncedKeyRef = useRef<string>('');

  const previewKind = classifyPreviewKind(filename, contentType);
  const needsServerPreview =
    previewKind === 'docx' || previewKind === 'spreadsheet' || previewKind === 'text';

  const [zoom, setZoom] = useState(100);
  const [pageInfo, setPageInfo] = useState<{ current: number; total: number }>({
    current: 1,
    total: 0,
  });
  const [previewState, setPreviewState] = useState<{
    loading: boolean;
    data: DocumentPreviewPayload | null;
    error: boolean;
  }>({
    loading: needsServerPreview,
    data: null,
    error: false,
  });
  const [activeSheetIdx, setActiveSheetIdx] = useState(0);

  useEffect(() => {
    if (!viewId || isSenderPreview) return;
    lastTickRef.current = Date.now();

    const flush = (useBeacon: boolean) => {
      const elapsed = activeSecondsRef.current;
      const viewedPages = Array.from(viewedPagesRef.current).sort((a, b) => a - b);
      const totalPages = totalPagesRef.current;
      if (elapsed <= 0 && viewedPages.length === 0) return;
      const syncKey = `${elapsed}|${totalPages}|${viewedPages.join(',')}`;
      if (!useBeacon && syncKey === lastSyncedKeyRef.current) return;
      lastSyncedKeyRef.current = syncKey;
      const payload = JSON.stringify({
        viewId,
        durationSeconds: elapsed,
        ...(totalPages > 0 ? { totalPages, viewedPages } : {}),
      });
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

  useEffect(() => {
    if (!needsServerPreview) return;
    let cancelled = false;

    fetch(`/api/docs/${encodeURIComponent(token)}/preview`, { cache: 'no-store' })
      .then(async (res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return (await res.json()) as DocumentPreviewPayload;
      })
      .then((data) => {
        if (!cancelled) {
          setPreviewState({ loading: false, data, error: false });
        }
      })
      .catch(() => {
        if (!cancelled) {
          setPreviewState({ loading: false, data: null, error: true });
        }
      });

    return () => {
      cancelled = true;
    };
  }, [token, needsServerPreview]);

  const handlePageChange = useCallback((current: number, total: number, visiblePages: number[]) => {
    setPageInfo({ current, total });
    if (total > totalPagesRef.current) {
      totalPagesRef.current = total;
    }
    if (current >= 1) viewedPagesRef.current.add(current);
    for (const p of visiblePages) {
      if (p >= 1) viewedPagesRef.current.add(p);
    }
  }, []);

  const fileUrl = `/api/docs/${encodeURIComponent(token)}/file`;
  const downloadUrl = `${fileUrl}?download=1${viewId ? `&viewId=${encodeURIComponent(viewId)}` : ''}${isSenderPreview ? '&preview=1' : ''}`;
  const supportsZoom =
    previewKind === 'pdf' ||
    previewKind === 'image' ||
    (needsServerPreview && !previewState.error && previewState.data?.kind !== 'unsupported');

  return (
    <div className="min-h-screen flex flex-col bg-[#e5e7eb] text-zinc-900">
      <header className="sticky top-0 z-20 h-14 px-3 sm:px-5 border-b border-zinc-700 bg-[#2b2d31] text-zinc-100 flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-8 h-8 rounded-lg bg-indigo-500/20 border border-indigo-400/30 flex items-center justify-center flex-shrink-0">
            <FileText className="w-4 h-4 text-indigo-300" />
          </div>
          <div className="min-w-0">
            <h1 className="text-xs sm:text-sm font-semibold text-zinc-100 truncate">{filename}</h1>
            <p className="text-[11px] text-zinc-400 truncate" suppressHydrationWarning>
              {sizeLabel}
              {subject ? ` · ${subject}` : ''}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 sm:gap-4 flex-shrink-0">
          {previewKind === 'pdf' && pageInfo.total > 0 && (
            <div className="hidden sm:flex items-center gap-1.5 text-xs text-zinc-300 pr-3 border-r border-zinc-600">
              <span className="text-zinc-400">Page</span>
              <span className="font-medium text-zinc-100">
                {pageInfo.current} / {pageInfo.total}
              </span>
            </div>
          )}

          {supportsZoom && (
            <div className="hidden md:flex items-center gap-1 pr-3 border-r border-zinc-600">
              <button
                type="button"
                aria-label="Zoom out"
                onClick={() => setZoom((z) => Math.max(MIN_ZOOM, z - ZOOM_STEP))}
                disabled={zoom <= MIN_ZOOM}
                className="p-1.5 rounded hover:bg-zinc-700 text-zinc-300 disabled:opacity-40 cursor-pointer"
              >
                <ZoomOut className="w-4 h-4" />
              </button>
              <span className="text-xs font-medium bg-zinc-800 px-2 py-1 rounded text-zinc-100 min-w-[46px] text-center">
                {zoom}%
              </span>
              <button
                type="button"
                aria-label="Zoom in"
                onClick={() => setZoom((z) => Math.min(MAX_ZOOM, z + ZOOM_STEP))}
                disabled={zoom >= MAX_ZOOM}
                className="p-1.5 rounded hover:bg-zinc-700 text-zinc-300 disabled:opacity-40 cursor-pointer"
              >
                <ZoomIn className="w-4 h-4" />
              </button>
            </div>
          )}

          {isSenderPreview && (
            <span className="hidden lg:inline-flex items-center gap-1.5 text-[11px] px-2.5 py-1 rounded-full bg-amber-500/15 text-amber-300 border border-amber-500/30">
              <Eye className="w-3 h-3" />
              Sender preview (not counted)
            </span>
          )}

          <a
            href={downloadUrl}
            title={`Download ${filename}`}
            className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-medium transition-colors"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Download</span>
          </a>
        </div>
      </header>

      <main className="flex-1 flex flex-col">
        {previewKind === 'pdf' ? (
          <PdfCanvasViewer
            fileUrl={fileUrl}
            filename={filename}
            zoom={zoom}
            onPageChange={handlePageChange}
          />
        ) : previewKind === 'image' ? (
          <div className="flex-1 overflow-auto bg-[#e5e7eb] flex items-center justify-center p-4 sm:p-8">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={fileUrl}
              alt={filename}
              style={{ width: zoom === 100 ? undefined : `${zoom}%`, maxWidth: zoom <= 100 ? '100%' : 'none' }}
              className="max-h-[calc(100vh-7rem)] object-contain rounded bg-white shadow-md border border-zinc-300"
            />
          </div>
        ) : needsServerPreview ? (
          previewState.loading ? (
            <div className="flex-1 flex items-center justify-center p-8 text-zinc-600 text-sm gap-2">
              <Loader2 className="w-4 h-4 animate-spin" />
              Loading document preview...
            </div>
          ) : !previewState.error && previewState.data?.kind === 'html' ? (
            <div className="flex-1 overflow-auto bg-[#e5e7eb] px-3 sm:px-6 py-6 flex justify-center">
              <div
                style={{ width: `${Math.round(820 * (zoom / 100))}px`, maxWidth: zoom <= 100 ? '100%' : 'none' }}
                className="bg-white text-zinc-900 shadow-md border border-zinc-300/80 rounded-[2px] px-6 py-8 sm:px-12 sm:py-10 h-fit"
              >
                <div
                  className="csl-doc-html text-[14px] leading-relaxed text-zinc-800 [&_h1]:text-2xl [&_h1]:font-bold [&_h1]:text-zinc-900 [&_h1]:mt-4 [&_h1]:mb-3 [&_h2]:text-xl [&_h2]:font-semibold [&_h2]:text-zinc-900 [&_h2]:mt-5 [&_h2]:mb-2 [&_h3]:text-base [&_h3]:font-semibold [&_h3]:mt-4 [&_h3]:mb-2 [&_p]:mb-3 [&_ul]:list-disc [&_ul]:pl-6 [&_ul]:mb-3 [&_ol]:list-decimal [&_ol]:pl-6 [&_ol]:mb-3 [&_li]:mb-1 [&_a]:text-indigo-600 [&_a]:underline [&_img]:max-w-full [&_img]:h-auto [&_img]:my-3 [&_img]:rounded [&_table]:w-full [&_table]:border-collapse [&_table]:my-4 [&_table]:text-[13px] [&_th]:border [&_th]:border-zinc-300 [&_th]:bg-zinc-100 [&_th]:px-2.5 [&_th]:py-1.5 [&_th]:text-left [&_th]:font-semibold [&_td]:border [&_td]:border-zinc-300 [&_td]:px-2.5 [&_td]:py-1.5 [&_td]:align-top [&_blockquote]:border-l-4 [&_blockquote]:border-zinc-300 [&_blockquote]:pl-4 [&_blockquote]:text-zinc-600"
                  dangerouslySetInnerHTML={{ __html: previewState.data.html }}
                />
              </div>
            </div>
          ) : !previewState.error && previewState.data?.kind === 'sheets' ? (
            <div className="flex-1 overflow-auto bg-[#e5e7eb] px-3 sm:px-6 py-6 flex flex-col items-center gap-3">
              {previewState.data.sheets.length > 1 && (
                <div className="w-full max-w-[1000px] flex flex-wrap gap-1.5">
                  {previewState.data.sheets.map((s, idx) => (
                    <button
                      key={s.name}
                      type="button"
                      onClick={() => setActiveSheetIdx(idx)}
                      className={`px-3 py-1.5 rounded text-xs font-medium border cursor-pointer transition-colors ${
                        activeSheetIdx === idx
                          ? 'bg-indigo-600 text-white border-indigo-600'
                          : 'bg-white text-zinc-700 border-zinc-300 hover:bg-zinc-100'
                      }`}
                    >
                      {s.name}
                    </button>
                  ))}
                </div>
              )}
              <div
                style={{ width: `${Math.round(1000 * (zoom / 100))}px`, maxWidth: zoom <= 100 ? '100%' : 'none' }}
                className="bg-white text-zinc-900 shadow-md border border-zinc-300 rounded-[2px] p-4 overflow-x-auto"
              >
                <div
                  className="text-xs [&_table]:w-full [&_table]:border-collapse [&_td]:border [&_td]:border-zinc-300 [&_td]:px-2 [&_td]:py-1 [&_td]:whitespace-nowrap [&_th]:border [&_th]:border-zinc-300 [&_th]:bg-zinc-100 [&_th]:px-2 [&_th]:py-1"
                  dangerouslySetInnerHTML={{
                    __html: previewState.data.sheets[activeSheetIdx]?.html || '<p>(Empty sheet)</p>',
                  }}
                />
              </div>
            </div>
          ) : !previewState.error && previewState.data?.kind === 'text' ? (
            <div className="flex-1 overflow-auto bg-[#e5e7eb] px-3 sm:px-6 py-6 flex justify-center">
              <div
                style={{ width: `${Math.round(820 * (zoom / 100))}px`, maxWidth: zoom <= 100 ? '100%' : 'none' }}
                className="bg-white text-zinc-900 shadow-md border border-zinc-300 rounded-[2px] p-6 sm:p-10 h-fit"
              >
                <pre className="whitespace-pre-wrap break-words font-mono text-xs sm:text-[13px] leading-relaxed text-zinc-800">
                  {previewState.data.text}
                </pre>
              </div>
            </div>
          ) : (
            <DownloadFallbackCard filename={filename} sizeLabel={sizeLabel} downloadUrl={downloadUrl} />
          )
        ) : (
          <DownloadFallbackCard filename={filename} sizeLabel={sizeLabel} downloadUrl={downloadUrl} />
        )}
      </main>
    </div>
  );
}

function DownloadFallbackCard({
  filename,
  sizeLabel,
  downloadUrl,
}: {
  filename: string;
  sizeLabel: string;
  downloadUrl: string;
}) {
  return (
    <div className="flex-1 flex items-center justify-center p-6 bg-zinc-950 text-zinc-100">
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
  );
}
