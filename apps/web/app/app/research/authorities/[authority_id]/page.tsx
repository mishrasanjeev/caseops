"use client";

/**
 * In-app judgment viewer (Aishwarya 2026-12-03 row 5; J05/J06, US-014G).
 *
 * Court and judge case lists open a case here. The page shows the case
 * metadata, the judgment text CaseOps extracted (split on the page numbers
 * the judgment prints, when it prints them), the verified official source
 * through the typed source action, and an honest note when the original PDF
 * was not retained. Text the source rules do not allow is never sent by the
 * API, so this page only explains why it is withheld.
 */
import { useQuery } from "@tanstack/react-query";
import {
  ArrowLeft,
  ChevronDown,
  ChevronUp,
  Download,
  FileText,
  Search,
  ShieldAlert,
} from "lucide-react";
import Link from "next/link";
import { useParams, useSearchParams } from "next/navigation";
import { useMemo, useState, type ReactNode } from "react";

import { SourceAction } from "@/components/app/SourceAction";
import { CitationTreatmentPanel } from "@/components/research/CitationTreatmentPanel";
import { LegalHandoffBar } from "@/components/research/LegalHandoffBar";
import { Button } from "@/components/ui/Button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/Card";
import { EmptyState } from "@/components/ui/EmptyState";
import { IconButton } from "@/components/ui/IconButton";
import { Input } from "@/components/ui/Input";
import { PageHeader } from "@/components/ui/PageHeader";
import { QueryErrorState } from "@/components/ui/QueryErrorState";
import { ReadingColumn } from "@/components/ui/ReadingColumn";
import { Skeleton } from "@/components/ui/Skeleton";
import {
  fetchAuthorityDocumentView,
  type AuthorityDocumentView,
} from "@/lib/api/endpoints";
import { formatLegalDate } from "@/lib/dates";
import { safeDownloadName, saveBlob } from "@/lib/download";
import { viewerBackHref } from "@/lib/safe-href";

const REVIEW_LABELS: Record<string, string> = {
  unreviewed: "Not yet reviewed by a CaseOps legal-source reviewer",
  first_reviewed: "First legal-source review recorded",
  verified: "Verified by two legal-source reviewers",
  rejected: "Rejected in legal-source review",
};

function humanise(value: string): string {
  const text = value.replace(/_/g, " ");
  return text.charAt(0).toUpperCase() + text.slice(1);
}

function backLabel(path: string): string {
  const pathname = path.split("?")[0] ?? path;
  if (pathname.startsWith("/app/courts/judges/")) return "Back to judge profile";
  if (pathname.startsWith("/app/courts/")) return "Back to court profile";
  if (pathname === "/app/courts") return "Back to courts";
  if (pathname === "/app/research/saved") return "Back to saved research";
  if (pathname === "/app/research/reviews") return "Back to intelligent review";
  return "Back to research";
}

export default function AuthorityViewerPage() {
  const params = useParams<{ authority_id: string }>();
  const searchParams = useSearchParams();
  const authorityId = typeof params?.authority_id === "string" ? params.authority_id : "";
  const back = viewerBackHref(searchParams?.get("from")) ?? "/app/research";
  const query = useQuery({
    queryKey: ["authorities", authorityId, "view"],
    queryFn: () => fetchAuthorityDocumentView(authorityId),
    enabled: Boolean(authorityId),
  });

  const backLink = (
    <Link
      href={back}
      className="inline-flex w-fit items-center gap-1.5 text-xs font-medium text-[var(--color-mute)] hover:text-[var(--color-ink)]"
    >
      <ArrowLeft className="h-3.5 w-3.5" aria-hidden /> {backLabel(back)}
    </Link>
  );

  if (query.isPending) {
    return (
      <ReadingColumn className="flex flex-col gap-4">
        {backLink}
        <Skeleton className="h-12 w-full" />
        <Skeleton className="h-96 w-full" />
      </ReadingColumn>
    );
  }
  if (query.isError) {
    return (
      <ReadingColumn className="flex flex-col gap-4">
        {backLink}
        <QueryErrorState
          title="Could not load this judgment"
          error={query.error}
          onRetry={query.refetch}
        />
      </ReadingColumn>
    );
  }
  const doc = query.data;
  if (!doc) return null;

  const formattedDecisionDate = doc.decision_date
    ? formatLegalDate(doc.decision_date)
    : null;
  const description = [
    doc.court_name,
    formattedDecisionDate ? `Decided ${formattedDecisionDate}` : null,
  ]
    .filter(Boolean)
    .join(" · ");

  const handleDownloadText = () => {
    const headerLines = [
      doc.title,
      [
        doc.court_name,
        formattedDecisionDate ? `Decided ${formattedDecisionDate}` : null,
      ]
        .filter(Boolean)
        .join(" | "),
      [doc.neutral_citation, doc.case_number ?? doc.case_reference]
        .filter(Boolean)
        .join(" | "),
      "",
      doc.provenance_note,
      "",
    ].filter((line, idx, arr) => line !== "" || (idx > 0 && arr[idx - 1] !== ""));
    const body = doc.pages
      .map((page) =>
        page.page_number
          ? `--- Page ${page.page_number} ---\n${page.text}`
          : page.text,
      )
      .join("\n\n");
    const blob = new Blob([[...headerLines, body].join("\n")], {
      type: "text/plain;charset=utf-8",
    });
    saveBlob(blob, safeDownloadName(`${doc.title}.txt`, "caseops-judgment.txt"));
  };

  const canDownloadText = doc.text_state === "available" && doc.pages.length > 0;
  const currentViewerPath = `/app/research/authorities/${encodeURIComponent(authorityId)}`;

  return (
    <ReadingColumn className="flex flex-col gap-6" data-testid="authority-viewer">
      {backLink}
      <PageHeader
        eyebrow={humanise(doc.document_type)}
        title={<span className="[overflow-wrap:anywhere]">{doc.title}</span>}
        description={description}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {canDownloadText ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={handleDownloadText}
                data-testid="authority-viewer-download"
              >
                <Download className="h-4 w-4" aria-hidden />
                Download text
              </Button>
            ) : null}
            {doc.source_action.state === "available" ? (
              <SourceAction action={doc.source_action} originSurface="research" />
            ) : null}
          </div>
        }
      />
      <LegalHandoffBar
        title={doc.title}
        summaryBody={doc.summary || doc.neutral_citation || doc.title}
      />
      {/* Text first: on a phone the judgment follows the header directly; on
          wide screens the case details and citation treatment sit in a rail beside it. */}
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-[minmax(0,1fr)_minmax(18rem,22rem)] xl:items-start">
        <article
          className="min-w-0"
          aria-labelledby="authority-viewer-text-heading"
          data-testid="authority-viewer-text"
        >
          <JudgmentText doc={doc} />
        </article>
        <aside className="flex min-w-0 flex-col gap-4" aria-label="Case details">
          <CaseDetails doc={doc} />
          <CitationTreatmentPanel
            authorityId={authorityId}
            fromPath={currentViewerPath}
          />
          <ProvenanceCard doc={doc} />
        </aside>
      </div>
    </ReadingColumn>
  );
}

function Detail({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs font-semibold text-[var(--color-mute-2)]">
        {label}
      </dt>
      <dd className="mt-0.5 break-words text-sm text-[var(--color-ink)]">{children}</dd>
    </div>
  );
}

function CaseDetails({ doc }: { doc: AuthorityDocumentView }) {
  const bench = doc.judges.length ? doc.judges.join(", ") : doc.bench_name;
  const caseNumber = doc.case_number ?? doc.case_reference;
  return (
    <Card>
      <CardHeader>
        <CardTitle>Case details</CardTitle>
      </CardHeader>
      <CardContent>
        <dl className="grid gap-3 sm:grid-cols-2 xl:grid-cols-1">
          <Detail label="Court">{doc.court_name}</Detail>
          {bench ? <Detail label="Bench">{bench}</Detail> : null}
          <Detail label="Decided">
            <span className="tabular">
              {doc.decision_date ? formatLegalDate(doc.decision_date) : "Date not recorded"}
            </span>
          </Detail>
          {caseNumber ? (
            <Detail label="Case number">
              <span className="tabular-nums text-xs">{caseNumber}</span>
            </Detail>
          ) : null}
          {doc.case_reference && doc.case_reference !== caseNumber ? (
            <Detail label="Case reference">
              <span className="tabular-nums text-xs">{doc.case_reference}</span>
            </Detail>
          ) : null}
          {doc.neutral_citation ? (
            <Detail label="Neutral citation">
              <span className="tabular-nums text-xs">{doc.neutral_citation}</span>
            </Detail>
          ) : null}
          {doc.sections_cited.length ? (
            <Detail label="Provisions cited">
              <ul className="flex flex-col gap-0.5">
                {doc.sections_cited.map((section) => (
                  <li key={section}>{section}</li>
                ))}
              </ul>
            </Detail>
          ) : null}
        </dl>
      </CardContent>
    </Card>
  );
}

function ProvenanceCard({ doc }: { doc: AuthorityDocumentView }) {
  return (
    <Card data-testid="authority-viewer-provenance">
      <CardHeader>
        <CardTitle>Source and provenance</CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-3 text-sm text-[var(--color-ink-2)]">
        <p className="leading-relaxed">{doc.provenance_note}</p>
        <dl className="grid gap-3">
          <Detail label="Source">{doc.source_label}</Detail>
          {doc.source_file_name ? (
            <Detail label="Court file">
              <span className="tabular-nums text-xs [overflow-wrap:anywhere]">
                {doc.source_file_name}
              </span>
            </Detail>
          ) : null}
          <Detail label="Legal-source review">
            {REVIEW_LABELS[doc.legal_review_status] ?? humanise(doc.legal_review_status)}
          </Detail>
        </dl>
        {/* An openable official source sits in the page header; otherwise show
            why nothing opens, with Report for the source-health queue. */}
        {doc.source_action.state !== "available" ? (
          <div className="flex min-w-0 flex-wrap">
            <SourceAction action={doc.source_action} originSurface="research" />
          </div>
        ) : null}
      </CardContent>
    </Card>
  );
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

type PageHighlightSegment = {
  text: string;
  matchIndex: number | null;
};

function JudgmentText({ doc }: { doc: AuthorityDocumentView }) {
  const initialPageValue = String(doc.pages[0]?.page_number ?? 1);
  const [selectedPage, setSelectedPage] = useState<string>(initialPageValue);
  const [findQuery, setFindQuery] = useState<string>("");
  const [activeMatchIndex, setActiveMatchIndex] = useState<number>(0);

  const needle = findQuery.trim();
  const highlightPlan = useMemo(() => {
    if (!needle || doc.text_state !== "available" || doc.pages.length === 0) {
      return {
        totalMatches: 0,
        matchPageNumbers: [] as Array<number | null>,
        pagesSegments: [] as PageHighlightSegment[][],
      };
    }
    const regex = new RegExp(escapeRegExp(needle), "gi");
    let runningIndex = 0;
    const matchPageNumbers: Array<number | null> = [];
    const pagesSegments: PageHighlightSegment[][] = doc.pages.map((page) => {
      const segments: PageHighlightSegment[] = [];
      let lastIdx = 0;
      regex.lastIndex = 0;
      for (const match of page.text.matchAll(regex)) {
        const start = match.index ?? 0;
        if (start > lastIdx) {
          segments.push({
            text: page.text.slice(lastIdx, start),
            matchIndex: null,
          });
        }
        const matchedText = match[0];
        segments.push({
          text: matchedText,
          matchIndex: runningIndex,
        });
        matchPageNumbers.push(page.page_number ?? null);
        runningIndex += 1;
        lastIdx = start + matchedText.length;
      }
      if (lastIdx < page.text.length) {
        segments.push({
          text: page.text.slice(lastIdx),
          matchIndex: null,
        });
      }
      return segments;
    });
    return {
      totalMatches: runningIndex,
      matchPageNumbers,
      pagesSegments,
    };
  }, [needle, doc.pages, doc.text_state]);

  if (doc.text_state !== "available" || doc.pages.length === 0) {
    return (
      <>
        <h2 id="authority-viewer-text-heading" className="sr-only">
          Judgment text
        </h2>
        <EmptyState
          icon={doc.text_state === "withheld" ? ShieldAlert : FileText}
          title={
            doc.text_state === "withheld"
              ? "The judgment text is not shown"
              : "No judgment text is available"
          }
          description={
            doc.text_withheld_reason ??
            "No text could be extracted from this judgment when it was indexed."
          }
        />
      </>
    );
  }
  const numbered = doc.page_boundaries === "source_page_markers";
  const pageTotal = doc.stated_page_count ?? doc.pages.length;
  const totalMatches = highlightPlan.totalMatches;
  const safeActiveMatch =
    totalMatches > 0 ? Math.min(activeMatchIndex, totalMatches - 1) : 0;

  const jumpToMatch = (targetIndex: number) => {
    if (totalMatches === 0) return;
    const bounded = ((targetIndex % totalMatches) + totalMatches) % totalMatches;
    setActiveMatchIndex(bounded);
    const targetPage = highlightPlan.matchPageNumbers[bounded];
    if (targetPage) {
      setSelectedPage(String(targetPage));
    }
    if (typeof document !== "undefined") {
      const el = document.getElementById(`authority-match-${bounded}`);
      el?.scrollIntoView?.({ block: "center", behavior: "smooth" });
    }
  };

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-2 border-b border-[var(--color-line)] pb-3 sm:flex-row sm:items-baseline sm:justify-between">
        <h2
          id="authority-viewer-text-heading"
          className="text-base font-semibold tracking-tight text-[var(--color-ink)]"
        >
          Judgment text
        </h2>
        <span className="text-xs text-[var(--color-mute)]">
          {numbered
            ? `${doc.pages.length} of ${pageTotal} printed pages`
            : "Continuous text (page boundaries not preserved)"}
        </span>
      </div>
      {doc.has_ocr_encoding_artifacts || doc.text_quality_warning ? (
        <div
          role="note"
          data-testid="authority-viewer-ocr-warning"
          className="rounded-md border border-[var(--color-line)] px-4 py-3 text-xs leading-relaxed text-[var(--color-warning-700)]"
        >
          {doc.text_quality_warning ??
            "The extracted text layer from the source court PDF contains OCR or font-encoding artifacts (such as CID glyph codes). CaseOps preserves the extracted text verbatim without rewriting legal text; verify key passages against the official court copy."}
        </div>
      ) : null}

      <div
        data-testid="authority-sticky-reader-bar"
        className="sticky top-0 z-10 flex flex-wrap items-center gap-2 rounded-md border border-[var(--color-line)] bg-[var(--color-surface)] px-3 py-2 shadow-sm"
      >
        {numbered ? (
          <select
            aria-label="Jump to page"
            data-testid="authority-page-jump-select"
            value={selectedPage}
            disabled={doc.pages.length <= 1}
            onChange={(event) => {
              const nextPage = event.target.value;
              setSelectedPage(nextPage);
              if (typeof document !== "undefined") {
                const pageEl = document.getElementById(
                  `authority-page-${nextPage}`,
                );
                pageEl?.scrollIntoView?.({ block: "start", behavior: "smooth" });
                pageEl?.focus?.({ preventScroll: true });
              }
            }}
            className="h-9 rounded-md border border-[var(--color-line)] bg-white px-2.5 text-xs font-medium text-[var(--color-ink)] disabled:bg-[var(--color-disabled-bg)] disabled:text-[var(--color-disabled-text)]"
          >
            {doc.pages.map((page, idx) => {
              const num = page.page_number ?? idx + 1;
              return (
                <option key={num} value={String(num)}>
                  Page {num} of {pageTotal}
                </option>
              );
            })}
          </select>
        ) : null}

        <div className="relative min-w-[12rem] flex-1">
          <Search
            className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-[var(--color-mute)]"
            aria-hidden
          />
          <Input
            value={findQuery}
            onChange={(event) => {
              setFindQuery(event.target.value);
              setActiveMatchIndex(0);
            }}
            onKeyDown={(event) => {
              if (event.key === "Enter" && totalMatches > 0) {
                event.preventDefault();
                jumpToMatch(
                  event.shiftKey ? safeActiveMatch - 1 : safeActiveMatch + 1,
                );
              }
            }}
            aria-label="Find in judgment"
            placeholder="Find in judgment…"
            data-testid="authority-find-input"
            className="h-9 pl-8 text-xs"
          />
        </div>

        {needle ? (
          <div className="flex items-center gap-1">
            <span
              data-testid="authority-find-count"
              className="px-1.5 tabular-nums text-xs text-[var(--color-mute)]"
              aria-live="polite"
            >
              {totalMatches === 0
                ? "0 matches"
                : `${safeActiveMatch + 1} of ${totalMatches}`}
            </span>
            <IconButton
              label="Previous match"
              type="button"
              size="sm"
              variant="ghost"
              disabled={totalMatches === 0}
              data-testid="authority-find-prev"
              onClick={() => jumpToMatch(safeActiveMatch - 1)}
            >
              <ChevronUp className="h-4 w-4" aria-hidden />
            </IconButton>
            <IconButton
              label="Next match"
              type="button"
              size="sm"
              variant="ghost"
              disabled={totalMatches === 0}
              data-testid="authority-find-next"
              onClick={() => jumpToMatch(safeActiveMatch + 1)}
            >
              <ChevronDown className="h-4 w-4" aria-hidden />
            </IconButton>
          </div>
        ) : null}
      </div>

      {numbered && doc.pages.length > 1 ? (
        <nav aria-label="Judgment pages" className="flex flex-wrap gap-1.5">
          {doc.pages.map((page) => (
            <a
              key={page.page_number}
              href={`#authority-page-${page.page_number}`}
              className="inline-flex min-h-8 min-w-8 items-center justify-center rounded-md border border-[var(--color-line)] bg-white px-2 text-xs tabular text-[var(--color-ink-2)] hover:border-[var(--color-brand-500)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-brand-500)]"
            >
              {page.page_number}
            </a>
          ))}
        </nav>
      ) : null}
      {doc.pages.map((page, index) => {
        const segments = highlightPlan.pagesSegments[index];
        return (
          <section
            key={page.page_number ?? `continuous-${index}`}
            id={page.page_number ? `authority-page-${page.page_number}` : undefined}
            tabIndex={-1}
            aria-label={page.page_number ? `Page ${page.page_number} of ${pageTotal}` : "Judgment text"}
            className="scroll-mt-24 rounded-md border border-[var(--color-line)] bg-white px-4 py-4 outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-brand-500)] sm:px-6"
            data-testid="authority-viewer-page"
          >
            {page.page_number ? (
              <div className="mb-3 text-xs font-semibold text-[var(--color-mute-2)]">
                Page {page.page_number} of {pageTotal}
              </div>
            ) : null}
            <div className="max-w-[72ch] whitespace-pre-wrap break-words text-base leading-[1.7] text-[var(--color-ink)] [overflow-wrap:anywhere]">
              {needle && segments
                ? segments.map((seg, segIdx) =>
                    seg.matchIndex !== null ? (
                      <mark
                        key={`m-${seg.matchIndex}`}
                        id={`authority-match-${seg.matchIndex}`}
                        data-testid="authority-find-match"
                        data-active-match={
                          seg.matchIndex === safeActiveMatch ? "true" : "false"
                        }
                        className={
                          seg.matchIndex === safeActiveMatch
                            ? "rounded-sm bg-[var(--color-warning-300)] px-0.5 font-medium text-[var(--color-ink)]"
                            : "rounded-sm px-0.5 text-[var(--color-ink)]"
                        }
                      >
                        {seg.text}
                      </mark>
                    ) : (
                      <span key={`t-${segIdx}`}>{seg.text}</span>
                    ),
                  )
                : page.text}
            </div>
          </section>
        );
      })}
      {doc.text_truncated ? (
        <p role="note" className="text-xs text-[var(--color-mute)]">
          This judgment is unusually long. The first{" "}
          {doc.pages.reduce((total, page) => total + page.text.length, 0).toLocaleString()} of{" "}
          {doc.text_char_count.toLocaleString()} characters are shown.
        </p>
      ) : null}
    </div>
  );
}
