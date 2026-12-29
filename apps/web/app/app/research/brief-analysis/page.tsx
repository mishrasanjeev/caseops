"use client";

import { useMutation, useQuery } from "@tanstack/react-query";
import {
  AlertTriangle,
  ArrowLeft,
  ArrowLeftRight,
  BookOpen,
  CheckCircle2,
  FileCheck2,
  FileText,
  FileUp,
  FolderOpen,
  History,
  Quote,
  Scale,
  ShieldAlert,
  Trash2,
} from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState, type ChangeEvent } from "react";
import { toast } from "sonner";

import { MatterPicker } from "@/components/app/MatterPicker";
import { LegalHandoffBar } from "@/components/research/LegalHandoffBar";
import {
  SourceVerificationDrawer,
  type SourceVerificationTarget,
} from "@/components/research/SourceVerificationDrawer";
import { AsyncJobStatusBanner } from "@/components/ui/AsyncJobStatusBanner";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/Card";
import { EmptyState } from "@/components/ui/EmptyState";
import { Input } from "@/components/ui/Input";
import { Label } from "@/components/ui/Label";
import { PageHeader } from "@/components/ui/PageHeader";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/Tabs";
import { Textarea } from "@/components/ui/Textarea";
import { enqueueBriefAnalysisJob } from "@/lib/api/ai-jobs";
import { apiErrorMessage } from "@/lib/api/config";
import {
  fetchMatterAttachmentBlob,
  fetchMatterWorkspace,
  listMatters,
} from "@/lib/api/endpoints";
import {
  COUNTER_AUTHORITY_REASON_LABELS,
  CROSSWALK_VERIFICATION_STATUS_LABELS,
  QUOTE_VERIFICATION_STATUS_LABELS,
  STATUTE_LEGAL_STATUS_LABELS,
  VIRUS_SCAN_STATUS_LABELS,
  extractOpposingBriefFile,
  type AuthorityForumLevel,
  type BriefAnalysisResponse,
  type BriefCitedAuthorityAuditItem,
  type BriefCounterAuthorityItem,
  type BriefFileExtractionResponse,
  type BriefQuoteAuditItem,
  type BriefStatuteAuditItem,
} from "@/lib/api/endpoints-brief-and-crosswalk";
import type { WorkspaceAttachment } from "@/lib/api/workspace-types";
import {
  discardPersistedBriefRun,
  getPersistedBriefRun,
  listPersistedBriefRuns,
  savePersistedBriefRun,
  type PersistedBriefRun,
} from "@/lib/brief-analysis-runs";
import { useAsyncAiJob } from "@/lib/hooks/useAsyncAiJob";
import { CITATION_SIGNAL_SPECS, type CitationSignalColor } from "@/lib/citation-treatment";
import { cn } from "@/lib/cn";
import { formatLegalDate, formatLegalDateTime } from "@/lib/dates";
import { codeLabel, forumLevelLabel } from "@/lib/display-labels";
import { internalAppHref } from "@/lib/safe-href";
import { useUrlQueryParams } from "@/lib/use-url-query-state";

type BriefResultTab = "authorities" | "quotes" | "statutes" | "counters";
const BRIEF_RESULT_TABS = new Set<BriefResultTab>([
  "authorities",
  "quotes",
  "statutes",
  "counters",
]);

function buildBriefAnalysisReturnHref(): string {
  const search = typeof window !== "undefined" ? window.location.search : "";
  return `/app/research/brief-analysis${search}`;
}

function formatBriefExecutiveSummary(result: BriefAnalysisResponse): string {
  const maybeExec = (
    result as BriefAnalysisResponse & { executive_summary?: string | null }
  ).executive_summary;
  if (typeof maybeExec === "string" && maybeExec.trim()) {
    return maybeExec.trim();
  }
  const s = result.summary;
  return [
    `${result.title}: audited ${s.citations_audited} citation(s) (${s.corpus_resolved_citations} resolved in corpus, ${s.adverse_or_caution_signals} adverse/caution signals, ${s.overruled_or_adverse_count} overruled/questioned).`,
    `Quotes audited: ${s.quotes_audited} (${s.quote_discrepancies} discrepancy/omission alert(s), ${s.exact_quote_matches} verbatim match(es)).`,
    `Statutes extracted: ${s.statutes_extracted} (${s.new_code_crosswalk_matches} BNS/BNSS/BSA crosswalk match(es)); ${s.counter_authorities_found} recommended counter-authorit${s.counter_authorities_found === 1 ? "y" : "ies"}.`,
  ].join(" ");
}

const FORUM_OPTIONS: Array<{ value: "" | AuthorityForumLevel; label: string }> = [
  { value: "", label: "All forums (auto-prioritize Supreme Court)" },
  { value: "supreme_court", label: "Supreme Court of India" },
  { value: "high_court", label: "High Court" },
  { value: "tribunal", label: "Tribunal" },
  { value: "lower_court", label: "District / Trial Court" },
];

function SignalPill({
  color,
  label,
}: {
  color: CitationSignalColor;
  label: string;
}) {
  const spec = CITATION_SIGNAL_SPECS[color] ?? CITATION_SIGNAL_SPECS.grey;
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-semibold",
        spec.badgeClassName,
      )}
    >
      <span
        className={cn("h-2 w-2 rounded-full", spec.dotClassName)}
        aria-hidden
      />
      {label}
    </span>
  );
}

export default function OpposingBriefAnalysisPage() {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [urlParams, setUrlParams] = useUrlQueryParams({
    run: "",
    tab: "authorities",
    matter: "",
  });

  const [pickerMatterId, setPickerMatterId] = useState(
    () => urlParams.matter || "",
  );
  const [matterId, setMatterId] = useState("");
  const [selectedAttachmentId, setSelectedAttachmentId] = useState("");
  const [title, setTitle] = useState("");
  const [courtName, setCourtName] = useState("");
  const [forumLevel, setForumLevel] = useState<"" | AuthorityForumLevel>("");
  const [briefText, setBriefText] = useState("");
  const [uploadedInfo, setUploadedInfo] =
    useState<BriefFileExtractionResponse | null>(null);
  const [analysisResult, setAnalysisResult] =
    useState<BriefAnalysisResponse | null>(null);
  const [persistedRuns, setPersistedRuns] = useState<PersistedBriefRun[]>([]);
  const [verificationTarget, setVerificationTarget] =
    useState<SourceVerificationTarget | null>(null);

  const resultTab: BriefResultTab = BRIEF_RESULT_TABS.has(
    urlParams.tab as BriefResultTab,
  )
    ? (urlParams.tab as BriefResultTab)
    : "authorities";
  const setResultTab = (next: BriefResultTab) => {
    setUrlParams({ tab: next });
  };

  useEffect(() => {
    setPersistedRuns(listPersistedBriefRuns());
  }, []);

  useEffect(() => {
    if (urlParams.matter && urlParams.matter !== pickerMatterId) {
      setPickerMatterId(urlParams.matter);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [urlParams.matter]);

  const hydratedRunRef = useRef("");

  useEffect(() => {
    if (!urlParams.run) {
      if (hydratedRunRef.current) {
        hydratedRunRef.current = "";
        setAnalysisResult(null);
      }
      return;
    }
    const saved = getPersistedBriefRun(urlParams.run);
    if (!saved) return;
    hydratedRunRef.current = urlParams.run;
    setAnalysisResult(saved.response);
    setPickerMatterId((prev) => prev || saved.matterId || "");
    setCourtName((prev) => prev || saved.courtFilter || "");
  }, [urlParams.run]);

  const verifyMatterQuery = useQuery({
    queryKey: ["matters", "by-id", "brief-analysis", pickerMatterId],
    queryFn: async () => {
      const page = await listMatters({ id: pickerMatterId, limit: 1 });
      return page.matters.find((m) => m.id === pickerMatterId) ?? null;
    },
    enabled: Boolean(pickerMatterId) && matterId !== pickerMatterId,
  });

  useEffect(() => {
    if (!pickerMatterId) {
      if (matterId) setMatterId("");
      return;
    }
    if (verifyMatterQuery.data?.id) {
      setMatterId(verifyMatterQuery.data.id);
    }
  }, [matterId, pickerMatterId, verifyMatterQuery.data?.id]);

  const matterWorkspaceQuery = useQuery({
    queryKey: ["matters", matterId, "workspace", "brief-analysis"],
    queryFn: async () =>
      (await fetchMatterWorkspace(matterId)) as {
        attachments?: WorkspaceAttachment[];
      } | null,
    enabled: Boolean(matterId),
  });

  const matterAttachments = matterWorkspaceQuery.data?.attachments ?? [];

  const extractMutation = useMutation({
    mutationFn: extractOpposingBriefFile,
    onSuccess: (extracted) => {
      setUploadedInfo(extracted);
      setBriefText(extracted.extracted_text);
      if (!title.trim()) {
        setTitle(extracted.filename);
      }
    },
    onError: (err) => {
      toast.error(
        apiErrorMessage(err, "Could not extract text from the uploaded file."),
      );
    },
  });

  const loadMatterDocMutation = useMutation({
    mutationFn: async (att: WorkspaceAttachment) => {
      const blob = await fetchMatterAttachmentBlob({
        matterId,
        attachmentId: att.id,
      });
      const filename =
        att.original_filename || att.filename || `matter-document-${att.id}.pdf`;
      const file = new File([blob], filename, {
        type: att.content_type || att.mime_type || "application/octet-stream",
      });
      return extractOpposingBriefFile(file);
    },
    onSuccess: (extracted) => {
      setUploadedInfo(extracted);
      setBriefText(extracted.extracted_text);
      if (!title.trim()) {
        setTitle(extracted.filename);
      }
    },
    onError: (err) => {
      toast.error(
        apiErrorMessage(err, "Could not load and extract Matter document."),
      );
    },
  });

  const briefJob = useAsyncAiJob<BriefAnalysisResponse>({
    kind: "brief_analysis",
    matterId: matterId.trim() || null,
    autoResume: true,
    onCompleted: (data) => {
      if (!data || !data.title) return;
      setAnalysisResult(data);
      const saved = savePersistedBriefRun({
        title: title.trim() || data.title,
        matterId: matterId.trim(),
        courtFilter: courtName.trim(),
        sourceLabel: uploadedInfo?.filename ?? null,
        briefText,
        response: data,
      });
      setPersistedRuns(listPersistedBriefRuns());
      setUrlParams({
        run: saved.id,
        ...(matterId.trim() ? { matter: matterId.trim() } : {}),
      });
      toast.success("Opposing brief analysis ready");
    },
    onFailed: (err) => {
      toast.error(err.message);
    },
  });

  const triggerBriefAnalysis = () => {
    void briefJob.start(() =>
      enqueueBriefAnalysisJob({
        title: title.trim() || undefined,
        brief_text: briefText.trim(),
        forum_level: forumLevel || undefined,
        court_name: courtName.trim() || undefined,
        matter_id: matterId.trim() || undefined,
      }),
    );
  };

  const handleFileSelected = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    extractMutation.mutate(file);
    event.target.value = "";
  };

  const handleMatterAttachmentSelect = (attachmentId: string) => {
    setSelectedAttachmentId(attachmentId);
    if (!attachmentId) return;
    const att = matterAttachments.find((item) => item.id === attachmentId);
    if (!att) return;
    loadMatterDocMutation.mutate(att);
  };

  const trimmedLength = briefText.trim().length;
  const isBusyExtracting =
    extractMutation.isPending || loadMatterDocMutation.isPending;
  const canAnalyze =
    trimmedLength >= 20 &&
    trimmedLength <= 250_000 &&
    !briefJob.isActive &&
    !isBusyExtracting;

  const analysis: BriefAnalysisResponse | null = analysisResult;

  return (
    <div className="flex flex-col gap-6" data-testid="brief-analysis-page">
      <Link
        href="/app/research"
        className="inline-flex items-center gap-1.5 text-xs font-medium text-[var(--color-mute)] hover:text-[var(--color-ink)]"
      >
        <ArrowLeft className="h-3.5 w-3.5" aria-hidden />
        Back to legal research
      </Link>

      <PageHeader
        title="Opposing brief & pleading analyzer"
        description="Audit opposing written submissions, bail petitions, or counter-affidavits against the CaseOps judgment corpus: check Shepard's good-law signals, detect altered quotes and ellipsis omissions, crosswalk pre-2024 criminal code sections, and surface verified counter-authorities."
      />

      {persistedRuns.length > 0 ? (
        <Card data-testid="brief-analysis-recent-runs">
          <CardContent className="flex flex-col gap-2.5 p-3.5">
            <div className="flex items-center gap-2 text-xs font-semibold text-[var(--color-mute)]">
              <History className="h-3.5 w-3.5" aria-hidden />
              Recent runs ({persistedRuns.length})
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {persistedRuns.map((run) => {
                const isCurrent = urlParams.run === run.id;
                return (
                  <div
                    key={run.id}
                    className={cn(
                      "inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs",
                      isCurrent
                        ? "border-[var(--color-brand-600)] bg-[var(--color-brand-50)] text-[var(--color-brand-700)]"
                        : "border-[var(--color-line)] bg-white text-[var(--color-ink-2)]",
                    )}
                  >
                    <button
                      type="button"
                      aria-pressed={isCurrent}
                      onClick={() => {
                        setAnalysisResult(run.response);
                        if (!pickerMatterId && run.matterId) {
                          setPickerMatterId(run.matterId);
                        }
                        if (!courtName && run.courtFilter) {
                          setCourtName(run.courtFilter);
                        }
                        setUrlParams({
                          run: run.id,
                          ...(run.matterId && !pickerMatterId
                            ? { matter: run.matterId }
                            : {}),
                        });
                      }}
                      className="max-w-56 truncate font-medium hover:underline"
                    >
                      {run.title}
                    </button>
                    <span className="text-xs text-[var(--color-mute)]">
                      · {formatLegalDate(run.createdAt)}
                    </span>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() => {
                        const next = discardPersistedBriefRun(run.id);
                        setPersistedRuns(next);
                        if (urlParams.run === run.id) {
                          setUrlParams({ run: "" });
                        }
                      }}
                    >
                      <Trash2 className="h-3 w-3" aria-hidden />
                      Remove run
                    </Button>
                  </div>
                );
              })}
            </div>
          </CardContent>
        </Card>
      ) : null}

      <Card data-testid="brief-analysis-input-card">
        <CardHeader>
          <div className="flex flex-col gap-3 md:flex-row md:items-start md:justify-between">
            <div>
              <CardTitle className="text-base">
                Upload or paste opposing pleading
              </CardTitle>
              <CardDescription>
                Supports .pdf, .docx, and .txt files up to 15 MB (virus-scanned before
                extraction) or direct text up to 2,50,000 characters.
              </CardDescription>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <input
                ref={fileInputRef}
                type="file"
                accept=".pdf,.docx,.txt,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,text/plain"
                className="sr-only"
                aria-label="Upload opposing brief file"
                data-testid="brief-file-input"
                onChange={handleFileSelected}
              />
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={isBusyExtracting}
                onClick={() => fileInputRef.current?.click()}
                data-testid="brief-upload-trigger"
              >
                <FileUp className="h-4 w-4" aria-hidden />
                {isBusyExtracting
                  ? "Scanning & extracting…"
                  : "Upload .pdf / .docx / .txt"}
              </Button>
            </div>
          </div>
        </CardHeader>

        <CardContent className="space-y-4">
          <div className="grid gap-3 md:grid-cols-2">
            <MatterPicker
              id="brief-matter-picker"
              label="Linked Matter (optional)"
              emptyOptionLabel="Standalone analysis (no linked Matter)"
              value={pickerMatterId}
              onChange={(id, matter) => {
                setPickerMatterId(id);
                setMatterId(matter?.id ?? "");
                setSelectedAttachmentId("");
                setUrlParams({ matter: matter?.id ?? "" });
              }}
            />

            {matterId ? (
              <div
                className="space-y-1.5 rounded-md border border-[var(--color-line)] bg-[var(--color-bg-2)] p-3"
                data-testid="brief-matter-documents-box"
              >
                <Label
                  htmlFor="brief-matter-document-select"
                  className="flex items-center gap-1.5"
                >
                  <FolderOpen className="h-3.5 w-3.5" aria-hidden />
                  Load from Matter documents
                </Label>
                <select
                  id="brief-matter-document-select"
                  data-testid="brief-matter-document-select"
                  className="h-10 w-full rounded-md border border-[var(--color-line)] bg-white px-3 text-sm text-[var(--color-ink)] disabled:bg-[var(--color-disabled-bg)] disabled:text-[var(--color-disabled-text)]"
                  value={selectedAttachmentId}
                  disabled={
                    matterWorkspaceQuery.isPending ||
                    isBusyExtracting ||
                    matterAttachments.length === 0
                  }
                  onChange={(e) => handleMatterAttachmentSelect(e.target.value)}
                >
                  <option value="">
                    {matterWorkspaceQuery.isPending
                      ? "Loading Matter documents…"
                      : matterAttachments.length === 0
                        ? "No documents attached to this Matter"
                        : "Choose a Matter document to extract…"}
                  </option>
                  {matterAttachments.map((att) => {
                    const name =
                      att.original_filename || att.filename || `attachment-${att.id}`;
                    return (
                      <option key={att.id} value={att.id}>
                        {name}
                      </option>
                    );
                  })}
                </select>
              </div>
            ) : null}
          </div>

          {uploadedInfo ? (
            <div
              className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-[var(--color-line)] bg-[var(--color-bg-2)] px-3 py-2 text-xs text-[var(--color-ink-2)]"
              data-testid="brief-uploaded-file-banner"
            >
              <span className="font-medium text-[var(--color-ink)]">
                Loaded {uploadedInfo.filename} ({uploadedInfo.char_count.toLocaleString("en-IN")}{" "}
                characters
                {uploadedInfo.truncated ? ", truncated at 2,50,000 limit" : ""})
              </span>
              <Badge tone="success">
                Virus scan: {codeLabel(uploadedInfo.virus_scan_status, VIRUS_SCAN_STATUS_LABELS)}
              </Badge>
            </div>
          ) : null}

          {extractMutation.isError || loadMatterDocMutation.isError ? (
            <p
              role="alert"
              className="text-sm text-[var(--color-danger-500)]"
              data-testid="brief-extract-error"
            >
              {apiErrorMessage(
                extractMutation.error ?? loadMatterDocMutation.error,
                "Could not extract text from the uploaded file.",
              )}
            </p>
          ) : null}

          <div className="grid gap-3 md:grid-cols-3">
            <div className="space-y-1">
              <Label htmlFor="brief-title-input">Pleading title (optional)</Label>
              <Input
                id="brief-title-input"
                data-testid="brief-title-input"
                placeholder="e.g. Respondent Written Submissions in Crl.M.C. 412/2026"
                value={title}
                onChange={(event) => setTitle(event.target.value)}
              />
            </div>

            <div className="space-y-1">
              <Label htmlFor="brief-forum-select">Forum level (optional)</Label>
              <select
                id="brief-forum-select"
                data-testid="brief-forum-select"
                className="flex h-10 w-full rounded-md border border-[var(--color-line)] bg-white px-3 py-2 text-sm text-[var(--color-ink)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-brand-500)]"
                value={forumLevel}
                onChange={(event) =>
                  setForumLevel(event.target.value as "" | AuthorityForumLevel)
                }
              >
                {FORUM_OPTIONS.map((opt) => (
                  <option key={opt.value || "all"} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1">
              <Label htmlFor="brief-court-input">Target court (optional)</Label>
              <Input
                id="brief-court-input"
                data-testid="brief-court-input"
                placeholder="e.g. Delhi High Court"
                value={courtName}
                onChange={(event) => setCourtName(event.target.value)}
              />
            </div>
          </div>

          <div className="space-y-1">
            <div className="flex items-center justify-between">
              <Label htmlFor="brief-text-input">Opposing brief text</Label>
              <span className="text-xs text-[var(--color-mute)]">
                {trimmedLength.toLocaleString("en-IN")} / 2,50,000 characters
              </span>
            </div>
            <Textarea
              id="brief-text-input"
              data-testid="brief-text-input"
              rows={9}
              placeholder="Paste opposing counsel's written submissions, bail application, or reply brief including cited judgments, verbatim quotations, and statutory provisions..."
              value={briefText}
              onChange={(event) => setBriefText(event.target.value)}
            />
          </div>

          {briefJob.isActive || briefJob.lastError ? (
            <AsyncJobStatusBanner
              actionLabel="Brief analysis"
              job={briefJob.job}
              isActive={briefJob.isActive}
              isCancelling={briefJob.isCancelling}
              elapsedSeconds={briefJob.elapsedSeconds}
              pollErrorCount={briefJob.pollErrorCount}
              error={briefJob.lastError}
              onCancel={() => void briefJob.cancel()}
              onRetry={triggerBriefAnalysis}
              onDismiss={briefJob.clearError}
              errorTestId="brief-analyze-error"
            />
          ) : null}

          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs text-[var(--color-mute)]">
              Deterministic corpus verification: zero external AI provider calls; citations and
              quotes are audited strictly against indexed judgments.
            </p>
            <div className="flex gap-2">
              {briefText ? (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    setBriefText("");
                    setUploadedInfo(null);
                  }}
                >
                  Clear text
                </Button>
              ) : null}
              <Button
                type="button"
                variant="primary"
                disabled={!canAnalyze}
                data-testid="analyze-brief-submit"
                onClick={triggerBriefAnalysis}
              >
                <Scale className="h-4 w-4" aria-hidden />
                {briefJob.isActive
                  ? "Analyzing opposing brief…"
                  : "Analyze opposing brief"}
              </Button>
            </div>
          </div>
        </CardContent>
      </Card>

      {analysis ? (
        <div className="flex flex-col gap-6" data-testid="brief-analysis-results">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-lg font-semibold text-[var(--color-ink)]">
                {analysis.title}
              </h2>
              <p className="text-xs text-[var(--color-mute)]">
                Audited {analysis.char_count.toLocaleString("en-IN")} characters · Generated{" "}
                {formatLegalDateTime(analysis.generated_at)}
              </p>
            </div>
          </div>

          {/* Summary KPI Cards */}
          <div
            className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4"
            data-testid="brief-analysis-kpis"
          >
            <Card data-testid="kpi-citations-audited">
              <CardHeader className="pb-2">
                <CardDescription className="flex items-center gap-1.5 text-xs">
                  <BookOpen className="h-3.5 w-3.5" aria-hidden />
                  Citations audited
                </CardDescription>
                <CardTitle className="text-2xl font-bold">
                  {analysis.summary.citations_audited}
                </CardTitle>
              </CardHeader>
              <CardContent className="text-xs text-[var(--color-mute)]">
                {analysis.summary.corpus_resolved_citations} resolved in corpus ·{" "}
                {analysis.summary.unresolved_external_citations} external
                {analysis.summary.supra_or_ibid_resolved > 0
                  ? ` · ${analysis.summary.supra_or_ibid_resolved} supra/ibid linked`
                  : ""}
              </CardContent>
            </Card>

            <Card data-testid="kpi-adverse-signals">
              <CardHeader className="pb-2">
                <CardDescription className="flex items-center gap-1.5 text-xs">
                  <ShieldAlert className="h-3.5 w-3.5" aria-hidden />
                  Adverse / caution signals
                </CardDescription>
                <CardTitle className="text-2xl font-bold">
                  {analysis.summary.adverse_or_caution_signals}
                </CardTitle>
              </CardHeader>
              <CardContent className="text-xs text-[var(--color-mute)]">
                {analysis.summary.overruled_or_adverse_count} overruled or questioned ·{" "}
                {Math.max(
                  0,
                  analysis.summary.adverse_or_caution_signals -
                    analysis.summary.overruled_or_adverse_count,
                )}{" "}
                distinguished/limited
              </CardContent>
            </Card>

            <Card data-testid="kpi-quote-discrepancies">
              <CardHeader className="pb-2">
                <CardDescription className="flex items-center gap-1.5 text-xs">
                  <Quote className="h-3.5 w-3.5" aria-hidden />
                  Quote discrepancies
                </CardDescription>
                <CardTitle className="text-2xl font-bold">
                  {analysis.summary.quote_discrepancies}
                </CardTitle>
              </CardHeader>
              <CardContent className="text-xs text-[var(--color-mute)]">
                {analysis.summary.quotes_audited} quotes audited ·{" "}
                {analysis.summary.exact_quote_matches} verbatim matches
              </CardContent>
            </Card>

            <Card data-testid="kpi-counter-authorities">
              <CardHeader className="pb-2">
                <CardDescription className="flex items-center gap-1.5 text-xs">
                  <Scale className="h-3.5 w-3.5" aria-hidden />
                  Counter-authorities found
                </CardDescription>
                <CardTitle className="text-2xl font-bold">
                  {analysis.summary.counter_authorities_found}
                </CardTitle>
              </CardHeader>
              <CardContent className="text-xs text-[var(--color-mute)]">
                {analysis.summary.statutes_extracted} statutes extracted ·{" "}
                {analysis.summary.new_code_crosswalk_matches} new-code crosswalks
              </CardContent>
            </Card>
          </div>

          <LegalHandoffBar
            title="Opposing brief audit"
            summaryBody={formatBriefExecutiveSummary(analysis)}
            fixedMatterId={matterId || null}
          />

          {/* Detailed Audit Tabs */}
          <Tabs
            value={resultTab}
            onValueChange={(next) =>
              setResultTab(
                next as "authorities" | "quotes" | "statutes" | "counters",
              )
            }
          >
            <TabsList aria-label="Brief analysis sections" className="flex-wrap">
              <TabsTrigger value="authorities" data-testid="tab-cited-authorities">
                Cited authorities &amp; Shepard&apos;s signals ({analysis.cited_authorities.length})
              </TabsTrigger>
              <TabsTrigger value="quotes" data-testid="tab-quote-audit">
                Quote accuracy audit ({analysis.quote_audits.length})
              </TabsTrigger>
              <TabsTrigger value="statutes" data-testid="tab-statute-crosswalk">
                Statutes &amp; new-code crosswalk ({analysis.statute_references.length})
              </TabsTrigger>
              <TabsTrigger value="counters" data-testid="tab-counter-authorities">
                Recommended counter-authorities ({analysis.counter_authorities.length})
              </TabsTrigger>
            </TabsList>

            <TabsContent value="authorities">
              <CitedAuthoritiesSection
                items={analysis.cited_authorities}
                onVerify={setVerificationTarget}
              />
            </TabsContent>

            <TabsContent value="quotes">
              <QuoteAccuracySection
                items={analysis.quote_audits}
                onVerify={setVerificationTarget}
              />
            </TabsContent>

            <TabsContent value="statutes">
              <StatutesCrosswalkSection
                items={analysis.statute_references}
                onVerify={setVerificationTarget}
              />
            </TabsContent>

            <TabsContent value="counters">
              <CounterAuthoritiesSection
                items={analysis.counter_authorities}
                onVerify={setVerificationTarget}
              />
            </TabsContent>
          </Tabs>
        </div>
      ) : null}

      {verificationTarget ? (
        <SourceVerificationDrawer
          target={verificationTarget}
          onClose={() => setVerificationTarget(null)}
        />
      ) : null}
    </div>
  );
}

function CitedAuthoritiesSection({
  items,
  onVerify,
}: {
  items: BriefCitedAuthorityAuditItem[];
  onVerify: (target: SourceVerificationTarget) => void;
}) {
  if (items.length === 0) {
    return (
      <EmptyState
        icon={BookOpen}
        title="No case citations detected"
        description="No reporter citations, neutral citations, or party-versus-party case titles were detected in this pleading."
      />
    );
  }

  return (
    <div className="space-y-3" data-testid="cited-authorities-list">
      {items.map((item) => {
        const safeViewerHref =
          internalAppHref(item.viewer_href) ??
          (item.authority_document_id
            ? internalAppHref(
                `/app/research/authorities/${encodeURIComponent(item.authority_document_id)}`,
              )
            : null);

        return (
          <Card key={item.citation_key} data-testid={`cited-authority-${item.citation_key}`}>
            <CardContent className="p-4 space-y-3">
              <div className="flex flex-col gap-2 md:flex-row md:items-start md:justify-between">
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    {safeViewerHref ? (
                      <Link
                        href={safeViewerHref}
                        className="text-sm font-semibold text-[var(--color-brand-700)] hover:underline"
                      >
                        {item.resolved_title ?? item.extracted_citation}
                      </Link>
                    ) : (
                      <span className="text-sm font-semibold text-[var(--color-ink)]">
                        {item.extracted_citation}
                      </span>
                    )}
                    {item.canonical_citation ? (
                      <span className="tabular-nums text-xs text-[var(--color-mute)]">
                        {item.canonical_citation}
                      </span>
                    ) : null}
                  </div>
                  <p className="text-xs text-[var(--color-mute)]">
                    Cited in brief as:{" "}
                    <span className="font-medium text-[var(--color-ink-2)]">
                      {item.extracted_citation}
                    </span>
                    {" · "}
                    {item.occurrence_count}{" "}
                    {item.occurrence_count === 1 ? "mention" : "mentions"}
                    {item.supra_mentions_resolved > 0
                      ? ` (including ${item.supra_mentions_resolved} supra/ibid)`
                      : ""}
                    {item.court_name ? ` · ${item.court_name}` : ""}
                    {item.forum_level ? ` (${forumLevelLabel(item.forum_level)})` : ""}
                    {item.decision_date
                      ? ` · Decided ${formatLegalDate(item.decision_date)}`
                      : ""}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <SignalPill color={item.signal_color} label={item.signal_label} />
                  {item.is_adverse ? (
                    <Badge tone="warning">Opposing reliance vulnerable</Badge>
                  ) : null}
                  {item.authority_document_id ? (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      data-testid={`verify-cited-authority-${item.citation_key}`}
                      onClick={() =>
                        onVerify({
                          kind: "authority",
                          authorityId: item.authority_document_id!,
                          title: item.resolved_title ?? item.extracted_citation,
                          citationText:
                            item.canonical_citation ?? item.extracted_citation,
                          returnHref: buildBriefAnalysisReturnHref(),
                        })
                      }
                    >
                      <FileCheck2 className="h-3.5 w-3.5" aria-hidden />
                      Verify inline
                    </Button>
                  ) : null}
                </div>
              </div>

              <p className="rounded border border-[var(--color-line-2)] bg-[var(--color-bg-2)] p-2.5 text-xs text-[var(--color-ink-2)]">
                {item.context_excerpt}
              </p>

              {item.adverse_citing_samples.length > 0 ? (
                <div className="space-y-1.5 rounded-md border border-[var(--color-line)] p-3">
                  <p className="text-xs font-semibold text-[var(--color-warning-700)]">
                    Subsequent judicial treatment flagging this authority:
                  </p>
                  <ul className="space-y-1.5">
                    {item.adverse_citing_samples.map((sample) => {
                      const citingHref = internalAppHref(
                        `/app/research/authorities/${encodeURIComponent(
                          sample.citing_authority_id,
                        )}`,
                      );
                      return (
                        <li key={sample.citing_authority_id} className="text-xs text-[var(--color-warning-700)]">
                          <span className="font-semibold">{sample.treatment_label}</span> in{" "}
                          {citingHref ? (
                            <Link
                              href={citingHref}
                              className="font-medium underline hover:text-[var(--color-brand-700)]"
                            >
                              {sample.citing_title}
                            </Link>
                          ) : (
                            <span className="font-medium">{sample.citing_title}</span>
                          )}
                          {sample.citing_citation ? ` (${sample.citing_citation})` : ""}
                          {sample.citing_decision_date
                            ? ` · ${formatLegalDate(sample.citing_decision_date)}`
                            : ""}
                          {sample.evidence_text ? (
                            <span className="mt-0.5 block text-xs text-[var(--color-warning-700)]">
                              &ldquo;{sample.evidence_text}&rdquo;
                            </span>
                          ) : null}
                        </li>
                      );
                    })}
                  </ul>
                </div>
              ) : null}
            </CardContent>
          </Card>
        );
      })}
    </div>
  );
}

function QuoteAccuracySection({
  items,
  onVerify,
}: {
  items: BriefQuoteAuditItem[];
  onVerify: (target: SourceVerificationTarget) => void;
}) {
  if (items.length === 0) {
    return (
      <EmptyState
        icon={Quote}
        title="No attributed quotations found"
        description="No quoted passages (25+ characters) adjacent to a case citation were found in this pleading."
      />
    );
  }

  return (
    <div className="space-y-3" data-testid="quote-audits-list">
      {items.map((item) => {
        const safeViewerHref =
          internalAppHref(item.viewer_href) ??
          (item.authority_document_id
            ? internalAppHref(
                `/app/research/authorities/${encodeURIComponent(item.authority_document_id)}`,
              )
            : null);

        const badgeTone =
          item.verification_status === "exact_match"
            ? "success"
            : item.verification_status === "source_not_in_corpus"
              ? "neutral"
              : "warning";

        return (
          <Card key={item.quote_index} data-testid={`quote-audit-${item.quote_index}`}>
            <CardContent className="p-4 space-y-3">
              <div className="flex flex-col gap-2 md:flex-row md:items-start md:justify-between">
                <div>
                  <p className="text-sm font-semibold text-[var(--color-ink)]">
                    Quote #{item.quote_index} · Attributed to {item.attributed_citation}
                  </p>
                  <p className="text-xs text-[var(--color-mute)]">
                    {item.resolved_authority_title
                      ? `Corpus judgment: ${item.resolved_authority_title}`
                      : "Authority not indexed in local corpus"}
                    {item.paragraph_ref ? ` · ${item.paragraph_ref}` : ""}
                    {item.similarity_score != null
                      ? ` · ${Math.round(item.similarity_score * 100)}% sequence match`
                      : ""}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <Badge tone={badgeTone}>
                    {item.verification_status === "exact_match" ? (
                      <CheckCircle2 className="h-3.5 w-3.5" aria-hidden />
                    ) : item.verification_status !== "source_not_in_corpus" ? (
                      <AlertTriangle className="h-3.5 w-3.5" aria-hidden />
                    ) : null}
                    {codeLabel(
                      item.verification_status,
                      QUOTE_VERIFICATION_STATUS_LABELS,
                    )}
                  </Badge>
                  {item.authority_document_id ? (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      data-testid={`verify-quote-audit-${item.quote_index}`}
                      onClick={() =>
                        onVerify({
                          kind: "authority",
                          authorityId: item.authority_document_id!,
                          title:
                            item.resolved_authority_title ??
                            item.attributed_citation,
                          citationText: item.attributed_citation,
                          quote: item.quoted_text,
                          returnHref: buildBriefAnalysisReturnHref(),
                        })
                      }
                    >
                      <FileCheck2 className="h-3.5 w-3.5" aria-hidden />
                      Verify inline
                    </Button>
                  ) : null}
                  {safeViewerHref ? (
                    <Link
                      href={safeViewerHref}
                      className="text-xs font-medium text-[var(--color-brand-600)] hover:underline"
                    >
                      Open judgment →
                    </Link>
                  ) : null}
                </div>
              </div>

              <p className="text-xs font-medium text-[var(--color-ink-2)]">
                {item.finding_note}
              </p>

              <div className="grid gap-3 lg:grid-cols-2">
                <div className="rounded-md border border-[var(--color-line)] bg-[var(--color-bg-2)] p-3 space-y-1.5">
                  <p className="text-xs font-semibold text-[var(--color-mute)]">
                    Opposing brief quote
                  </p>
                  <p className="text-xs text-[var(--color-ink)] whitespace-pre-line">
                    &ldquo;{item.quoted_text}&rdquo;
                  </p>
                </div>

                <div className="rounded-md border border-[var(--color-line)] bg-white p-3 space-y-1.5">
                  <p className="text-xs font-semibold text-[var(--color-mute)]">
                    Actual corpus judgment text
                  </p>
                  {item.actual_corpus_passage ? (
                    <p className="text-xs text-[var(--color-ink-2)] whitespace-pre-line">
                      &ldquo;{item.actual_corpus_passage}&rdquo;
                    </p>
                  ) : (
                    <p className="text-xs italic text-[var(--color-mute)]">
                      Source authority is outside the indexed corpus; verify against an
                      official reporter copy.
                    </p>
                  )}
                </div>
              </div>

              {item.omitted_text ? (
                <div className="space-y-1 rounded-md border border-[var(--color-line)] p-3 text-xs text-[var(--color-warning-700)]">
                  <p className="font-semibold">
                    Omitted intervening words in original judgment:
                  </p>
                  <p className="tabular-nums text-xs">&ldquo;{item.omitted_text}&rdquo;</p>
                  {item.detected_qualifiers.length > 0 ? (
                    <p className="text-xs">
                      Detected negation / qualification markers:{" "}
                      <span className="font-semibold">
                        {item.detected_qualifiers.join(", ")}
                      </span>
                    </p>
                  ) : null}
                </div>
              ) : null}
            </CardContent>
          </Card>
        );
      })}
    </div>
  );
}

function StatutesCrosswalkSection({
  items,
  onVerify,
}: {
  items: BriefStatuteAuditItem[];
  onVerify: (target: SourceVerificationTarget) => void;
}) {
  if (items.length === 0) {
    return (
      <EmptyState
        icon={FileText}
        title="No statutory provisions detected"
        description="No Act + Section or Constitutional Article references were extracted from this pleading."
      />
    );
  }

  return (
    <div className="space-y-3" data-testid="brief-statutes-list">
      {items.map((st) => {
        const actHref = internalAppHref(
          `/app/statutes/${encodeURIComponent(st.statute_id)}`,
        );
        const cleanSection =
          st.section_number
            .replace(/^(?:Section|Sec\.?|Article|Art\.?)\s+/i, "")
            .trim() || st.section_number;

        return (
          <Card key={`${st.statute_id}:${st.section_number}`}>
            <CardContent className="p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  {actHref ? (
                    <Link
                      href={actHref}
                      className="tabular-nums text-sm font-semibold text-[var(--color-brand-700)] hover:underline"
                    >
                      {st.statute_short_name} · {st.canonical_provision}
                    </Link>
                  ) : (
                    <span className="tabular-nums text-sm font-semibold text-[var(--color-ink)]">
                      {st.statute_short_name} · {st.canonical_provision}
                    </span>
                  )}
                  <Badge tone="neutral">
                    {st.occurrence_count}{" "}
                    {st.occurrence_count === 1 ? "reference" : "references"}
                  </Badge>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {st.is_repealed_code ? (
                    <Badge tone="warning">
                      Pre-01-07-2024 repealed code — verify transitional savings & new-code
                      counterpart
                    </Badge>
                  ) : null}
                  {st.statute_id && cleanSection ? (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      data-testid={`verify-statute-${st.statute_id}-${cleanSection}`}
                      onClick={() =>
                        onVerify({
                          kind: "statute_section",
                          statuteId: st.statute_id,
                          sectionNumber: cleanSection,
                          actName: st.statute_short_name,
                        })
                      }
                    >
                      <FileCheck2 className="h-3.5 w-3.5" aria-hidden />
                      Verify inline
                    </Button>
                  ) : null}
                </div>
              </div>

              {st.crosswalk_entries.length > 0 ? (
                <div className="space-y-2">
                  {st.crosswalk_entries.map((entry) => {
                    const newSecNum =
                      entry.new_provision.base_section_number ||
                      entry.new_provision.section_number
                        .replace(/^(?:Section|Sec\.?)\s+/i, "")
                        .trim();
                    return (
                      <div
                        key={entry.id}
                        className="rounded-md border border-[var(--color-line-2)] bg-[var(--color-bg-2)] p-3 space-y-2"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-2 tabular-nums text-xs font-semibold">
                            <span>
                              {entry.old_provision.statute_short_name}{" "}
                              {entry.old_provision.canonical_section}
                            </span>
                            <ArrowLeftRight className="h-3.5 w-3.5" aria-hidden />
                            <span className="text-[var(--color-brand-700)]">
                              {entry.new_provision.statute_short_name}{" "}
                              {entry.new_provision.canonical_section}
                            </span>
                            <span className="font-sans font-normal text-[var(--color-mute)]">
                              (effective {formatLegalDate(entry.effective_date)})
                            </span>
                          </div>
                          <div className="flex flex-wrap items-center gap-2">
                            <Badge tone="brand">{entry.change_label}</Badge>
                            {entry.new_provision.statute_id && newSecNum ? (
                              <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                data-testid={`verify-crosswalk-${entry.id}`}
                                onClick={() =>
                                  onVerify({
                                    kind: "statute_section",
                                    statuteId: entry.new_provision.statute_id,
                                    sectionNumber: newSecNum,
                                    actName:
                                      entry.new_provision.statute_long_name ||
                                      entry.new_provision.statute_short_name,
                                    quote: entry.new_provision.section_text || null,
                                  })
                                }
                              >
                                <FileCheck2 className="h-3.5 w-3.5" aria-hidden />
                                Verify inline
                              </Button>
                            ) : null}
                          </div>
                        </div>
                        <p className="text-xs text-[var(--color-ink-2)]">
                          {entry.change_summary}
                        </p>
                        <div className="grid gap-2 md:grid-cols-2 text-xs">
                          <div className="rounded border border-[var(--color-line)] bg-white p-2 space-y-1">
                            <div className="flex flex-wrap items-center justify-between gap-1">
                              <span className="font-semibold">
                                {entry.old_provision.statute_short_name}{" "}
                                {entry.old_provision.canonical_section}
                              </span>
                              <span className="text-xs text-[var(--color-mute)]">
                                {codeLabel(
                                  entry.old_provision.legal_status,
                                  STATUTE_LEGAL_STATUS_LABELS,
                                )}{" "}
                                ·{" "}
                                {codeLabel(
                                  entry.old_provision.verification_status,
                                  CROSSWALK_VERIFICATION_STATUS_LABELS,
                                )}
                              </span>
                            </div>
                            {entry.old_provision.section_text ? (
                              <p className="max-h-28 overflow-y-auto text-[var(--color-ink-2)]">
                                {entry.old_provision.section_text}
                              </p>
                            ) : null}
                          </div>
                          <div className="rounded border border-[var(--color-line)] bg-white p-2 space-y-1">
                            <div className="flex flex-wrap items-center justify-between gap-1">
                              <span className="font-semibold text-[var(--color-brand-700)]">
                                {entry.new_provision.statute_short_name}{" "}
                                {entry.new_provision.canonical_section}
                              </span>
                              <span className="text-xs text-[var(--color-mute)]">
                                {codeLabel(
                                  entry.new_provision.legal_status,
                                  STATUTE_LEGAL_STATUS_LABELS,
                                )}{" "}
                                ·{" "}
                                {codeLabel(
                                  entry.new_provision.verification_status,
                                  CROSSWALK_VERIFICATION_STATUS_LABELS,
                                )}
                              </span>
                            </div>
                            {entry.new_provision.section_text ? (
                              <p className="max-h-28 overflow-y-auto text-[var(--color-ink-2)]">
                                {entry.new_provision.section_text}
                              </p>
                            ) : null}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              ) : null}
            </CardContent>
          </Card>
        );
      })}
    </div>
  );
}

function CounterAuthoritiesSection({
  items,
  onVerify,
}: {
  items: BriefCounterAuthorityItem[];
  onVerify: (target: SourceVerificationTarget) => void;
}) {
  if (items.length === 0) {
    return (
      <EmptyState
        icon={Scale}
        title="No corpus counter-authorities matched yet"
        description="No overruling, distinguishing, or high-confidence counter-authorities were matched in the current corpus for this brief."
      />
    );
  }

  return (
    <div className="space-y-3" data-testid="counter-authorities-list">
      {items.map((item) => {
        const safeHref =
          internalAppHref(item.viewer_href) ??
          internalAppHref(
            `/app/research/authorities/${encodeURIComponent(item.authority_document_id)}`,
          );

        return (
          <Card
            key={item.authority_document_id}
            data-testid={`counter-authority-${item.authority_document_id}`}
          >
            <CardContent className="p-4 space-y-2.5">
              <div className="flex flex-col gap-2 md:flex-row md:items-start md:justify-between">
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    {safeHref ? (
                      <Link
                        href={safeHref}
                        className="text-sm font-semibold text-[var(--color-brand-700)] hover:underline"
                      >
                        {item.title}
                      </Link>
                    ) : (
                      <span className="text-sm font-semibold text-[var(--color-ink)]">
                        {item.title}
                      </span>
                    )}
                    {item.citation ? (
                      <span className="tabular-nums text-xs text-[var(--color-mute)]">
                        {item.citation}
                      </span>
                    ) : null}
                  </div>
                  <p className="text-xs text-[var(--color-mute)]">
                    {item.court_name} ({forumLevelLabel(item.forum_level)})
                    {item.decision_date
                      ? ` · Decided ${formatLegalDate(item.decision_date)}`
                      : ""}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <Badge
                    tone={
                      item.recommendation_kind === "overrules_opponent_authority"
                        ? "warning"
                        : "brand"
                    }
                  >
                    {codeLabel(
                      item.recommendation_kind,
                      COUNTER_AUTHORITY_REASON_LABELS,
                    )}
                  </Badge>
                  <SignalPill color={item.signal_color} label={item.signal_label} />
                  {item.authority_document_id ? (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      data-testid={`verify-counter-authority-${item.authority_document_id}`}
                      onClick={() =>
                        onVerify({
                          kind: "authority",
                          authorityId: item.authority_document_id,
                          title: item.title,
                          citationText: item.citation,
                          quote: item.verbatim_passage || null,
                          returnHref: buildBriefAnalysisReturnHref(),
                        })
                      }
                    >
                      <FileCheck2 className="h-3.5 w-3.5" aria-hidden />
                      Verify inline
                    </Button>
                  ) : null}
                </div>
              </div>

              {item.targets_opponent_citation ? (
                <p className="text-xs font-medium text-[var(--color-ink)]">
                  Rebuts opposing reliance on:{" "}
                  <span className="font-semibold">{item.targets_opponent_citation}</span>
                </p>
              ) : null}

              <p className="text-xs text-[var(--color-mute)]">
                Addresses contested ground: {item.addresses_proposition}
              </p>

              <blockquote className="rounded border-l border-[var(--color-line)] bg-[var(--color-bg-2)] p-2.5 text-xs text-[var(--color-ink-2)]">
                &ldquo;{item.verbatim_passage}&rdquo;
              </blockquote>
            </CardContent>
          </Card>
        );
      })}
    </div>
  );
}
