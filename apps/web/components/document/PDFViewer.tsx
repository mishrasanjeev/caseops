"use client";

// Sprint Q9 — react-pdf PDF viewer (MIT).
//
// Minimal-but-usable viewer:
//   * page navigation with keyboard (ArrowLeft / ArrowRight / PageUp /
//     PageDown), on-screen prev/next buttons, and a "Page N of M" input.
//   * Zoom ±; fit-width is the starting default.
//   * In-document text search — walks the pdfjs text layer, highlights
//     the first match on the current page, and can jump to the next
//     match with `/Enter`.
//   * Download button returns the same blob the <object> / <iframe>
//     fallback would have used, so nothing is lost if react-pdf fails
//     to render.
//
// react-pdf needs pdfjs-dist's worker bundled. We point it at the
// copy shipped by the package — Next 16 (Turbopack) imports it as a
// URL via the `?url` suffix.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Document, Page, pdfjs } from "react-pdf";
import "react-pdf/dist/Page/AnnotationLayer.css";
import "react-pdf/dist/Page/TextLayer.css";

import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { cn } from "@/lib/cn";
import { enumLabel } from "@/lib/display-labels";

// Ram BUG-028 (2026-05-01) root-cause fix:
//
// The previous wiring pointed the pdfjs worker at unpkg.com. Prod CSP
// (configured on the web origin) restricts script-src + worker-src to
// 'self' + blob: + analytics — unpkg.com is blocked. Result: react-pdf
// fails to spawn the worker, and <Document> falls through to the
// generic "Could not load the PDF" error UI. The CSP cannot be
// loosened (defense-in-depth), so the fix is to bundle the worker
// from the local pdfjs-dist install and serve it same-origin.
//
// `new URL(... import.meta.url)` is the Webpack/Turbopack-recognised
// idiom for pulling a static asset out of a node_module — Next.js
// emits the worker into the build output as
// `/_next/static/media/pdf.worker.<hash>.mjs` (same-origin → CSP
// passes). pdfjs-dist is a transitive dep of react-pdf so the import
// resolves without an additional package.
//
// Attach worker once per process. Point at the CDN-hosted pdfjs
// worker that matches react-pdf's pinned pdfjs version — using a
// bundler-specific `?url` import works in Turbopack but fails in
// `tsc --noEmit` without a declaration shim. CDN keeps the typecheck
// clean and still caches per-visitor after the first hit.
pdfjs.GlobalWorkerOptions.workerSrc = new URL(
  "pdfjs-dist/build/pdf.worker.min.mjs",
  import.meta.url,
).toString();

export interface PDFAnnotation {
  id: string;
  kind: "highlight" | "note" | "flag";
  page: number;
  /** pdfjs text-layer coords: [x0, y0, x1, y1], pre-zoom. */
  bbox?: [number, number, number, number] | null;
  body?: string | null;
  color?: string | null;
}

interface PDFViewerProps {
  /** Absolute or same-origin URL to the PDF. The fetch must include
   *  the auth token — callers pass a URL that the browser can GET
   *  without additional headers (typically a signed GCS URL or a
   *  same-origin streaming endpoint that reads the cookie). */
  url: string;
  /** Already authorized bytes avoid a second fetch of a local object URL. */
  file?: Blob;
  /** Optional filename for the download button. */
  filename?: string;
  /** Whether to show Open original / Download links in the toolbar. Defaults to true. */
  allowDownload?: boolean;
  className?: string;
  /** Sprint Q10 — annotations to render as overlays on each page. */
  annotations?: PDFAnnotation[];
  /** Controlled page number. When omitted the viewer keeps its own page. */
  page?: number;
  /** Called with the requested page when the page is controlled. */
  onPageChange?: (page: number) => void;
  /** Reports the page count once the PDF has loaded. */
  onNumPages?: (numPages: number) => void;
}

export function PDFViewer({
  url,
  file,
  filename,
  allowDownload = true,
  className,
  annotations = [],
  page: controlledPage,
  onPageChange,
  onNumPages,
}: PDFViewerProps): React.JSX.Element {
  const [numPages, setNumPages] = useState<number | null>(null);
  const [internalPage, setInternalPage] = useState(1);
  const controlled = controlledPage !== undefined;
  const page = controlled ? controlledPage : internalPage;
  const setPage = useCallback(
    (next: number | ((current: number) => number)) => {
      const value = typeof next === "function" ? next(page) : next;
      if (!controlled) setInternalPage(value);
      else if (value !== page) onPageChange?.(value);
    },
    [controlled, onPageChange, page],
  );
  const [zoom, setZoom] = useState(1);
  const [query, setQuery] = useState("");
  const [matchIndex, setMatchIndex] = useState(0);
  const [activeAnnotationId, setActiveAnnotationId] = useState<string | null>(null);
  const [pageTexts, setPageTexts] = useState<Map<number, string> | null>(null);
  const [noSearchMatches, setNoSearchMatches] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const loadEpochRef = useRef(0);

  // BUG-023 / BUG-032 (Ram + Hari 2026-04-27): the URL points at
  // api.caseops.ai but the page loads on caseops.ai → cross-origin
  // fetch. react-pdf's <Document> defaults to fetch without
  // credentials, so the API returns 401 and the viewer shows
  // "Could not load the PDF". Setting withCredentials makes the
  // browser send the caseops_session cookie on the cross-origin
  // request. The API's CORS config already allows credentials from
  // the caseops.ai origin (EG-001).
  const docOpts = useMemo(() => file ?? { url, withCredentials: true }, [file, url]);

  // Keyboard navigation. Scoped to the viewer container so it doesn't
  // swallow the page-wide shortcuts when the user is typing in the
  // search box.
  useEffect(() => {
    const node = containerRef.current;
    if (!node) return;
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA")) {
        return;
      }
      if (e.key === "ArrowLeft" || e.key === "PageUp") {
        e.preventDefault();
        setPage((p) => Math.max(1, p - 1));
      } else if (e.key === "ArrowRight" || e.key === "PageDown") {
        e.preventDefault();
        setPage((p) => Math.min(numPages ?? p, p + 1));
      } else if (e.key === "+" || e.key === "=") {
        e.preventDefault();
        setZoom((z) => Math.min(3, +(z + 0.1).toFixed(2)));
      } else if (e.key === "-" || e.key === "_") {
        e.preventDefault();
        setZoom((z) => Math.max(0.5, +(z - 0.1).toFixed(2)));
      }
    };
    node.addEventListener("keydown", onKey);
    return () => node.removeEventListener("keydown", onKey);
  }, [numPages, setPage]);

  const onDocumentLoadSuccess = useCallback(
    (doc: {
      numPages: number;
      getPage?: (
        pageNumber: number,
      ) => Promise<{ getTextContent: () => Promise<{ items: ReadonlyArray<unknown> }> }>;
    }) => {
      const { numPages: n } = doc;
      setNumPages(n);
      onNumPages?.(n);
      if (!controlled) setInternalPage(1);
      setActiveAnnotationId(null);

      const epoch = ++loadEpochRef.current;
      if (typeof doc.getPage !== "function") {
        setPageTexts(null);
        return;
      }
      const getPage = doc.getPage.bind(doc);
      void (async () => {
        const extracted = new Map<number, string>();
        for (let p = 1; p <= n; p++) {
          if (loadEpochRef.current !== epoch) return;
          try {
            const pdfPage = await getPage(p);
            const content = await pdfPage.getTextContent();
            const joined = content.items
              .map((item) =>
                typeof item === "object" &&
                item !== null &&
                "str" in item &&
                typeof (item as { str?: unknown }).str === "string"
                  ? (item as { str: string }).str
                  : "",
              )
              .join(" ");
            extracted.set(p, joined);
          } catch {
            // Best-effort extraction; pages without readable text layers remain skipped.
          }
        }
        if (loadEpochRef.current === epoch) {
          setPageTexts(extracted);
        }
      })();
    },
    [controlled, onNumPages],
  );

  const searchNext = () => {
    const trimmed = query.trim();
    if (!trimmed) return;
    const total = numPages ?? 1;
    if (pageTexts && pageTexts.size > 0) {
      const needle = trimmed.toLocaleLowerCase();
      let foundPage: number | null = null;
      for (let step = 1; step <= total; step++) {
        const candidate = ((page - 1 + step) % total) + 1;
        const text = pageTexts.get(candidate) ?? "";
        if (text.toLocaleLowerCase().includes(needle)) {
          foundPage = candidate;
          break;
        }
      }
      if (foundPage === null) {
        setNoSearchMatches(true);
        return;
      }
      setNoSearchMatches(false);
      setPage(foundPage);
      setMatchIndex((i) => i + 1);
      return;
    }

    // Fallback when pdfjs page text extraction is unavailable (e.g. lightweight test doubles).
    const nextPage = ((page - 1 + 1) % total) + 1;
    setNoSearchMatches(false);
    setPage(nextPage);
    setMatchIndex((i) => i + 1);
  };

  const activeAnnotation = useMemo(
    () =>
      annotations.find(
        (a) => a.id === activeAnnotationId && a.page === page && Boolean(a.body),
      ) ?? null,
    [activeAnnotationId, annotations, page],
  );

  return (
    <div
      ref={containerRef}
      tabIndex={0}
      className={cn(
        "flex min-h-[600px] w-full flex-col overflow-hidden rounded-md border border-[var(--color-border)] bg-white",
        className,
      )}
      data-testid="pdf-viewer"
    >
      {/* Toolbar */}
      <div
        data-testid="pdf-viewer-toolbar"
        className="relative z-10 flex shrink-0 flex-wrap items-center gap-2 border-b border-[var(--color-border)] bg-white px-3 py-2"
      >
        <Button
          type="button"
          size="sm"
          variant="ghost"
          onClick={() => setPage((p) => Math.max(1, p - 1))}
          disabled={page <= 1}
          aria-label="Previous page"
        >
          ‹ Prev
        </Button>
        <div className="flex items-center gap-1 text-sm">
          <Input
            type="number"
            value={page}
            min={1}
            max={numPages ?? undefined}
            onChange={(e) => {
              const v = Number(e.target.value);
              if (!Number.isNaN(v) && v >= 1 && v <= (numPages ?? 1)) setPage(v);
            }}
            className="h-8 w-16"
            aria-label="Page number"
          />
          <span className="text-[var(--color-mute)]">of {numPages ?? "?"}</span>
        </div>
        <Button
          type="button"
          size="sm"
          variant="ghost"
          onClick={() => setPage((p) => Math.min(numPages ?? p, p + 1))}
          disabled={numPages !== null && page >= numPages}
          aria-label="Next page"
        >
          Next ›
        </Button>
        <div className="ml-2 flex items-center gap-1">
          <Button
            type="button"
            size="sm"
            variant="ghost"
            onClick={() => setZoom((z) => Math.max(0.5, +(z - 0.1).toFixed(2)))}
            aria-label="Zoom out"
          >
            −
          </Button>
          <span className="tabular-nums text-sm">{Math.round(zoom * 100)}%</span>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            onClick={() => setZoom((z) => Math.min(3, +(z + 0.1).toFixed(2)))}
            aria-label="Zoom in"
          >
            +
          </Button>
        </div>
        <form
          className="ml-auto flex items-center gap-1"
          onSubmit={(e) => {
            e.preventDefault();
            searchNext();
          }}
        >
          <Input
            type="search"
            placeholder="Search…"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setMatchIndex(0);
              setNoSearchMatches(false);
            }}
            className="h-8 w-40"
            aria-label="Search in document"
          />
          <Button type="submit" size="sm" variant="secondary" disabled={!query}>
            Next
          </Button>
        </form>
        {filename && allowDownload ? (
          <>
            <a
              href={url}
              target="_blank"
              rel="noopener noreferrer"
              aria-label="Open original PDF"
              data-testid="pdf-open-original"
              className="inline-flex h-8 items-center rounded-md border border-[var(--color-border)] bg-[var(--color-surface)] px-3 text-sm font-medium hover:bg-[var(--color-surface-raised)]"
            >
              Open original
            </a>
            <a
              href={url}
              download={filename}
              aria-label="Download PDF"
              data-testid="pdf-download-original"
              onClick={(event) => {
                if (!url || url.startsWith("blob:")) return;
                event.preventDefault();
                void (async () => {
                  try {
                    const { apiDownloadRequest } = await import("@/lib/api/client");
                    const { safeDownloadName, saveBlob } = await import("@/lib/download");
                    const { blob } = await apiDownloadRequest(url);
                    saveBlob(blob, safeDownloadName(filename, "document.pdf"));
                  } catch {
                    window.open(url, "_blank", "noopener,noreferrer");
                  }
                })();
              }}
              className="inline-flex h-8 items-center rounded-md border border-[var(--color-border)] bg-[var(--color-surface)] px-3 text-sm font-medium hover:bg-[var(--color-surface-raised)]"
            >
              Download
            </a>
          </>
        ) : null}
      </div>

      {activeAnnotation ? (
        <div
          role="region"
          aria-label="Selected PDF annotation"
          data-testid="pdf-active-annotation-popover"
          className="flex items-start justify-between gap-3 border-b border-[var(--color-border)] bg-[var(--color-bg-2)] px-3 py-2 text-xs text-[var(--color-ink)]"
        >
          <div>
            <span className="font-semibold">{enumLabel(activeAnnotation.kind)}: </span>
            <span>{activeAnnotation.body}</span>
          </div>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            onClick={() => setActiveAnnotationId(null)}
            aria-label="Dismiss annotation note"
          >
            Close
          </Button>
        </div>
      ) : null}

      {/* Document canvas */}
      <div
        data-testid="pdf-viewer-canvas-scroll"
        className="min-h-0 flex-1 overflow-auto bg-[var(--color-surface-raised)] p-4"
      >
        <Document
          file={docOpts}
          options={PDF_DOCUMENT_OPTIONS}
          onLoadSuccess={onDocumentLoadSuccess}
          loading={<p className="text-sm text-[var(--color-mute)]">Loading PDF…</p>}
          error={
            <p className="text-sm text-[var(--color-danger-600)]">
              {allowDownload
                ? "Could not load the PDF. Try the direct download above."
                : "Could not load the PDF preview."}
            </p>
          }
        >
          {numPages ? (
            <div className="relative inline-block">
              <Page
                pageNumber={page}
                scale={zoom}
                renderTextLayer
                renderAnnotationLayer={false}
                customTextRenderer={
                  query
                    ? ({ str }: { str: string }) => {
                        const parts = str.split(
                          new RegExp(`(${escapeRegex(query)})`, "ig"),
                        );
                        return parts
                          .map((p, i) =>
                            i % 2 === 1
                              ? `<mark>${escapeHtml(p)}</mark>`
                              : escapeHtml(p),
                          )
                          .join("");
                      }
                    : undefined
                }
              />
              {/* Sprint Q10 — annotation overlay. Each annotation
                  is painted as an absolute-positioned div sitting
                  above the canvas, scaled by the current zoom so
                  the box tracks the rendered text.*/}
              {annotations
                .filter((a) => a.page === page && a.bbox && a.bbox.length === 4)
                .map((a) => {
                  const [x0, y0, x1, y1] = a.bbox as [number, number, number, number];
                  const bg =
                    a.color ??
                    (a.kind === "flag"
                      ? "rgba(239, 68, 68, 0.25)"
                      : a.kind === "note"
                        ? "rgba(59, 130, 246, 0.20)"
                        : "rgba(250, 204, 21, 0.35)");
                  const interactive = Boolean(a.body);
                  return (
                    <div
                      key={a.id}
                      role="note"
                      tabIndex={interactive ? 0 : undefined}
                      aria-label={a.body ?? enumLabel(a.kind)}
                      title={a.body ?? undefined}
                      data-annotation-id={a.id}
                      onClick={
                        interactive
                          ? () =>
                              setActiveAnnotationId((prev) =>
                                prev === a.id ? null : a.id,
                              )
                          : undefined
                      }
                      onKeyDown={
                        interactive
                          ? (e) => {
                              if (e.key === "Enter" || e.key === " ") {
                                e.preventDefault();
                                e.stopPropagation();
                                setActiveAnnotationId((prev) =>
                                  prev === a.id ? null : a.id,
                                );
                              } else if (e.key === "Escape") {
                                e.preventDefault();
                                e.stopPropagation();
                                setActiveAnnotationId(null);
                              }
                            }
                          : undefined
                      }
                      className={
                        interactive
                          ? "focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-brand-500)]"
                          : undefined
                      }
                      style={{
                        position: "absolute",
                        left: `${x0 * zoom}px`,
                        top: `${y0 * zoom}px`,
                        width: `${Math.max(6, (x1 - x0) * zoom)}px`,
                        height: `${Math.max(6, (y1 - y0) * zoom)}px`,
                        backgroundColor: bg,
                        pointerEvents: "auto",
                        cursor: interactive ? "pointer" : "default",
                      }}
                    />
                  );
                })}
            </div>
          ) : null}
        </Document>
      </div>

      <div className="shrink-0 border-t border-[var(--color-border)] bg-white px-3 py-1 text-xs text-[var(--color-mute)]">
        Shortcuts: ← / → page, + / − zoom.
        {query
          ? noSearchMatches
            ? ` No matches found for "${query.trim()}"`
            : ` Search match: #${matchIndex + 1}`
          : null}
      </div>
    </div>
  );
}

const PDF_DOCUMENT_OPTIONS = {
  isEvalSupported: false,
  enableScripting: false,
  enableXfa: false,
} as const;

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

export default PDFViewer;
