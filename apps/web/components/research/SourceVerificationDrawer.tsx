"use client";

import * as DialogPrimitive from "@radix-ui/react-dialog";
import { useQuery } from "@tanstack/react-query";
import {
  AlertTriangle,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  FileCheck2,
  Loader2,
  X,
} from "lucide-react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import type { ReactNode } from "react";

import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { IconButton } from "@/components/ui/IconButton";
import { QueryErrorState } from "@/components/ui/QueryErrorState";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { fetchMatterAttachmentBlob } from "@/lib/api/endpoints-matters";
import {
  fetchAuthorityDocumentView,
  fetchStatuteSection,
} from "@/lib/api/endpoints-research";
import { getVaultDocumentDetail } from "@/lib/api/vaults-knowledge";
import { formatLegalDate } from "@/lib/dates";
import { codeLabel } from "@/lib/display-labels";
import { authorityViewerHref, internalAppHref } from "@/lib/safe-href";

const LazyPDFViewer = dynamic(
  () => import("@/components/document/PDFViewer").then((mod) => mod.PDFViewer),
  { ssr: false },
);

const LazyDocxViewer = dynamic(
  () => import("@/components/document/DocxViewer").then((mod) => mod.DocxViewer),
  { ssr: false },
);

export type SourceVerificationTarget =
  | {
      kind: "vault_document";
      vaultId: string;
      documentId: string;
      filename?: string | null;
      pageNumber?: number | null;
      quote?: string | null;
      columnLabel?: string | null;
    }
  | {
      kind: "authority";
      authorityId: string;
      title?: string | null;
      citationText?: string | null;
      pageNumber?: number | null;
      quote?: string | null;
      returnHref?: string | null;
    }
  | {
      kind: "statute_section";
      statuteId: string;
      sectionNumber: string;
      actName?: string | null;
      quote?: string | null;
    }
  | {
      kind: "matter_document";
      matterId: string;
      attachmentId: string;
      filename?: string | null;
      contentType?: string | null;
      pageNumber?: number | null;
      quote?: string | null;
    };

/**
 * Highlights a verbatim or whitespace-normalized quote inside extracted page
 * text without rewriting or altering any characters of the original text.
 */
export function renderHighlightedLegalText(
  text: string,
  quote?: string | null,
): ReactNode {
  const cleanedQuote = quote?.trim() ?? "";
  if (!text || cleanedQuote.length < 4) return text;

  const lowerText = text.toLowerCase();
  const lowerQuote = cleanedQuote.toLowerCase();
  const directIdx = lowerText.indexOf(lowerQuote);
  if (directIdx !== -1) {
    return (
      <>
        {text.slice(0, directIdx)}
        <mark
          data-testid="source-verification-highlight"
          className="rounded-sm bg-[var(--color-warn-bg)] px-0.5 text-[var(--color-ink)] ring-1 ring-[var(--color-warn-border)]"
        >
          {text.slice(directIdx, directIdx + cleanedQuote.length)}
        </mark>
        {text.slice(directIdx + cleanedQuote.length)}
      </>
    );
  }

  // Fallback: whitespace-flexible regex match across line breaks / OCR spacing.
  const words = cleanedQuote.split(/\s+/).filter(Boolean);
  const tokens: string[] = [];
  for (let i = 0; i < words.length && i < 24; i += 1) {
    tokens.push(words[i]!.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  }
  if (tokens.length < 2) return text;

  try {
    const pattern = new RegExp(tokens.join("\\s+"), "i");
    const matched = pattern.exec(text);
    if (!matched || matched.index < 0) return text;
    const start = matched.index;
    const end = start + matched[0].length;
    return (
      <>
        {text.slice(0, start)}
        <mark
          data-testid="source-verification-highlight"
          className="rounded-sm bg-[var(--color-warn-bg)] px-0.5 text-[var(--color-ink)] ring-1 ring-[var(--color-warn-border)]"
        >
          {text.slice(start, end)}
        </mark>
        {text.slice(end)}
      </>
    );
  } catch {
    return text;
  }
}

function buildFullPageHref(
  target: SourceVerificationTarget,
  activePage: number,
): string | null {
  switch (target.kind) {
    case "authority":
      return authorityViewerHref(target.authorityId, target.returnHref ?? null);
    case "statute_section":
      return internalAppHref(
        `/app/statutes/${encodeURIComponent(target.statuteId)}/sections/${encodeURIComponent(target.sectionNumber)}`,
      );
    case "matter_document":
      return internalAppHref(
        `/app/matters/${encodeURIComponent(target.matterId)}/documents/${encodeURIComponent(target.attachmentId)}/view`,
      );
    case "vault_document": {
      const pageNum = Math.max(1, activePage || target.pageNumber || 1);
      return internalAppHref(
        `/app/vaults?vault=${encodeURIComponent(target.vaultId)}&doc=${encodeURIComponent(target.documentId)}&page=${pageNum}&view=full`,
      );
    }
  }
}

export function SourceVerificationDrawer({
  target,
  onClose,
}: {
  target: SourceVerificationTarget | null;
  onClose: () => void;
}) {
  const [activePage, setActivePage] = useState<number>(1);

  useEffect(() => {
    if (!target) return;
    if ("pageNumber" in target && target.pageNumber && target.pageNumber > 0) {
      setActivePage(target.pageNumber);
    } else {
      setActivePage(1);
    }
  }, [target]);

  const vaultDocQuery = useQuery({
    queryKey: [
      "source-verify-vault-doc",
      target?.kind === "vault_document" ? target.vaultId : null,
      target?.kind === "vault_document" ? target.documentId : null,
    ],
    queryFn: () => {
      if (!target || target.kind !== "vault_document") {
        throw new Error("Invalid vault document target");
      }
      return getVaultDocumentDetail(target.vaultId, target.documentId);
    },
    enabled: target?.kind === "vault_document",
  });

  const authorityQuery = useQuery({
    queryKey: [
      "source-verify-authority",
      target?.kind === "authority" ? target.authorityId : null,
    ],
    queryFn: ({ signal }) => {
      if (!target || target.kind !== "authority") {
        throw new Error("Invalid authority target");
      }
      return fetchAuthorityDocumentView(target.authorityId, { signal });
    },
    enabled: target?.kind === "authority",
  });

  const statuteQuery = useQuery({
    queryKey: [
      "source-verify-statute",
      target?.kind === "statute_section" ? target.statuteId : null,
      target?.kind === "statute_section" ? target.sectionNumber : null,
    ],
    queryFn: ({ signal }) => {
      if (!target || target.kind !== "statute_section") {
        throw new Error("Invalid statute target");
      }
      return fetchStatuteSection(target.statuteId, target.sectionNumber, {
        signal,
      });
    },
    enabled: target?.kind === "statute_section",
  });

  const matterBlobQuery = useQuery({
    queryKey: [
      "source-verify-matter-doc",
      target?.kind === "matter_document" ? target.matterId : null,
      target?.kind === "matter_document" ? target.attachmentId : null,
    ],
    queryFn: ({ signal }) => {
      if (!target || target.kind !== "matter_document") {
        throw new Error("Invalid matter document target");
      }
      return fetchMatterAttachmentBlob({
        matterId: target.matterId,
        attachmentId: target.attachmentId,
        inline: true,
        signal,
      });
    },
    enabled: target?.kind === "matter_document",
  });

  const [matterPlainText, setMatterPlainText] = useState<string | null>(null);
  useEffect(() => {
    const blob = matterBlobQuery.data;
    if (!blob || target?.kind !== "matter_document") {
      setMatterPlainText(null);
      return;
    }
    const lowerName = (target.filename ?? "").toLowerCase();
    const mime = (target.contentType || blob.type || "").toLowerCase();
    const isPdf = mime.includes("pdf") || lowerName.endsWith(".pdf");
    const isDocx =
      mime.includes("wordprocessingml") || lowerName.endsWith(".docx");
    if (isPdf || isDocx) {
      setMatterPlainText(null);
      return;
    }
    let cancelled = false;
    blob
      .text()
      .then((txt) => {
        if (!cancelled) setMatterPlainText(txt);
      })
      .catch(() => {
        if (!cancelled) setMatterPlainText(null);
      });
    return () => {
      cancelled = true;
    };
  }, [matterBlobQuery.data, target]);

  // Auto-jump to the page containing `quote` when `pageNumber` wasn't explicitly set.
  const vaultPages = vaultDocQuery.data?.pages ?? [];
  useEffect(() => {
    if (
      target?.kind !== "vault_document" ||
      target.pageNumber ||
      !target.quote ||
      vaultPages.length === 0
    ) {
      return;
    }
    const needle = target.quote.trim().toLowerCase();
    if (needle.length < 4) return;
    const hit = vaultPages.find((p) => p.text.toLowerCase().includes(needle));
    if (hit) setActivePage(hit.page_number);
  }, [target, vaultPages]);

  const authorityPages = useMemo(() => {
    const pages = authorityQuery.data?.pages ?? [];
    return pages.map((page, index) => ({
      pageNumber: page.page_number ?? index + 1,
      text: page.text,
    }));
  }, [authorityQuery.data?.pages]);

  useEffect(() => {
    if (
      target?.kind !== "authority" ||
      target.pageNumber ||
      !target.quote ||
      authorityPages.length === 0
    ) {
      return;
    }
    const needle = target.quote.trim().toLowerCase();
    if (needle.length < 4) return;
    const hit = authorityPages.find((p) =>
      p.text.toLowerCase().includes(needle),
    );
    if (hit) setActivePage(hit.pageNumber);
  }, [authorityPages, target]);

  const fullPageHref = target ? buildFullPageHref(target, activePage) : null;

  const heading = useMemo(() => {
    if (!target) return "Verify source";
    switch (target.kind) {
      case "vault_document":
        return (
          vaultDocQuery.data?.filename ??
          target.filename ??
          "Vault source document"
        );
      case "authority":
        return (
          authorityQuery.data?.title ??
          target.title ??
          target.citationText ??
          "Cited authority"
        );
      case "statute_section":
        return `${statuteQuery.data?.statute.short_name || statuteQuery.data?.statute.long_name || target.actName || "Statute"} — Section ${target.sectionNumber}`;
      case "matter_document":
        return target.filename ?? "Matter document";
    }
  }, [
    authorityQuery.data?.title,
    statuteQuery.data?.statute.long_name,
    statuteQuery.data?.statute.short_name,
    target,
    vaultDocQuery.data?.filename,
  ]);

  return (
    <DialogPrimitive.Root
      open={Boolean(target)}
      onOpenChange={(nextOpen) => {
        if (!nextOpen) onClose();
      }}
    >
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-black/35" />
        <DialogPrimitive.Content
          data-testid="source-verification-drawer"
          className="fixed inset-y-0 right-0 z-50 flex h-full w-full max-w-2xl flex-col overflow-hidden border-l border-[var(--color-line)] bg-[var(--color-bg)] shadow-2xl focus:outline-none"
        >
          <div className="flex shrink-0 items-start justify-between gap-3 border-b border-[var(--color-line)] bg-[var(--color-bg)] px-5 py-4">
            <div className="flex min-w-0 flex-col gap-1">
              <div className="flex flex-wrap items-center gap-2 text-xs text-[var(--color-mute)]">
                <FileCheck2 className="h-3.5 w-3.5 text-[var(--color-brand-700)]" aria-hidden />
                <span className="font-semibold uppercase tracking-[0.06em]">
                  Inline source verification
                </span>
                {target?.kind === "vault_document" && target.columnLabel ? (
                  <Badge tone="brand">{target.columnLabel}</Badge>
                ) : null}
              </div>
              <DialogPrimitive.Title className="break-words text-base font-semibold text-[var(--color-ink)]">
                {heading}
              </DialogPrimitive.Title>
              <DialogPrimitive.Description className="sr-only">
                Inspect the cited primary source passage in place without leaving your current workspace.
              </DialogPrimitive.Description>
            </div>
            <div className="flex shrink-0 items-center gap-1.5">
              {fullPageHref ? (
                <Link
                  href={fullPageHref}
                  target="_blank"
                  rel="noreferrer"
                  data-testid="source-verification-open-full-page"
                  className="inline-flex h-8 items-center gap-1.5 rounded-md border border-[var(--color-line)] bg-[var(--color-bg)] px-2.5 text-xs font-medium text-[var(--color-ink-2)] hover:bg-[var(--color-bg-2)] hover:text-[var(--color-ink)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-brand-500)]"
                >
                  Open full page
                  <ExternalLink className="h-3.5 w-3.5" aria-hidden />
                </Link>
              ) : null}
              <DialogPrimitive.Close asChild>
                <IconButton
                  label="Close source verification"
                  variant="ghost"
                  size="sm"
                  data-testid="source-verification-close"
                >
                  <X className="h-4 w-4" aria-hidden />
                </IconButton>
              </DialogPrimitive.Close>
            </div>
          </div>

          {target && "quote" in target && target.quote ? (
            <div
              data-testid="source-verification-quoted-excerpt"
              className="shrink-0 border-b border-[var(--color-line-2)] bg-[var(--color-bg-2)] px-5 py-2.5 text-xs text-[var(--color-ink-2)]"
            >
              <span className="font-semibold text-[var(--color-ink)]">
                Cited excerpt:{" "}
              </span>
              <span className="font-serif italic">“{target.quote}”</span>
            </div>
          ) : null}

          <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
            {target?.kind === "vault_document" ? (
              vaultDocQuery.isPending ? (
                <div className="flex items-center gap-2 px-5 py-8 text-sm text-[var(--color-mute)]">
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
                  Loading vault document pages…
                </div>
              ) : vaultDocQuery.isError ? (
                <div className="px-5 py-4">
                  <QueryErrorState
                    title="Could not load vault document"
                    error={vaultDocQuery.error}
                    onRetry={() => {
                      void vaultDocQuery.refetch();
                    }}
                  />
                </div>
              ) : vaultPages.length === 0 ? (
                <p className="px-5 py-4 text-sm text-[var(--color-mute)]">
                  No extracted text pages are available for this document yet.
                </p>
              ) : (
                <PaginatedSerifReader
                  pages={vaultPages.map((p) => ({
                    pageNumber: p.page_number,
                    text: p.text,
                  }))}
                  activePage={activePage}
                  onPageChange={setActivePage}
                  quote={target.quote}
                />
              )
            ) : null}

            {target?.kind === "authority" ? (
              authorityQuery.isPending ? (
                <div className="flex items-center gap-2 px-5 py-8 text-sm text-[var(--color-mute)]">
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
                  Loading judgment text…
                </div>
              ) : authorityQuery.isError ? (
                <div className="px-5 py-4">
                  <QueryErrorState
                    title="Could not load judgment"
                    error={authorityQuery.error}
                    onRetry={() => {
                      void authorityQuery.refetch();
                    }}
                  />
                </div>
              ) : authorityQuery.data ? (
                <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
                  <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-[var(--color-line-2)] bg-[var(--color-bg)] px-5 py-2.5 text-xs text-[var(--color-mute)]">
                    <span>{authorityQuery.data.court_name}</span>
                    {authorityQuery.data.decision_date ? (
                      <span>
                        · {formatLegalDate(authorityQuery.data.decision_date)}
                      </span>
                    ) : null}
                    {authorityQuery.data.neutral_citation ||
                    authorityQuery.data.case_reference ? (
                      <span className="font-mono text-[var(--color-ink-2)]">
                        ·{" "}
                        {authorityQuery.data.neutral_citation ??
                          authorityQuery.data.case_reference}
                      </span>
                    ) : null}
                    <StatusBadge
                      status={authorityQuery.data.legal_review_status}
                    />
                  </div>
                  {authorityQuery.data.text_state !== "available" ||
                  authorityPages.length === 0 ? (
                    <div className="p-5">
                      <div className="rounded-lg border border-[var(--color-warn-border)] bg-[var(--color-warn-bg)] p-3 text-xs text-[var(--color-warn-text)]">
                        {authorityQuery.data.text_withheld_reason ??
                          authorityQuery.data.summary ??
                          "Full judgment text is not extracted in the local corpus."}
                      </div>
                    </div>
                  ) : (
                    <PaginatedSerifReader
                      pages={authorityPages}
                      activePage={activePage}
                      onPageChange={setActivePage}
                      quote={target.quote}
                    />
                  )}
                </div>
              ) : null
            ) : null}

            {target?.kind === "statute_section" ? (
              statuteQuery.isPending ? (
                <div className="flex items-center gap-2 px-5 py-8 text-sm text-[var(--color-mute)]">
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
                  Loading statutory section…
                </div>
              ) : statuteQuery.isError ? (
                <div className="px-5 py-4">
                  <QueryErrorState
                    title="Could not load statute section"
                    error={statuteQuery.error}
                    onRetry={() => {
                      void statuteQuery.refetch();
                    }}
                  />
                </div>
              ) : statuteQuery.data ? (
                <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-5 py-4">
                  <div className="flex flex-wrap items-center gap-2">
                    <StatusBadge
                      status={statuteQuery.data.section.verification_status}
                    />
                    {statuteQuery.data.section.legal_status ? (
                      <Badge tone="neutral">
                        {codeLabel(statuteQuery.data.section.legal_status)}
                      </Badge>
                    ) : null}
                    {statuteQuery.data.section.section_label ? (
                      <span className="text-sm font-medium text-[var(--color-ink-2)]">
                        {statuteQuery.data.section.section_label}
                      </span>
                    ) : null}
                  </div>
                  {statuteQuery.data.section.is_provisional ||
                  statuteQuery.data.section.verification_status ===
                    "unverified" ||
                  statuteQuery.data.section.verification_status ===
                    "quarantined" ? (
                    <div
                      role="status"
                      data-testid="source-verification-statute-caution"
                      className="flex items-start gap-2 rounded-md border border-[var(--color-warn-border)] bg-[var(--color-warn-bg)] p-3 text-xs text-[var(--color-warn-text)]"
                    >
                      <AlertTriangle
                        className="mt-0.5 h-4 w-4 shrink-0"
                        aria-hidden
                      />
                      <span>
                        {statuteQuery.data.section.quarantine_reason ??
                          "This section has not completed official Gazette verification. Confirm against the official Gazette before filing."}
                      </span>
                    </div>
                  ) : null}
                  <div
                    data-testid="source-verification-statute-body"
                    className="max-w-[72ch] whitespace-pre-line font-serif text-[1.02rem] leading-[1.8] text-[var(--color-ink)]"
                  >
                    {renderHighlightedLegalText(
                      statuteQuery.data.section.section_text ??
                        "Section text is not yet available.",
                      target.quote,
                    )}
                  </div>
                </div>
              ) : null
            ) : null}

            {target?.kind === "matter_document" ? (
              matterBlobQuery.isPending ? (
                <div className="flex items-center gap-2 px-5 py-8 text-sm text-[var(--color-mute)]">
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
                  Loading authorized document…
                </div>
              ) : matterBlobQuery.isError ? (
                <div className="px-5 py-4">
                  <QueryErrorState
                    title="Could not load matter document"
                    error={matterBlobQuery.error}
                    onRetry={() => {
                      void matterBlobQuery.refetch();
                    }}
                  />
                </div>
              ) : matterBlobQuery.data ? (
                (() => {
                  const blob = matterBlobQuery.data;
                  const lowerName = (target.filename ?? "").toLowerCase();
                  const mime = (
                    target.contentType ||
                    blob.type ||
                    ""
                  ).toLowerCase();
                  const isPdf =
                    mime.includes("pdf") || lowerName.endsWith(".pdf");
                  const isDocx =
                    mime.includes("wordprocessingml") ||
                    lowerName.endsWith(".docx");
                  if (isPdf) {
                    return (
                      <div className="flex min-h-0 flex-1 flex-col overflow-hidden p-4">
                        <LazyPDFViewer
                          url=""
                          file={blob}
                          filename={target.filename ?? "document.pdf"}
                          allowDownload={false}
                          page={activePage}
                          onPageChange={setActivePage}
                          className="min-h-0 flex-1"
                        />
                      </div>
                    );
                  }
                  if (isDocx) {
                    return (
                      <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
                        <LazyDocxViewer
                          blob={blob}
                          filename={target.filename ?? "document.docx"}
                        />
                      </div>
                    );
                  }
                  return (
                    <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
                      <div
                        data-testid="source-verification-matter-text"
                        className="max-w-[72ch] whitespace-pre-wrap font-serif text-[1.02rem] leading-[1.8] text-[var(--color-ink)]"
                      >
                        {renderHighlightedLegalText(
                          matterPlainText ?? "Loading text preview…",
                          target.quote,
                        )}
                      </div>
                    </div>
                  );
                })()
              ) : null
            ) : null}
          </div>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}

export function PaginatedSerifReader({
  pages,
  activePage,
  onPageChange,
  quote,
}: {
  pages: Array<{ pageNumber: number; text: string }>;
  activePage: number;
  onPageChange: (page: number) => void;
  quote?: string | null;
}) {
  const currentIndex = Math.max(
    0,
    pages.findIndex((p) => p.pageNumber === activePage),
  );
  const current = pages[currentIndex] ?? pages[0];
  const hasPrev = currentIndex > 0;
  const hasNext = currentIndex < pages.length - 1;

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
      {/* BUG-14: Dedicated non-scrolling toolbar outside and above the scrollable document container. */}
      <div
        data-testid="source-verification-page-toolbar"
        className="relative z-10 flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-[var(--color-line)] bg-[var(--color-bg-2)] px-5 py-2.5 text-xs"
      >
        <span
          data-testid="source-verification-page-indicator"
          className="font-medium text-[var(--color-ink)]"
        >
          Page {current?.pageNumber ?? 1} of{" "}
          {pages[pages.length - 1]?.pageNumber ?? pages.length}
        </span>
        <div className="flex items-center gap-1.5">
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={!hasPrev}
            onClick={() => {
              const prev = pages[currentIndex - 1];
              if (prev) onPageChange(prev.pageNumber);
            }}
          >
            <ChevronLeft className="h-3.5 w-3.5" aria-hidden />
            Previous
          </Button>
          <select
            aria-label="Jump to page"
            data-testid="source-verification-page-select"
            value={current?.pageNumber ?? 1}
            onChange={(e) => onPageChange(Number(e.target.value))}
            className="h-8 rounded-md border border-[var(--color-line)] bg-[var(--color-bg)] px-2 text-xs text-[var(--color-ink)]"
          >
            {pages.map((p) => (
              <option key={p.pageNumber} value={p.pageNumber}>
                Page {p.pageNumber}
              </option>
            ))}
          </select>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={!hasNext}
            onClick={() => {
              const next = pages[currentIndex + 1];
              if (next) onPageChange(next.pageNumber);
            }}
          >
            Next
            <ChevronRight className="h-3.5 w-3.5" aria-hidden />
          </Button>
        </div>
      </div>

      <div
        data-testid="source-verification-scroll-body"
        className="min-h-0 flex-1 overflow-y-auto px-5 py-4"
      >
        <div
          data-testid="source-verification-page-body"
          className="max-w-[72ch] whitespace-pre-line rounded-lg border border-[var(--color-line-2)] bg-[var(--color-bg)] p-4 font-serif text-[1.02rem] leading-[1.8] text-[var(--color-ink)]"
        >
          {renderHighlightedLegalText(current?.text ?? "", quote)}
        </div>
      </div>
    </div>
  );
}
