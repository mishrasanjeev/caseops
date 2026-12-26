"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { BellRing, Building2, ExternalLink, Loader2, Plus, RefreshCw, Upload } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import { AsyncJobStatusBanner } from "@/components/ui/AsyncJobStatusBanner";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/Dialog";
import { Input } from "@/components/ui/Input";
import { Label } from "@/components/ui/Label";
import {
  enqueueOfficialCauseListAutoSyncJob,
  enqueueOfficialCauseListSyncJob,
} from "@/lib/api/ai-jobs";
import { apiErrorMessage } from "@/lib/api/config";
import {
  fetchOfficialCauseListProviders,
  fetchOfficialCauseLists,
  ingestOfficialCauseList,
  overrideOfficialCauseListEntry,
} from "@/lib/api/dec22-enhancements";
import { formatLegalDate, formatLegalDateTime } from "@/lib/dates";
import { codeLabel } from "@/lib/display-labels";
import { useAsyncAiJob } from "@/lib/hooks/useAsyncAiJob";
import { externalHref, safeExternalHttpsUrl } from "@/lib/safe-href";

type ListType = "daily" | "supplementary" | "advance" | "urgent" | "revised" | "civil" | "criminal";

const LIST_TYPES: Array<{ value: ListType; label: string }> = [
  { value: "daily", label: "Daily" },
  { value: "supplementary", label: "Supplementary" },
  { value: "advance", label: "Advance" },
  { value: "urgent", label: "Urgent" },
  { value: "revised", label: "Revised" },
  { value: "civil", label: "Civil" },
  { value: "criminal", label: "Criminal" },
];

/**
 * Official Court Cause List Sync & Ingest Dialog (ENH-004 + Instant Cause-List Engine).
 *
 * Checks official court cause-list portal status honestly (never bypassing CAPTCHA),
 * supports one-click lawful auto-sync across eCourtsIndia Batch CNR + SCI/NCLT/NCLAT feeds
 * with instant multi-channel customer alerts, lets authorised users ingest official cause-list
 * entries with strict CNR / court+case-number matching, preserves version history, and
 * supports auditable manual overrides.
 */
export function OfficialCauseListDialog({
  defaultDate,
  defaultCourt = "",
  onSynced,
}: {
  defaultDate: string;
  defaultCourt?: string;
  onSynced?: () => void;
}) {
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [courtName, setCourtName] = useState(defaultCourt);
  const [benchName, setBenchName] = useState("");
  const [listingDate, setListingDate] = useState(defaultDate);
  const [listType, setListType] = useState<ListType>("daily");
  const [includeSupplementary, setIncludeSupplementary] = useState(true);
  const [lastSyncMode, setLastSyncMode] = useState<"auto" | "single">("auto");

  // Structured official entry form (manual/parsed official cause-list ingest).
  const [cnrNumber, setCnrNumber] = useState("");
  const [caseNumber, setCaseNumber] = useState("");
  const [caseTitle, setCaseTitle] = useState("");
  const [itemNumber, setItemNumber] = useState("");
  const [courtNumber, setCourtNumber] = useState("");
  const [judgeName, setJudgeName] = useState("");

  // Inline manual override state for parsed snapshot entries (preserving original parsed values).
  const [editingEntryId, setEditingEntryId] = useState<string | null>(null);
  const [overrideItemNumber, setOverrideItemNumber] = useState("");
  const [overrideCourtNumber, setOverrideCourtNumber] = useState("");

  const snapshotsQuery = useQuery({
    queryKey: ["official-cause-lists", { date: listingDate }],
    queryFn: () => fetchOfficialCauseLists({ date_from: listingDate, date_to: listingDate }),
    enabled: open,
  });

  const providersQuery = useQuery({
    queryKey: ["official-cause-list-providers"],
    queryFn: () => fetchOfficialCauseListProviders(),
    enabled: open,
  });

  const causeListJob = useAsyncAiJob<Record<string, unknown>>({
    kind: "official_cause_list_sync",
    enabled: open,
    autoResume: true,
    onCompleted: async (res) => {
      await queryClient.invalidateQueries({ queryKey: ["official-cause-lists"] });
      if (res && typeof res.court_name === "string" && typeof res.version_number === "number") {
        toast.success(
          `Checked ${res.court_name} (${codeLabel(String(res.list_type ?? "daily"))} v${res.version_number}).`,
        );
      } else {
        const notifications = (res?.notifications ?? {}) as {
          intents_enqueued?: number;
          changes_detected?: number;
        };
        const feeds = Array.isArray(res?.public_feeds_checked)
          ? res.public_feeds_checked.length
          : 0;
        const directCovered = Number(res?.direct_official_covered_cnrs ?? 0);
        const fallbackChecked = Number(res?.ecourtsindia_cnrs_checked ?? 0);
        const alertSummary =
          (notifications.intents_enqueued ?? 0) > 0
            ? ` ${notifications.changes_detected ?? 0} change(s), ${notifications.intents_enqueued ?? 0} alert(s) queued.`
            : " No new listing changes detected.";
        const fallbackSuffix =
          fallbackChecked > 0 ? ` + ${fallbackChecked} fallback CNR(s)` : "";
        toast.success(
          `Auto-synced ${feeds} direct official feed(s) (${directCovered} CNR(s) covered directly${fallbackSuffix}).${alertSummary}`,
        );
      }
      onSynced?.();
    },
    onFailed: (err) => {
      toast.error(err.message);
    },
  });

  const triggerAutoSync = () => {
    setLastSyncMode("auto");
    void causeListJob.start(() =>
      enqueueOfficialCauseListAutoSyncJob({
        listing_date: listingDate || null,
        list_type: listType,
        include_supplementary: includeSupplementary,
        include_ecourtsindia_batch: true,
        include_public_feeds: true,
        notify_portal_clients: false,
      }),
    );
  };

  const triggerSingleSync = () => {
    setLastSyncMode("single");
    void causeListJob.start(() =>
      enqueueOfficialCauseListSyncJob({
        court_name: courtName.trim(),
        bench_name: benchName.trim() || null,
        listing_date: listingDate,
        list_type: listType,
      }),
    );
  };

  const ingestMutation = useMutation({
    mutationFn: () =>
      ingestOfficialCauseList({
        court_name: courtName.trim(),
        bench_name: benchName.trim() || null,
        listing_date: listingDate,
        list_type: listType,
        entries: [
          {
            cnr_number: cnrNumber.trim() || null,
            case_number: caseNumber.trim() || null,
            case_title: caseTitle.trim() || null,
            item_number: itemNumber.trim() || null,
            court_number: courtNumber.trim() || null,
            judge_name: judgeName.trim() || null,
          },
        ],
      }),
    onSuccess: async (snapshot) => {
      setCnrNumber("");
      setCaseNumber("");
      setCaseTitle("");
      setItemNumber("");
      setCourtNumber("");
      setJudgeName("");
      await queryClient.invalidateQueries({ queryKey: ["official-cause-lists"] });
      toast.success(
        `Ingested ${codeLabel(snapshot.list_type)} v${snapshot.version_number}: ${snapshot.matched_count} matched, ${snapshot.needs_review_count} need review.`,
      );
      onSynced?.();
    },
    onError: (err) => {
      toast.error(apiErrorMessage(err, "Could not ingest official cause-list entry."));
    },
  });

  const overrideMutation = useMutation({
    mutationFn: ({
      entryId,
      item,
      court,
    }: {
      entryId: string;
      item: string;
      court: string;
    }) =>
      overrideOfficialCauseListEntry(entryId, {
        item_number: item.trim() || null,
        court_number: court.trim() || null,
      }),
    onSuccess: async () => {
      setEditingEntryId(null);
      await queryClient.invalidateQueries({ queryKey: ["official-cause-lists"] });
      toast.success("Manual override saved (original parsed values preserved).");
      onSynced?.();
    },
    onError: (err) => {
      toast.error(apiErrorMessage(err, "Could not save cause-list entry override."));
    },
  });

  const snapshots = snapshotsQuery.data?.snapshots ?? [];
  const providers = providersQuery.data?.providers ?? [];

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button type="button" variant="outline" size="sm" data-testid="official-cause-list-open">
          <Building2 className="h-4 w-4" aria-hidden /> Official court cause list
        </Button>
      </DialogTrigger>
      <DialogContent
        className="max-h-[90vh] max-w-3xl overflow-y-auto"
        data-testid="official-cause-list-dialog"
      >
        <DialogHeader>
          <DialogTitle>Official court cause-list sync</DialogTitle>
          <DialogDescription>
            Check official court cause-list portals by court, date, and list type, run automated
            CAPTCHA-free sync with instant alerts, or ingest official entries with strict CNR /
            case-number matching and version history. CaseOps never bypasses court CAPTCHAs.
          </DialogDescription>
        </DialogHeader>

        {providers.length > 0 ? (
          <div
            className="flex flex-col gap-1.5 rounded-lg border border-[var(--color-line-2)] bg-[var(--color-bg-2)]/40 px-3 py-2 text-xs"
            data-testid="ocl-providers-strip"
          >
            {providersQuery.data?.peak_schedule_ist ? (
              <p className="text-xs text-[var(--color-ink-2)]">
                <span className="font-medium">Automated cadence:</span>{" "}
                {providersQuery.data.peak_schedule_ist}
              </p>
            ) : null}
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="font-medium text-[var(--color-ink-2)]">Lawful feeds:</span>
              {providers.map((p) => (
                <span key={p.provider_key} title={p.reason ?? p.cost_note}>
                  <Badge
                    tone={p.enabled ? "success" : p.requires_captcha ? "warning" : "neutral"}
                  >
                    {p.display_name.split("—")[0].split("(")[0].trim()}
                    {p.enabled ? " · Live" : p.requires_captcha ? " · CAPTCHA (manual)" : " · Standby"}
                  </Badge>
                </span>
              ))}
            </div>
          </div>
        ) : null}

        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <Label htmlFor="ocl-court">Court name</Label>
            <Input
              id="ocl-court"
              value={courtName}
              onChange={(e) => setCourtName(e.target.value)}
              placeholder="e.g. Delhi High Court, Supreme Court of India, NCLT"
              data-testid="ocl-court-input"
            />
          </div>
          <div>
            <Label htmlFor="ocl-bench">Bench / seat (optional)</Label>
            <Input
              id="ocl-bench"
              value={benchName}
              onChange={(e) => setBenchName(e.target.value)}
              placeholder="e.g. Principal Seat, Courtroom 5"
              data-testid="ocl-bench-input"
            />
          </div>
          <div>
            <Label htmlFor="ocl-date">Listing date</Label>
            <Input
              id="ocl-date"
              type="date"
              value={listingDate}
              onChange={(e) => setListingDate(e.target.value)}
              data-testid="ocl-date-input"
            />
          </div>
          <div className="flex flex-col gap-1">
            <Label htmlFor="ocl-list-type">List type</Label>
            <select
              id="ocl-list-type"
              className="h-10 rounded-md border border-[var(--color-line)] bg-white px-3 text-sm text-[var(--color-ink)]"
              value={listType}
              onChange={(e) => setListType(e.target.value as ListType)}
              data-testid="ocl-list-type"
            >
              {LIST_TYPES.map((lt) => (
                <option key={lt.value} value={lt.value}>
                  {lt.label}
                </option>
              ))}
            </select>
          </div>
        </div>

        <label className="inline-flex items-center gap-2 text-xs text-[var(--color-ink-2)]">
          <input
            type="checkbox"
            checked={includeSupplementary}
            onChange={(e) => setIncludeSupplementary(e.target.checked)}
            data-testid="ocl-include-supplementary"
          />
          Also sweep supplementary, revised &amp; urgent cause lists automatically
        </label>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            size="sm"
            disabled={!listingDate || causeListJob.isActive}
            onClick={triggerAutoSync}
            data-testid="ocl-auto-sync-btn"
          >
            {causeListJob.isActive && lastSyncMode === "auto" ? (
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
            ) : (
              <BellRing className="h-4 w-4" aria-hidden />
            )}
            Auto-sync &amp; notify
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={!courtName.trim() || !listingDate || causeListJob.isActive}
            onClick={triggerSingleSync}
            data-testid="ocl-check-portal-btn"
          >
            {causeListJob.isActive && lastSyncMode === "single" ? (
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
            ) : (
              <RefreshCw className="h-4 w-4" aria-hidden />
            )}
            Check official portal status
          </Button>
        </div>

        {causeListJob.isActive || causeListJob.lastError ? (
          <AsyncJobStatusBanner
            actionLabel="Official cause-list sync"
            job={causeListJob.job}
            isActive={causeListJob.isActive}
            isCancelling={causeListJob.isCancelling}
            elapsedSeconds={causeListJob.elapsedSeconds}
            pollErrorCount={causeListJob.pollErrorCount}
            error={causeListJob.lastError}
            onCancel={() => void causeListJob.cancel()}
            onRetry={lastSyncMode === "single" ? triggerSingleSync : triggerAutoSync}
            onRefresh={() => {
              void snapshotsQuery.refetch();
              causeListJob.clearError();
            }}
            onDismiss={causeListJob.clearError}
          />
        ) : null}

        <form
          className="rounded-lg border border-[var(--color-line)] bg-[var(--color-bg-2)]/60 p-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (!courtName.trim() || !listingDate) return;
            if (!cnrNumber.trim() && !caseNumber.trim()) {
              toast.error("Enter a CNR or Case number from the official cause list.");
              return;
            }
            ingestMutation.mutate();
          }}
        >
          <div className="mb-2 flex items-center gap-2 text-xs font-semibold text-[var(--color-ink)]">
            <Upload className="h-3.5 w-3.5" aria-hidden />
            Ingest official cause-list item (versioned & strictly matched)
          </div>
          <div className="grid gap-2 sm:grid-cols-3">
            <div>
              <Label htmlFor="ocl-cnr">CNR (exact match)</Label>
              <Input
                id="ocl-cnr"
                value={cnrNumber}
                onChange={(e) => setCnrNumber(e.target.value)}
                placeholder="DLHC010012342026"
                data-testid="ocl-ingest-cnr"
              />
            </div>
            <div>
              <Label htmlFor="ocl-case-no">Case number</Label>
              <Input
                id="ocl-case-no"
                value={caseNumber}
                onChange={(e) => setCaseNumber(e.target.value)}
                placeholder="CS(COMM) 412/2026"
                data-testid="ocl-ingest-case-no"
              />
            </div>
            <div>
              <Label htmlFor="ocl-title">Case title</Label>
              <Input
                id="ocl-title"
                value={caseTitle}
                onChange={(e) => setCaseTitle(e.target.value)}
                placeholder="Petitioner v. Respondent"
                data-testid="ocl-ingest-title"
              />
            </div>
            <div>
              <Label htmlFor="ocl-court-no">Court number</Label>
              <Input
                id="ocl-court-no"
                value={courtNumber}
                onChange={(e) => setCourtNumber(e.target.value)}
                placeholder="05"
                data-testid="ocl-ingest-court-no"
              />
            </div>
            <div>
              <Label htmlFor="ocl-item-no">Item number</Label>
              <Input
                id="ocl-item-no"
                value={itemNumber}
                onChange={(e) => setItemNumber(e.target.value)}
                placeholder="27"
                data-testid="ocl-ingest-item-no"
              />
            </div>
            <div>
              <Label htmlFor="ocl-judge">Judge / bench</Label>
              <Input
                id="ocl-judge"
                value={judgeName}
                onChange={(e) => setJudgeName(e.target.value)}
                placeholder="Hon'ble Justice ..."
                data-testid="ocl-ingest-judge"
              />
            </div>
          </div>
          <div className="mt-3 flex justify-end">
            <Button
              type="submit"
              size="sm"
              disabled={!courtName.trim() || !listingDate || ingestMutation.isPending}
              data-testid="ocl-ingest-submit"
            >
              {ingestMutation.isPending ? (
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
              ) : (
                <Plus className="h-4 w-4" aria-hidden />
              )}
              Ingest &amp; match cause-list item
            </Button>
          </div>
        </form>

        <section className="flex flex-col gap-2" data-testid="ocl-snapshots-list">
          <h3 className="text-sm font-semibold text-[var(--color-ink)]">
            Snapshots for {formatLegalDate(listingDate)} ({snapshots.length})
          </h3>
          {snapshotsQuery.isPending ? (
            <p className="text-xs text-[var(--color-mute)]">Loading official snapshots…</p>
          ) : snapshots.length === 0 ? (
            <p className="text-xs text-[var(--color-mute)]">
              No official court cause-list snapshots recorded for this date yet.
            </p>
          ) : (
            <ul className="divide-y divide-[var(--color-line-2)] rounded-lg border border-[var(--color-line)] bg-white">
              {snapshots.map((snap) => {
                const portalHref = externalHref(safeExternalHttpsUrl(snap.source_url));
                return (
                  <li key={snap.id} className="space-y-1.5 p-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-sm font-semibold text-[var(--color-ink)]">
                          {snap.court_name}
                        </span>
                        <Badge tone={snap.is_latest ? "brand" : "neutral"}>
                          {codeLabel(snap.list_type)} v{snap.version_number}
                          {snap.is_latest ? " · Latest" : ""}
                        </Badge>
                        <Badge
                          tone={
                            snap.connector_status === "matched"
                              ? "success"
                              : snap.connector_status === "manual_step_required"
                                ? "warning"
                                : "neutral"
                          }
                        >
                          {codeLabel(snap.connector_status)}
                        </Badge>
                      </div>
                      {portalHref ? (
                        <a
                          href={portalHref}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 text-xs font-medium text-[var(--color-brand-700)] hover:underline"
                        >
                          Official portal <ExternalLink className="h-3 w-3" aria-hidden />
                        </a>
                      ) : null}
                    </div>
                    {snap.status_detail ? (
                      <p className="text-xs text-[var(--color-ink-2)]">{snap.status_detail}</p>
                    ) : null}
                    <div className="flex flex-wrap gap-3 text-xs text-[var(--color-mute)]">
                      <span>Matched: {snap.matched_count}</span>
                      <span>Needs review: {snap.needs_review_count}</span>
                      <span>Unmatched: {snap.no_match_count}</span>
                      <span>Retrieved: {formatLegalDateTime(snap.retrieved_at)}</span>
                    </div>
                    {snap.entries.length > 0 ? (
                      <ul className="mt-2 space-y-1.5 border-t border-[var(--color-line-2)] pt-2">
                        {snap.entries.map((entry) => {
                          const isEditing = editingEntryId === entry.id;
                          return (
                            <li
                              key={entry.id}
                              className="flex flex-col gap-1.5 rounded border border-[var(--color-line-2)] bg-[var(--color-bg-2)]/40 px-2.5 py-2 text-xs"
                            >
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <span className="font-medium text-[var(--color-ink)]">
                                    {entry.case_number ?? entry.cnr_number ?? entry.case_title ?? "Listed item"}
                                  </span>
                                  {entry.court_number ? (
                                    <Badge tone="neutral">Court {entry.court_number}</Badge>
                                  ) : null}
                                  {entry.item_number ? (
                                    <Badge tone="neutral">Item {entry.item_number}</Badge>
                                  ) : null}
                                  <Badge
                                    tone={
                                      entry.match_status === "matched"
                                        ? "success"
                                        : entry.match_status === "needs_review"
                                          ? "warning"
                                          : "neutral"
                                    }
                                  >
                                    {codeLabel(entry.match_status)}
                                  </Badge>
                                  {entry.manual_override_fields.length > 0 ? (
                                    <Badge tone="brand">Manually overridden</Badge>
                                  ) : null}
                                </div>
                                {!isEditing ? (
                                  <Button
                                    type="button"
                                    size="sm"
                                    variant="ghost"
                                    onClick={() => {
                                      setEditingEntryId(entry.id);
                                      setOverrideCourtNumber(entry.court_number ?? "");
                                      setOverrideItemNumber(entry.item_number ?? "");
                                    }}
                                  >
                                    Override
                                  </Button>
                                ) : null}
                              </div>
                              {isEditing ? (
                                <div className="flex flex-wrap items-end gap-2 pt-1">
                                  <div className="w-28">
                                    <Label htmlFor={`ocl-ov-court-${entry.id}`} className="text-xs">
                                      Court no.
                                    </Label>
                                    <Input
                                      id={`ocl-ov-court-${entry.id}`}
                                      value={overrideCourtNumber}
                                      onChange={(e) => setOverrideCourtNumber(e.target.value)}
                                      className="h-8 text-xs"
                                    />
                                  </div>
                                  <div className="w-28">
                                    <Label htmlFor={`ocl-ov-item-${entry.id}`} className="text-xs">
                                      Item no.
                                    </Label>
                                    <Input
                                      id={`ocl-ov-item-${entry.id}`}
                                      value={overrideItemNumber}
                                      onChange={(e) => setOverrideItemNumber(e.target.value)}
                                      className="h-8 text-xs"
                                    />
                                  </div>
                                  <Button
                                    type="button"
                                    size="sm"
                                    disabled={overrideMutation.isPending}
                                    onClick={() =>
                                      overrideMutation.mutate({
                                        entryId: entry.id,
                                        court: overrideCourtNumber,
                                        item: overrideItemNumber,
                                      })
                                    }
                                  >
                                    Save override
                                  </Button>
                                  <Button
                                    type="button"
                                    size="sm"
                                    variant="ghost"
                                    onClick={() => setEditingEntryId(null)}
                                  >
                                    Cancel
                                  </Button>
                                </div>
                              ) : null}
                            </li>
                          );
                        })}
                      </ul>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      </DialogContent>
    </Dialog>
  );
}
