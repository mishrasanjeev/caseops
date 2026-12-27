"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  ExternalLink,
  FileCheck2,
  FileText,
  Loader2,
  Plus,
  RefreshCw,
  Save,
  Scale,
  ScanSearch,
  Trash2,
} from "lucide-react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";

import { Badge } from "@/components/ui/Badge";
import { MatterPicker, OPERATIONAL_MATTER_STATUSES } from "@/components/app/MatterPicker";
import { IpDocketPicker } from "@/components/ip/IpDocketPicker";
import { SourceAction } from "@/components/app/SourceAction";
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
import { QueryErrorState } from "@/components/ui/QueryErrorState";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/Select";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/Tabs";
import { Textarea } from "@/components/ui/Textarea";
import { IconButton } from "@/components/ui/IconButton";
import { apiErrorMessage } from "@/lib/api/config";
import {
  fetchAuthorityResearchReports,
  fetchIpCoreRecords,
  fetchMatterWorkspace,
  type AuthorityResearchReport,
} from "@/lib/api/endpoints";
import {
  createIntelligentReview,
  finalizeIntelligentReview,
  getIntelligentReview,
  listIntelligentReviews,
  publishIntelligentReview,
  updateIntelligentReviewAuthorities,
  type IntelligentReview,
  type IntelligentReviewAuthority,
  type IntelligentReviewFactInput,
} from "@/lib/api/intelligent-reviews";
import type { WorkspaceAttachment } from "@/lib/api/workspace-types";
import { can, type Capability, useResolvedCapabilities, useRole } from "@/lib/capabilities";
import { formatLegalDate } from "@/lib/dates";
import { enumLabel, MATTER_STATUS_LABELS } from "@/lib/display-labels";
import { authorityViewerHref } from "@/lib/safe-href";
import { useDebouncedValue, useUrlQueryParams } from "@/lib/use-url-query-state";

const INDEXED_CORPUS_SOURCES = new Set(["ecourts-hc", "ecourts-sc"]);
const REVIEW_STATUS_OPTIONS = [
  "ready",
  "finalized",
  "published",
  "running",
  "queued",
  "abstained",
  "failed",
] as const;

type TargetKind = "matter" | "ip_docket";

const EMPTY_FACT: IntelligentReviewFactInput = { label: "", value: "", source_ref: "" };

export default function IntelligentReviewsPage() {
  const queryClient = useQueryClient();
  const searchParams = useSearchParams();
  const linkedReportId = searchParams.get("report") ?? "";
  const linkedReviewId = searchParams.get("review")?.trim() ?? "";
  const [urlParams, setUrlParams] = useUrlQueryParams({
    status: "",
    q: "",
    matter: "",
  });
  const [historyStatus, setHistoryStatus] = useState(urlParams.status);
  const [historyQuery, setHistoryQuery] = useState(urlParams.q);
  const [historyMatter, setHistoryMatter] = useState(urlParams.matter);
  useEffect(() => {
    setHistoryStatus(urlParams.status);
  }, [urlParams.status]);
  useEffect(() => {
    setHistoryQuery(urlParams.q);
  }, [urlParams.q]);
  useEffect(() => {
    setHistoryMatter(urlParams.matter);
  }, [urlParams.matter]);
  const debouncedHistoryQuery = useDebouncedValue(
    historyQuery.trim().toLowerCase(),
    250,
  );
  const debouncedHistoryMatter = useDebouncedValue(
    historyMatter.trim().toLowerCase(),
    250,
  );

  const role = useRole();
  const resolvedCapabilities = useResolvedCapabilities();
  const hasCapability = (capability: Capability) =>
    resolvedCapabilities
      ? resolvedCapabilities.includes(capability)
      : can(role, capability);

  const [selectedReviewId, setSelectedReviewId] = useState<string | null>(
    linkedReviewId || null,
  );
  const [reportId, setReportId] = useState(linkedReportId);
  const [targetKind, setTargetKind] = useState<TargetKind>("matter");

  // Each Cloud Run API instance serves one request, and four stay warm. This
  // page once opened with five concurrent reads, so one waited 32 seconds for
  // a new instance to start (2026-09-27). First load now starts only the
  // review history and the frozen reports; target lists follow on demand.
  const reviewsQuery = useQuery({
    queryKey: ["research", "intelligent-reviews"],
    queryFn: () => listIntelligentReviews({ limit: 50 }),
    refetchInterval: (query) =>
      query.state.data?.reviews.some((review) =>
        ["queued", "running"].includes(review.state),
      )
        ? 2_000
        : false,
  });
  const reportsQuery = useQuery({
    queryKey: ["authorities", "research-reports"],
    queryFn: fetchAuthorityResearchReports,
  });
  // The Matter target picker reads after the reports, and also waits out a
  // background refresh of cached reports after in-app navigation, which would
  // otherwise make it a third concurrent read.
  const mattersEnabled = reportsQuery.isFetched && !reportsQuery.isFetching;
  const [targetId, setTargetId] = useState("");
  const [proceedingId, setProceedingId] = useState("");
  const [issue, setIssue] = useState("");
  const [facts, setFacts] = useState<IntelligentReviewFactInput[]>([{ ...EMPTY_FACT }]);
  const [documentRefs, setDocumentRefs] = useState("");
  const [sourceIds, setSourceIds] = useState<string[]>([]);
  const proceedingsQuery = useQuery({
    queryKey: ["ip", "intelligent-review-proceedings", targetId],
    queryFn: () => fetchIpCoreRecords(targetId),
    enabled: targetKind === "ip_docket" && Boolean(targetId),
  });
  const matterDocumentsQuery = useQuery({
    queryKey: ["matters", targetId, "workspace", "intelligent-review-docs"],
    queryFn: async () =>
      (await fetchMatterWorkspace(targetId)) as {
        attachments?: WorkspaceAttachment[];
      } | null,
    enabled: targetKind === "matter" && Boolean(targetId),
  });
  const matterAttachments = matterDocumentsQuery.data?.attachments ?? [];

  const reports = reportsQuery.data?.reports ?? [];
  const selectedReport = reports.find((report) => report.id === reportId) ?? null;

  useEffect(() => {
    if (!reportId && reports.length > 0) setReportId(reports[0].id);
  }, [reportId, reports]);

  useEffect(() => {
    if (!selectedReport) return;
    setSourceIds(selectedReport.results.map((result) => result.authority_document_id));
    if (!issue.trim()) setIssue(selectedReport.query);
  }, [selectedReport?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const allReviews = useMemo(
    () => reviewsQuery.data?.reviews ?? [],
    [reviewsQuery.data?.reviews],
  );
  const normalizedStatus =
    historyStatus && historyStatus !== "all" ? historyStatus : "";
  const filteredReviews = useMemo(
    () =>
      allReviews.filter((review) => {
        if (normalizedStatus && review.state !== normalizedStatus) {
          return false;
        }
        if (
          debouncedHistoryMatter &&
          !(review.matter_id ?? "").toLowerCase().includes(debouncedHistoryMatter)
        ) {
          return false;
        }
        if (
          debouncedHistoryQuery &&
          !review.issue.toLowerCase().includes(debouncedHistoryQuery) &&
          !review.id.toLowerCase().includes(debouncedHistoryQuery)
        ) {
          return false;
        }
        return true;
      }),
    [allReviews, normalizedStatus, debouncedHistoryMatter, debouncedHistoryQuery],
  );

  useEffect(() => {
    if (linkedReviewId) {
      if (linkedReviewId !== selectedReviewId) {
        setSelectedReviewId(linkedReviewId);
      }
      return;
    }
    if (filteredReviews.length > 0) {
      const isFilteredOut =
        Boolean(selectedReviewId) &&
        allReviews.some((review) => review.id === selectedReviewId) &&
        !filteredReviews.some((review) => review.id === selectedReviewId);
      if (!selectedReviewId || isFilteredOut) {
        setSelectedReviewId(filteredReviews[0].id);
      }
    }
  }, [allReviews, linkedReviewId, filteredReviews, selectedReviewId]);

  const createMutation = useMutation({
    mutationFn: createIntelligentReview,
    onSuccess: async (review) => {
      setSelectedReviewId(review.id);
      await queryClient.invalidateQueries({ queryKey: ["research", "intelligent-reviews"] });
      toast.success("Intelligent review queued against the frozen sources.");
    },
    onError: (error) =>
      toast.error(apiErrorMessage(error, "Could not start the intelligent review.")),
  });

  const createReview = () => {
    const cleanFacts = facts
      .map((fact) => ({
        label: fact.label.trim(),
        value: fact.value.trim(),
        source_ref: fact.source_ref?.trim() || null,
      }))
      .filter((fact) => fact.label && fact.value);
    if (!reportId || !targetId || issue.trim().length < 3 || sourceIds.length === 0) {
      toast.error("Choose a frozen report, target, issue, and at least one authority.");
      return;
    }
    createMutation.mutate({
      issue: issue.trim(),
      sourceResearchReportId: reportId,
      matterId: targetKind === "matter" ? targetId : null,
      ipDocketId: targetKind === "ip_docket" ? targetId : null,
      ipProceedingId:
        targetKind === "ip_docket" && proceedingId ? proceedingId : null,
      facts: cleanFacts,
      documentRefs: documentRefs
        .split("\n")
        .map((value) => value.trim())
        .filter(Boolean),
      includedAuthorityIds: sourceIds,
    });
  };

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <PageHeader
        title="Intelligent review"
        description="Compare supporting and contrary authorities from a frozen report, then require lawyer approval before Draft handoff."
        actions={
          <Button href="/app/research/saved" variant="outline" size="sm">
            <ArrowLeft className="h-4 w-4" aria-hidden /> Saved research
          </Button>
        }
      />

      <Card data-testid="intelligent-review-create">
        <CardHeader>
          <CardTitle as="h2" className="text-base">Start from frozen research</CardTitle>
          <CardDescription>
            The report, source versions, hashes, selected target, facts, and prompt policy are frozen with the generated analysis.
          </CardDescription>
        </CardHeader>
        <CardContent className="flex min-w-0 flex-col gap-5">
          {!hasCapability("recommendations:generate") ? (
            <Notice tone="warning">
              Your role can read permitted reviews but cannot generate a new one.
            </Notice>
          ) : null}

          {reportsQuery.isError ? (
            <QueryErrorState
              title="Could not load frozen reports"
              error={reportsQuery.error}
              onRetry={reportsQuery.refetch}
            />
          ) : reports.length === 0 && !reportsQuery.isPending ? (
            <EmptyState
              icon={FileCheck2}
              title="Freeze research first"
              description="Save a source-backed research report before starting intelligent review."
              action={<Button href="/app/research">Open research</Button>}
            />
          ) : (
            <>
              <div className="grid min-w-0 gap-4 lg:grid-cols-2">
                <Field label="Frozen research report" htmlFor="review-report">
                  <Select value={reportId} onValueChange={setReportId}>
                    <SelectTrigger id="review-report">
                      <SelectValue placeholder="Choose a report" />
                    </SelectTrigger>
                    <SelectContent>
                      {reports.map((report) => (
                        <SelectItem key={report.id} value={report.id}>{report.name}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </Field>

                <div className="min-w-0">
                  <Label>Review target</Label>
                  <Tabs
                    value={targetKind}
                    onValueChange={(value) => {
                      setTargetKind(value as TargetKind);
                      setTargetId("");
                      setProceedingId("");
                    }}
                    className="mt-2 min-w-0"
                  >
                    <TabsList className="flex h-auto w-full min-w-0 flex-wrap">
                      <TabsTrigger className="min-w-0 flex-1" value="matter">Matter</TabsTrigger>
                      <TabsTrigger className="min-w-0 flex-1" value="ip_docket">IP docket</TabsTrigger>
                    </TabsList>
                    <TabsContent value="matter">
                      {/* Searchable and paged: the first 100 Matters hid every
                          older one (Ram 2026-10-30, BUG-007 sibling). Matters
                          the review API refuses (services/intelligent_reviews.py
                          _load_target, require_operational_matter) are listed
                          disabled with the reason instead of hidden. */}
                      <MatterPicker
                        id="review-matter-target"
                        label="Matter target"
                        searchLabel="Search Matters"
                        value={targetId}
                        enabled={mattersEnabled}
                        onChange={(value) => {
                          setTargetId(value);
                          setProceedingId("");
                        }}
                        disabledReason={(matter) =>
                          OPERATIONAL_MATTER_STATUSES.has(matter.status)
                            ? null
                            : `${enumLabel(matter.status, MATTER_STATUS_LABELS)} Matters cannot be reviewed`
                        }
                      />
                    </TabsContent>
                    <TabsContent value="ip_docket">
                      {/* Every active docket the reader can see, searched and
                          paged on the server: the first 100 portfolio rows hid
                          older dockets and dockets without an application
                          (B4-ADJ-18 sibling). The review API accepts any
                          accessible active docket (_load_target). */}
                      <IpDocketPicker
                        id="review-ip-target"
                        label="IP docket target"
                        searchLabel="Find the IP docket"
                        value={targetId}
                        onChange={(value) => {
                          setTargetId(value);
                          setProceedingId("");
                        }}
                      />
                      {targetId ? (
                        <div className="mt-3">
                          <TargetSelect
                            id="review-ip-proceeding"
                            label="Opposition proceeding for Draft handoff"
                            value={proceedingId}
                            onValueChange={setProceedingId}
                            placeholder={
                              proceedingsQuery.isPending
                                ? "Loading proceedings"
                                : "Docket-level review only"
                            }
                            options={(proceedingsQuery.data?.proceedings ?? [])
                              .filter((row) => row.proceeding_kind === "opposition")
                              .map((row) => ({
                                id: row.id,
                                label: `${row.side} · ${row.stage} · ${row.office}`,
                              }))}
                          />
                        </div>
                      ) : null}
                    </TabsContent>
                  </Tabs>
                </div>
              </div>

              <Field label="Issue for review" htmlFor="review-issue">
                <Textarea
                  id="review-issue"
                  value={issue}
                  onChange={(event) => setIssue(event.target.value)}
                  maxLength={1200}
                  rows={3}
                  placeholder="State the legal issue precisely."
                />
              </Field>

              <section aria-labelledby="review-facts-title" className="min-w-0 border-t border-[var(--color-line)] pt-4">
                <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
                  <div className="min-w-0">
                    <h3 id="review-facts-title" className="text-sm font-semibold">Known facts and conflicts</h3>
                    <p className="text-xs text-[var(--color-mute)]">Repeat a label with differing values to preserve the contradiction for lawyer review.</p>
                  </div>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => setFacts((current) => [...current, { ...EMPTY_FACT }])}
                  >
                    <Plus className="h-4 w-4" aria-hidden /> Add fact
                  </Button>
                </div>
                <div className="mt-3 grid gap-3">
                  {facts.map((fact, index) => (
                    <div key={index} className="grid min-w-0 gap-2 sm:grid-cols-[minmax(0,0.8fr)_minmax(0,1.4fr)_minmax(0,1fr)_2.5rem]">
                      <Input
                        aria-label={`Fact ${index + 1} label`}
                        placeholder="Label"
                        value={fact.label}
                        maxLength={160}
                        onChange={(event) => setFact(setFacts, facts, index, "label", event.target.value)}
                      />
                      <Input
                        aria-label={`Fact ${index + 1} value`}
                        placeholder="Value"
                        value={fact.value}
                        maxLength={2000}
                        onChange={(event) => setFact(setFacts, facts, index, "value", event.target.value)}
                      />
                      <Input
                        aria-label={`Fact ${index + 1} source`}
                        placeholder="Source or document"
                        value={fact.source_ref ?? ""}
                        maxLength={500}
                        onChange={(event) => setFact(setFacts, facts, index, "source_ref", event.target.value)}
                      />
                      <IconButton label={`Remove fact ${index + 1}`}
                        type="button"
                        size="sm"
                        variant="ghost"
                        disabled={facts.length === 1}
                        onClick={() => setFacts((current) => current.filter((_, item) => item !== index))}
                      >
                        <Trash2 className="h-4 w-4" aria-hidden />
                      </IconButton>
                    </div>
                  ))}
                </div>
              </section>

              <Field label="Document references" htmlFor="review-document-refs" hint="One existing document name or reference per line.">
                {targetKind === "matter" && Boolean(targetId) ? (
                  <div className="mb-2 flex flex-col gap-1">
                    <Label
                      htmlFor="review-pick-matter-doc"
                      className="text-xs text-[var(--color-mute)]"
                    >
                      Pick Matter document
                    </Label>
                    <select
                      id="review-pick-matter-doc"
                      data-testid="review-pick-matter-doc"
                      className="h-9 w-full rounded-md border border-[var(--color-line)] bg-white px-2.5 text-xs text-[var(--color-ink)] disabled:bg-[var(--color-disabled-bg)] disabled:text-[var(--color-disabled-text)]"
                      value=""
                      disabled={
                        matterDocumentsQuery.isPending || matterAttachments.length === 0
                      }
                      onChange={(event) => {
                        const attId = event.target.value;
                        if (!attId) return;
                        const att = matterAttachments.find((item) => item.id === attId);
                        if (!att) return;
                        const filename = att.original_filename || att.filename || att.id;
                        const refEntry = `${filename} (attachment:${att.id})`;
                        setDocumentRefs((current) => {
                          const existingLines = current
                            .split("\n")
                            .map((line) => line.trim())
                            .filter(Boolean);
                          if (existingLines.includes(refEntry)) return current;
                          return [...existingLines, refEntry].join("\n");
                        });
                      }}
                    >
                      <option value="">
                        {matterDocumentsQuery.isPending
                          ? "Loading Matter documents…"
                          : matterAttachments.length === 0
                            ? "No documents attached to this Matter"
                            : "Select a Matter document to insert…"}
                      </option>
                      {matterAttachments.map((att) => {
                        const filename = att.original_filename || att.filename || att.id;
                        return (
                          <option key={att.id} value={att.id}>
                            {filename}
                          </option>
                        );
                      })}
                    </select>
                  </div>
                ) : null}
                <Textarea
                  id="review-document-refs"
                  value={documentRefs}
                  onChange={(event) => setDocumentRefs(event.target.value)}
                  rows={3}
                  placeholder="Client instruction dated 12 August 2026"
                />
              </Field>

              {selectedReport ? (
                <SourceSelection
                  report={selectedReport}
                  selectedIds={sourceIds}
                  onChange={setSourceIds}
                />
              ) : null}

              <div className="flex min-w-0 flex-wrap items-center justify-between gap-3 border-t border-[var(--color-line)] pt-4">
                <p className="max-w-3xl text-xs leading-relaxed text-[var(--color-mute)]">
                  Generation is source-bounded decision support. It cannot predict a judge, guarantee a strategy, or replace current-law verification.
                </p>
                <Button
                  type="button"
                  className="w-full sm:w-auto"
                  disabled={createMutation.isPending || !hasCapability("recommendations:generate")}
                  onClick={createReview}
                >
                  {createMutation.isPending ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <ScanSearch className="h-4 w-4" aria-hidden />}
                  Generate review
                </Button>
              </div>
            </>
          )}
        </CardContent>
      </Card>

      <section className="grid min-w-0 gap-5 xl:grid-cols-[minmax(16rem,0.34fr)_minmax(0,1fr)]" aria-labelledby="review-history-title">
        <div className="min-w-0">
          <div className="mb-3 flex min-w-0 flex-wrap items-center justify-between gap-2">
            <h2 id="review-history-title" className="text-base font-semibold">Review history</h2>
            <IconButton label="Refresh reviews" size="sm" variant="ghost" onClick={() => reviewsQuery.refetch()}>
              <RefreshCw className={reviewsQuery.isFetching ? "h-4 w-4 animate-spin" : "h-4 w-4"} aria-hidden />
            </IconButton>
          </div>
          <div className="mb-3 flex flex-col gap-2" data-testid="review-history-filters">
            <Input
              aria-label="Filter review history"
              data-testid="review-history-search"
              placeholder="Filter reviews by issue…"
              value={historyQuery}
              onChange={(event) => {
                const next = event.target.value;
                setHistoryQuery(next);
                setUrlParams({ q: next });
              }}
            />
            <div className="grid grid-cols-2 gap-2">
              <select
                aria-label="Filter reviews by status"
                data-testid="review-history-status"
                value={historyStatus}
                onChange={(event) => {
                  const next = event.target.value;
                  setHistoryStatus(next);
                  setUrlParams({ status: next });
                }}
                className="h-9 w-full min-w-0 rounded-md border border-[var(--color-line)] bg-white px-2.5 text-xs text-[var(--color-ink)]"
              >
                <option value="">All statuses</option>
                {REVIEW_STATUS_OPTIONS.map((st) => (
                  <option key={st} value={st}>
                    {enumLabel(st)}
                  </option>
                ))}
              </select>
              <Input
                aria-label="Filter reviews by matter"
                data-testid="review-history-matter"
                placeholder="Matter filter…"
                value={historyMatter}
                onChange={(event) => {
                  const next = event.target.value;
                  setHistoryMatter(next);
                  setUrlParams({ matter: next });
                }}
                className="h-9 text-xs"
              />
            </div>
          </div>
          {reviewsQuery.isError ? (
            <QueryErrorState
              title="Could not load reviews"
              error={reviewsQuery.error}
              onRetry={reviewsQuery.refetch}
            />
          ) : reviewsQuery.isPending ? (
            <p className="text-sm text-[var(--color-mute)]">Loading reviews…</p>
          ) : allReviews.length === 0 ? (
            <EmptyState
              icon={Scale}
              title="No intelligent reviews yet"
              description="Start with a frozen research report above."
            />
          ) : filteredReviews.length === 0 ? (
            <p
              className="rounded-md border border-[var(--color-line)] bg-white p-3 text-xs text-[var(--color-mute)]"
              data-testid="review-history-filter-empty"
            >
              No reviews match the current filters.
            </p>
          ) : (
            <div className="grid gap-2">
              {filteredReviews.map((review) => (
                <button
                  type="button"
                  key={review.id}
                  onClick={() => setSelectedReviewId(review.id)}
                  aria-pressed={review.id === selectedReviewId}
                  className="min-w-0 rounded-md border border-[var(--color-line)] bg-white p-3 text-left transition-colors hover:bg-[var(--color-bg-2)] aria-pressed:border-[var(--color-ink-3)] aria-pressed:bg-[var(--color-bg-2)]"
                >
                  <div className="flex min-w-0 items-start justify-between gap-2">
                    <span className="line-clamp-2 min-w-0 text-sm font-medium">
                      {review.issue}
                    </span>
                    <StatusBadge status={review.state} />
                  </div>
                  <p className="mt-2 text-xs text-[var(--color-mute)]">
                    {formatLegalDate(review.created_at)}
                  </p>
                </button>
              ))}
            </div>
          )}
        </div>

        <ReviewDetail
          reviewId={selectedReviewId}
          reviewHistory={reviewsQuery.data?.reviews ?? null}
          reviewHistoryReady={reviewsQuery.isFetched}
          reports={reports}
          canGenerate={hasCapability("recommendations:generate")}
          canDecide={hasCapability("recommendations:decide")}
          canPublish={hasCapability("drafts:review")}
          onSelectReview={setSelectedReviewId}
        />
      </section>
    </div>
  );
}

function Field({
  label,
  htmlFor,
  hint,
  children,
}: {
  label: string;
  htmlFor: string;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="min-w-0">
      <Label htmlFor={htmlFor}>{label}</Label>
      {hint ? <p className="mt-1 text-xs text-[var(--color-mute)]">{hint}</p> : null}
      <div className="mt-2">{children}</div>
    </div>
  );
}

function TargetSelect({
  id,
  label,
  value,
  onValueChange,
  placeholder,
  options,
}: {
  id: string;
  label: string;
  value: string;
  onValueChange: (value: string) => void;
  placeholder: string;
  options: Array<{ id: string; label: string }>;
}) {
  return (
    <Select value={value} onValueChange={onValueChange}>
      <SelectTrigger id={id} aria-label={label}><SelectValue placeholder={placeholder} /></SelectTrigger>
      <SelectContent>
        {options.map((option) => <SelectItem key={option.id} value={option.id}>{option.label}</SelectItem>)}
      </SelectContent>
    </Select>
  );
}

function SourceSelection({
  report,
  selectedIds,
  onChange,
}: {
  report: AuthorityResearchReport;
  selectedIds: string[];
  onChange: (ids: string[]) => void;
}) {
  return (
    <section aria-labelledby="review-source-title" className="min-w-0 border-t border-[var(--color-line)] pt-4">
      <div className="flex min-w-0 flex-wrap items-end justify-between gap-2">
        <div className="min-w-0">
          <h3 id="review-source-title" className="text-sm font-semibold">Frozen authority set</h3>
          <p className="text-xs text-[var(--color-mute)]">Only checked result IDs are available to the review.</p>
        </div>
        <Badge tone={selectedIds.length ? "brand" : "warning"}>{selectedIds.length} selected</Badge>
      </div>
      <div className="mt-3 grid gap-2 lg:grid-cols-2">
        {report.results.map((result) => {
          const checked = selectedIds.includes(result.authority_document_id);
          const viewerHref = authorityViewerHref(
            result.authority_document_id,
            "/app/research/reviews",
          );
          const externalOpenable = result.source_action?.state === "available";
          const corpusIndexed = INDEXED_CORPUS_SOURCES.has(result.source);
          const sourceStatusLabel = externalOpenable
            ? "Verified source"
            : corpusIndexed
              ? "Indexed in CaseOps"
              : "Source requires verification";
          const sourceStatusTone =
            externalOpenable || corpusIndexed ? "success" : "warning";
          return (
            <div
              key={result.authority_document_id}
              className="flex min-w-0 flex-col gap-2 rounded-md border border-[var(--color-line)] p-3"
            >
              <label className="flex min-w-0 cursor-pointer items-start gap-3">
                <input
                  type="checkbox"
                  className="mt-1 h-4 w-4 shrink-0 accent-[var(--color-brand-700)]"
                  checked={checked}
                  onChange={() => onChange(checked ? selectedIds.filter((id) => id !== result.authority_document_id) : [...selectedIds, result.authority_document_id])}
                />
                <span className="min-w-0">
                  <span className="block break-words text-sm font-medium">{result.title}</span>
                  <span className="mt-1 block text-xs text-[var(--color-mute)]">{[result.court_name, result.neutral_citation ?? result.case_reference].filter(Boolean).join(" · ")}</span>
                </span>
              </label>
              <div className="flex flex-wrap items-center justify-between gap-2 pl-7">
                <Badge tone={sourceStatusTone}>{sourceStatusLabel}</Badge>
                <Link
                  href={viewerHref}
                  className="inline-flex items-center gap-1 text-xs font-medium text-[var(--color-brand-700)] underline underline-offset-2"
                >
                  <FileText className="h-3.5 w-3.5" aria-hidden />
                  Inspect source
                </Link>
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}

const TERMINAL_PROGRESS_MESSAGES = new Set(["abstained", "failed", "completed"]);

function reviewProgressLabel(review: IntelligentReview, progressPct: number): string {
  const custom = review.progress_message?.trim();
  const isActive = review.state === "queued" || review.state === "running";
  if (custom && !(isActive && TERMINAL_PROGRESS_MESSAGES.has(custom.toLowerCase()))) {
    return custom;
  }
  if (review.state === "queued") {
    return "Queued — waiting to verify frozen sources…";
  }
  if (progressPct < 50) {
    return "Verifying frozen sources and generating the review…";
  }
  return "Verifying frozen sources and synthesizing cited authorities…";
}

function ReviewDetail({
  reviewId,
  reviewHistory,
  reviewHistoryReady,
  reports,
  canGenerate,
  canDecide,
  canPublish,
  onSelectReview,
}: {
  reviewId: string | null;
  reviewHistory: IntelligentReview[] | null;
  reviewHistoryReady: boolean;
  reports: AuthorityResearchReport[];
  canGenerate: boolean;
  canDecide: boolean;
  canPublish: boolean;
  onSelectReview: (id: string) => void;
}) {
  const queryClient = useQueryClient();
  const historyReview = reviewHistory?.find((item) => item.id === reviewId);
  const reviewQuery = useQuery({
    queryKey: ["research", "intelligent-review", reviewId],
    queryFn: () => getIntelligentReview(reviewId ?? ""),
    // The bounded history already carries the complete record. Read the single
    // review only when it is outside that history or still generating. Reading
    // it beside the history on first load was a duplicate request; it was
    // added when the history itself was slow, and the history is now bounded.
    enabled:
      Boolean(reviewId) &&
      reviewHistoryReady &&
      (!historyReview || ["queued", "running"].includes(historyReview.state)),
    initialData: historyReview,
    refetchInterval: (query) =>
      ["queued", "running"].includes(query.state.data?.state ?? "") ? 1_500 : false,
  });
  // History returns the full record. A terminal history update must not leave
  // the selected detail on its older cached running state when polling stops.
  const cachedReview = reviewQuery.data;
  const cachedPending = cachedReview?.state === "queued" || cachedReview?.state === "running";
  const historyPending = historyReview?.state === "queued" || historyReview?.state === "running";
  const review = historyReview && (
    !cachedReview ||
    historyReview.updated_at > cachedReview.updated_at ||
    (historyReview.updated_at === cachedReview.updated_at && cachedPending && !historyPending)
  ) ? historyReview : cachedReview;
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [lawyerNotes, setLawyerNotes] = useState("");

  useEffect(() => {
    if (!review) return;
    setSelectedIds(
      [...review.supporting_authorities, ...review.contrary_authorities]
        .filter((authority) => authority.selected)
        .map((authority) => authority.authority_document_id),
    );
    setLawyerNotes(review.lawyer_notes ?? "");
  }, [review?.id, review?.updated_at]); // eslint-disable-line react-hooks/exhaustive-deps

  const sync = async (updated: IntelligentReview) => {
    queryClient.setQueryData(["research", "intelligent-review", updated.id], updated);
    await queryClient.invalidateQueries({ queryKey: ["research", "intelligent-reviews"] });
  };
  const selectionMutation = useMutation({
    mutationFn: () => updateIntelligentReviewAuthorities({ reviewId: review?.id ?? "", includedAuthorityIds: selectedIds, lawyerNotes }),
    onSuccess: async (updated) => { await sync(updated); toast.success("Authority selection saved."); },
    onError: (error) => toast.error(apiErrorMessage(error, "Could not save the authority selection.")),
  });
  const finalizeMutation = useMutation({
    mutationFn: () => finalizeIntelligentReview({ reviewId: review?.id ?? "", lawyerNotes }),
    onSuccess: async (updated) => { await sync(updated); toast.success("Review finalized by the authorized lawyer."); },
    onError: (error) => toast.error(apiErrorMessage(error, "The review is not ready to finalize.")),
  });
  const publishMutation = useMutation({
    mutationFn: () => publishIntelligentReview({ reviewId: review?.id ?? "", title: review ? `Intelligent review · ${review.issue}` : null }),
    onSuccess: async (result) => { await sync(result.review); toast.success("Approved review published into the Draft lifecycle."); },
    onError: (error) => toast.error(apiErrorMessage(error, "Could not publish this review to Drafts.")),
  });
  const retryMutation = useMutation({
    mutationFn: () => {
      if (!review) throw new Error("No review selected to retry.");
      const reviewAuthorityIds = [
        ...review.supporting_authorities,
        ...review.contrary_authorities,
      ]
        .filter((authority) => authority.selected)
        .map((authority) => authority.authority_document_id);
      const reportAuthorityIds =
        reports
          .find((report) => report.id === review.source_research_report_id)
          ?.results.map((result) => result.authority_document_id) ?? [];
      return createIntelligentReview({
        issue: review.issue,
        sourceResearchReportId: review.source_research_report_id,
        matterId: review.matter_id,
        ipDocketId: review.ip_docket_id,
        ipProceedingId: review.ip_proceeding_id,
        facts: [],
        documentRefs: [],
        includedAuthorityIds:
          reviewAuthorityIds.length > 0 ? reviewAuthorityIds : reportAuthorityIds,
      });
    },
    onSuccess: async (created) => {
      queryClient.setQueryData(["research", "intelligent-review", created.id], created);
      onSelectReview(created.id);
      await queryClient.invalidateQueries({ queryKey: ["research", "intelligent-reviews"] });
      toast.success("Intelligent review re-queued against the frozen sources.");
    },
    onError: (error) =>
      toast.error(apiErrorMessage(error, "Could not retry this intelligent review.")),
  });

  if (!reviewId) {
    return <EmptyState icon={ScanSearch} title="Select a review" description="Open a generated review from the history to inspect its source record." />;
  }
  if (reviewQuery.isError) {
    return <QueryErrorState title="Could not load this review" error={reviewQuery.error} onRetry={reviewQuery.refetch} />;
  }
  if (!review) {
    return <div className="flex min-h-48 items-center justify-center text-sm text-[var(--color-mute)]"><Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden /> Loading review</div>;
  }

  const authorities = [...review.supporting_authorities, ...review.contrary_authorities];
  const progressPct = Math.max(0, Math.min(100, review.progress_pct ?? review.progress ?? 0));
  const mutable = review.state === "ready";
  const draftHandoffAvailable = Boolean(review.matter_id || review.ip_proceeding_id);
  const publishedDraftHref = review.published_draft_id
    ? review.matter_id
      ? `/app/matters/${encodeURIComponent(review.matter_id)}/drafts/${encodeURIComponent(review.published_draft_id)}`
      : review.ip_docket_id && review.ip_proceeding_id
        ? `/app/ip?docket=${encodeURIComponent(review.ip_docket_id)}&view=proceedings&proceeding=${encodeURIComponent(review.ip_proceeding_id)}&draft=${encodeURIComponent(review.published_draft_id)}`
        : null
    : null;
  const failureMessage =
    review.failure_detail?.trim() ||
    review.abstention_reason?.trim() ||
    "The review could not be completed. Please try again.";
  return (
    <Card data-testid="intelligent-review-detail" className="min-w-0">
      <CardHeader className="min-w-0">
        <div className="flex min-w-0 flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <CardTitle as="h2" className="break-words text-base">{review.issue}</CardTitle>
            <CardDescription className="mt-1">Created {formatLegalDate(review.created_at)} · {review.matter_id ? "Matter" : "IP docket"} target</CardDescription>
          </div>
          <StatusBadge status={review.state} />
        </div>
        <div className="mt-3 h-2 overflow-hidden rounded-full bg-[var(--color-bg-2)]" role="progressbar" aria-valuenow={progressPct} aria-valuemin={0} aria-valuemax={100} aria-label="Review generation progress">
          <div className="h-full bg-[var(--color-brand-700)] transition-[width]" style={{ width: `${progressPct}%` }} />
        </div>
      </CardHeader>
      <CardContent className="flex min-w-0 flex-col gap-5">
        {review.state === "failed" ? (
          <Notice tone="warning">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <span data-testid="intelligent-review-failure-detail">{failureMessage}</span>
              {canGenerate ? (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={retryMutation.isPending}
                  onClick={() => retryMutation.mutate()}
                  data-testid="intelligent-review-retry"
                >
                  {retryMutation.isPending ? (
                    <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
                  ) : (
                    <RefreshCw className="h-4 w-4" aria-hidden />
                  )}
                  {retryMutation.isPending ? "Retrying…" : "Retry review"}
                </Button>
              ) : null}
            </div>
          </Notice>
        ) : review.state === "abstained" ? (
          <Notice tone="warning">
            {review.abstention_reason ?? "The review could not be completed."}
          </Notice>
        ) : null}
        {review.stale_warning ? <Notice tone="warning">{review.stale_warning}</Notice> : null}
        <Notice tone="neutral">{review.non_exhaustive_disclaimer}</Notice>

        {review.state === "queued" || review.state === "running" ? (
          <div
            role="status"
            aria-live="polite"
            className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-[var(--color-line)] bg-[var(--color-bg-2)] px-4 py-5 text-sm text-[var(--color-ink-2)]"
            data-testid="intelligent-review-progress"
          >
            <div className="flex items-center gap-2">
              <Loader2 className="h-4 w-4 shrink-0 animate-spin text-[var(--color-brand-700)]" aria-hidden />
              <span data-testid="intelligent-review-progress-message">
                {reviewProgressLabel(review, progressPct)}
              </span>
            </div>
            <span
              className="tabular-nums text-xs font-medium text-[var(--color-mute)]"
              data-testid="intelligent-review-progress-pct"
            >
              {progressPct}%
            </span>
          </div>
        ) : authorities.length > 0 ? (
          <>
            <ReviewList title="Relevant facts" items={review.relevant_facts} />
            <AssertionList title="Applicable provisions" items={review.applicable_provisions} authorities={authorities} />

            <section aria-labelledby="review-authorities-title" className="min-w-0 border-t border-[var(--color-line)] pt-4">
              <div className="flex min-w-0 flex-wrap items-end justify-between gap-2">
                <div className="min-w-0">
                  <h3 id="review-authorities-title" className="text-sm font-semibold">Supporting and contrary authorities</h3>
                  <p className="text-xs text-[var(--color-mute)]">Every passage remains tied to its frozen source version and URL.</p>
                </div>
                <Badge tone={review.completeness.complete ? "success" : "warning"}>{review.completeness.complete ? "Complete" : "Review incomplete"}</Badge>
              </div>
              <div className="mt-3 grid min-w-0 gap-4 lg:grid-cols-2">
                <AuthorityColumn
                  title="Supporting"
                  authorities={review.supporting_authorities}
                  selectedIds={selectedIds}
                  mutable={mutable && canDecide}
                  onToggle={(id) => setSelectedIds(toggleId(selectedIds, id))}
                />
                <AuthorityColumn
                  title="Contrary"
                  authorities={review.contrary_authorities}
                  selectedIds={selectedIds}
                  mutable={mutable && canDecide}
                  onToggle={(id) => setSelectedIds(toggleId(selectedIds, id))}
                />
              </div>
            </section>

            <AssertionList title="Factual analogies" items={review.factual_analogies} authorities={authorities} />
            <div className="grid min-w-0 gap-4 lg:grid-cols-2">
              <ReviewList title="Research gaps" items={review.gaps} />
              <ReviewList title="Lawyer checks" items={review.lawyer_checks} />
            </div>
            {review.unresolved_contradictions.length ? (
              <section aria-labelledby="review-contradictions-title" className="border-l border-[var(--color-line)] p-4">
                <h3 id="review-contradictions-title" className="flex items-center gap-2 text-sm font-semibold text-[var(--color-warning-900)]"><AlertTriangle className="h-4 w-4" aria-hidden /> Unresolved contradictions</h3>
                <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-[var(--color-warning-950)]">{review.unresolved_contradictions.map((item) => <li key={item}>{item}</li>)}</ul>
              </section>
            ) : null}

            <section aria-labelledby="review-approval-title" className="min-w-0 border-t border-[var(--color-line)] pt-4">
              <h3 id="review-approval-title" className="text-sm font-semibold">Lawyer approval</h3>
              <div className="mt-3">
                <Label htmlFor="review-lawyer-notes">Review notes</Label>
                <Textarea id="review-lawyer-notes" className="mt-2" rows={4} maxLength={5000} value={lawyerNotes} disabled={!mutable || !canDecide} onChange={(event) => setLawyerNotes(event.target.value)} />
              </div>
              {!review.completeness.complete ? (
                <ul className="mt-3 list-disc space-y-1 pl-5 text-sm text-[var(--color-warning-900)]">{review.completeness.reasons.map((reason) => <li key={reason}>{reason}</li>)}</ul>
              ) : null}
              {review.state === "finalized" && !draftHandoffAvailable ? (
                <Notice tone="warning">
                  This docket-level review has no opposition proceeding for Draft handoff.
                </Notice>
              ) : null}
              <div className="mt-4 flex min-w-0 flex-wrap justify-end gap-2">
                {mutable ? (
                  <>
                    <Button variant="outline" className="w-full sm:w-auto" disabled={!canDecide || selectionMutation.isPending} onClick={() => selectionMutation.mutate()}>
                      {selectionMutation.isPending ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <Save className="h-4 w-4" aria-hidden />} Save selection
                    </Button>
                    <Button className="w-full sm:w-auto" disabled={!canDecide || !review.completeness.complete || finalizeMutation.isPending} onClick={() => finalizeMutation.mutate()}>
                      {finalizeMutation.isPending ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <CheckCircle2 className="h-4 w-4" aria-hidden />} Finalize review
                    </Button>
                  </>
                ) : null}
                {review.state === "finalized" ? (
                  <Button className="w-full sm:w-auto" disabled={!canPublish || !draftHandoffAvailable || publishMutation.isPending} onClick={() => publishMutation.mutate()}>
                    {publishMutation.isPending ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <FileCheck2 className="h-4 w-4" aria-hidden />} Publish to drafts
                  </Button>
                ) : null}
                {publishedDraftHref ? (
                  <Button href={publishedDraftHref} variant="outline" className="w-full sm:w-auto">Open Draft <ExternalLink className="h-4 w-4" aria-hidden /></Button>
                ) : null}
              </div>
            </section>
          </>
        ) : null}

        <div className="flex min-w-0 flex-wrap gap-x-4 gap-y-1 border-t border-[var(--color-line)] pt-3 text-xs text-[var(--color-mute)]">
          <span>Freshness {review.source_freshness_at ? formatLegalDate(review.source_freshness_at) : "unavailable"}</span>
          <span>Template {review.review_template_version ?? "unavailable"}</span>
          <span>Policy {review.prompt_policy_version ?? "unavailable"}</span>
          {review.output_hash ? <span className="break-all">Output {review.output_hash}</span> : null}
        </div>
      </CardContent>
    </Card>
  );
}

function AuthorityColumn({
  title,
  authorities,
  selectedIds,
  mutable,
  onToggle,
}: {
  title: string;
  authorities: IntelligentReviewAuthority[];
  selectedIds: string[];
  mutable: boolean;
  onToggle: (id: string) => void;
}) {
  return (
    <div className="min-w-0">
      <h4 className="mb-2 text-sm font-semibold">{title}</h4>
      {authorities.length === 0 ? <p className="text-sm text-[var(--color-mute)]">No {title.toLowerCase()} authority was verified.</p> : null}
      <div className="grid gap-3">
        {authorities.map((authority) => (
          <article key={authority.authority_document_id} className="min-w-0 rounded-md border border-[var(--color-line)] p-3">
            <label className="flex min-w-0 items-start gap-3">
              <input type="checkbox" className="mt-1 h-4 w-4 shrink-0 accent-[var(--color-brand-700)]" checked={selectedIds.includes(authority.authority_document_id)} disabled={!mutable} onChange={() => onToggle(authority.authority_document_id)} />
              <span className="min-w-0">
                <span className="block break-words text-sm font-semibold">{authority.title}</span>
                <span className="mt-1 block text-xs text-[var(--color-mute)]">{[authority.citation, authority.court, authority.decision_date ? formatLegalDate(authority.decision_date) : null].filter(Boolean).join(" · ")}</span>
              </span>
            </label>
            <blockquote className="mt-3 border-l border-[var(--color-line)] pl-3 text-sm leading-relaxed text-[var(--color-ink-2)]">{authority.passage}</blockquote>
            <p className="mt-3 text-sm"><span className="font-medium">Relevance:</span> {authority.relevance}</p>
            {authority.treatment ? <p className="mt-1 text-sm"><span className="font-medium">Treatment:</span> {authority.treatment}</p> : null}
            {authority.source_url ? (
              <div className="mt-3 min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <SourceAction
                    action={authority.source_action}
                    originSurface="intelligent_review"
                  />
                  <Link
                    href={authorityViewerHref(
                      authority.authority_document_id,
                      "/app/research/reviews",
                    )}
                    className="inline-flex items-center gap-1 text-xs font-medium text-[var(--color-brand-700)] underline underline-offset-2"
                  >
                    <FileText className="h-3.5 w-3.5" aria-hidden />
                    View judgment
                  </Link>
                </div>
                <p className="mt-1 break-all text-xs text-[var(--color-mute)]">{authority.source_url}</p>
              </div>
            ) : authority.access_state === "available" ? (
              <div className="mt-3 flex min-w-0 flex-wrap items-center gap-2">
                <Link
                  href={authorityViewerHref(
                    authority.authority_document_id,
                    "/app/research/reviews",
                  )}
                  data-testid={`review-authority-source-${authority.authority_document_id}`}
                >
                  <Button size="sm" variant="outline" type="button">
                    <FileText className="h-4 w-4" aria-hidden />
                    Source
                  </Button>
                </Link>
                <span className="text-xs text-[var(--color-mute)]">
                  Indexed in CaseOps court corpus
                </span>
              </div>
            ) : <p className="mt-3 text-xs text-[var(--color-danger-700)]">Source cannot be opened; this authority cannot support finalization.</p>}
            <p className="mt-2 break-all text-xs text-[var(--color-mute-2)]">Version {authority.source_version ?? "unknown"} · {authority.content_hash ?? "hash unavailable"}</p>
          </article>
        ))}
      </div>
    </div>
  );
}

function AssertionList({
  title,
  items,
  authorities,
}: {
  title: string;
  items: IntelligentReview["applicable_provisions"];
  authorities: IntelligentReviewAuthority[];
}) {
  if (!items.length) return null;
  const citations = new Map(authorities.map((authority) => [authority.authority_document_id, authority.citation]));
  return (
    <section className="border-t border-[var(--color-line)] pt-4">
      <h3 className="text-sm font-semibold">{title}</h3>
      <ul className="mt-2 grid gap-2 text-sm">{items.map((item) => (
        <li key={`${item.text}-${item.authority_document_ids.join("-")}`}>
          <p>{item.text}</p>
          <p className="mt-1 text-xs text-[var(--color-mute)]">Cites {item.authority_document_ids.map((id) => citations.get(id) ?? id).join("; ")}</p>
        </li>
      ))}</ul>
    </section>
  );
}

function ReviewList({ title, items }: { title: string; items: string[] }) {
  if (!items.length) return null;
  return (
    <section className="border-t border-[var(--color-line)] pt-4">
      <h3 className="text-sm font-semibold">{title}</h3>
      <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-[var(--color-ink-2)]">{items.map((item) => <li key={item}>{item}</li>)}</ul>
    </section>
  );
}

function Notice({ children, tone }: { children: React.ReactNode; tone: "neutral" | "warning" }) {
  return <div className={tone === "warning" ? "border-l border-[var(--color-line)] p-3 text-sm text-[var(--color-warning-950)]" : "border-l border-[var(--color-line)] bg-[var(--color-bg-2)] p-3 text-sm text-[var(--color-ink-2)]"}>{children}</div>;
}

function toggleId(ids: string[], id: string) {
  return ids.includes(id) ? ids.filter((value) => value !== id) : [...ids, id];
}

function setFact(
  setter: React.Dispatch<React.SetStateAction<IntelligentReviewFactInput[]>>,
  facts: IntelligentReviewFactInput[],
  index: number,
  key: keyof IntelligentReviewFactInput,
  value: string,
) {
  setter(facts.map((fact, item) => item === index ? { ...fact, [key]: value } : fact));
}
