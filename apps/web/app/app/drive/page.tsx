"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { FileCheck2, HardDrive, Loader2, RefreshCw } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import {
  MatterName,
  MatterPicker,
  OPERATIONAL_MATTER_STATUSES,
} from "@/components/app/MatterPicker";
import { OAuthCallbackNotice } from "@/components/app/OAuthCallbackNotice";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/Card";
import { EmptyState } from "@/components/ui/EmptyState";
import { Label } from "@/components/ui/Label";
import { PageHeader } from "@/components/ui/PageHeader";
import { QueryErrorState } from "@/components/ui/QueryErrorState";
import { Skeleton } from "@/components/ui/Skeleton";
import {
  fetchGoogleDriveStatus,
  fetchDriveCandidates,
  reviewDriveCandidate,
  startGoogleDriveConnection,
  syncGoogleDriveCandidates,
} from "@/lib/api/endpoints";
import { apiErrorMessage } from "@/lib/api/config";
import type { DriveCandidateRecord, Matter } from "@/lib/api/schemas";

// The review validator (services/drive_sync.py) links or imports only into a
// Matter the reviewer can open and that can still take operational work.
function matterBlockedReason(matter: Matter): string | null {
  return OPERATIONAL_MATTER_STATUSES.has(matter.status)
    ? null
    : "closed Matters cannot take new documents";
}

const STATUS_OPTIONS: ReadonlyArray<{ value: string; label: string }> = [
  { value: "", label: "All statuses" },
  { value: "new", label: "New" },
  { value: "linked_metadata", label: "Linked" },
  { value: "content_import_requested", label: "Import requested" },
  { value: "content_imported", label: "Imported" },
  { value: "failed", label: "Failed" },
  { value: "ignored", label: "Ignored" },
];

function tone(status: string): "success" | "warning" | "neutral" | "brand" {
  if (status === "content_imported" || status === "linked_metadata") return "success";
  if (status === "failed" || status === "content_import_requested") return "warning";
  if (status === "ignored") return "neutral";
  return "brand";
}

function size(value: number | null | undefined) {
  if (!value) return "-";
  if (value < 1024) return `${value} B`;
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} KB`;
  return `${(value / (1024 * 1024)).toFixed(1)} MB`;
}

function CandidateRow({
  row,
  matterId,
  busy,
  onAction,
}: {
  row: DriveCandidateRecord;
  matterId: string;
  busy: boolean;
  onAction: (action: "link_metadata" | "import_file" | "ignore" | "retry") => void;
}) {
  const hasTarget = Boolean(matterId || row.linked_matter_id || row.suggested_matter_id);
  return (
    <div className="grid gap-3 border-b border-[var(--color-line)] px-4 py-3 last:border-b-0 lg:grid-cols-[1.5fr_1fr_auto]">
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-2">
          <span className="truncate text-sm font-semibold text-[var(--color-ink)]">
            {row.name}
          </span>
          <Badge tone={tone(row.status)}>{row.status.replaceAll("_", " ")}</Badge>
          <Badge tone="neutral">{row.provider.replaceAll("_", " ")}</Badge>
        </div>
        <div className="mt-1 text-xs text-[var(--color-mute)]">
          {row.mime_type ?? "file"} - {size(row.size_bytes)}
        </div>
        {row.folder_path ? (
          <div className="mt-1 truncate text-xs text-[var(--color-mute)]">
            {row.folder_path}
          </div>
        ) : null}
      </div>
      <div className="min-w-0 text-xs text-[var(--color-mute)]">
        {/* The list is filtered on the linked Matter, or the suggestion when
            nothing is linked, so only that Matter is resolved here. */}
        {row.linked_matter_id ? (
          <div>Linked: <MatterName matterId={row.linked_matter_id} /></div>
        ) : (
          <div>Suggested: <MatterName matterId={row.suggested_matter_id} fallback="none" /></div>
        )}
        {hasTarget ? null : (
          <div className="mt-1">Choose a Matter for Link and Import above to link or import this file.</div>
        )}
        {row.last_error_redacted ? (
          <div className="mt-1 text-amber-800">{row.last_error_redacted}</div>
        ) : null}
      </div>
      <div className="flex flex-wrap items-center gap-2 lg:justify-end">
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={busy || !hasTarget}
          onClick={() => onAction("link_metadata")}
        >
          Link
        </Button>
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={busy || !hasTarget}
          onClick={() => onAction("import_file")}
        >
          Import
        </Button>
        <Button
          type="button"
          size="sm"
          variant="ghost"
          disabled={busy}
          onClick={() => onAction(row.status === "failed" ? "retry" : "ignore")}
        >
          {row.status === "failed" ? "Retry" : "Ignore"}
        </Button>
      </div>
    </div>
  );
}

export default function DrivePage() {
  const queryClient = useQueryClient();
  const [status, setStatus] = useState("");
  const [matterId, setMatterId] = useState("");
  const [matterBlocked, setMatterBlocked] = useState<string | null>(null);
  const actionMatterId = matterBlocked ? "" : matterId;
  const query = useQuery({
    queryKey: ["drive-candidates", status],
    queryFn: () => fetchDriveCandidates({ status: status || undefined, limit: 75 }),
  });
  const connectionQuery = useQuery({
    queryKey: ["drive", "google", "status"],
    queryFn: fetchGoogleDriveStatus,
  });
  const connected = connectionQuery.data?.connections.some(
    (connection) => connection.status === "connected",
  ) ?? false;
  const needsReconnect = connectionQuery.data?.connections.some(
    (connection) => connection.status === "error",
  ) ?? false;
  const connectMutation = useMutation({
    mutationFn: startGoogleDriveConnection,
    onSuccess: (result) => {
      if (result.auth_url) {
        window.location.assign(result.auth_url);
        return;
      }
      toast.error(result.unavailable_reason ?? "Google Drive connection is unavailable.");
    },
    onError: (error) => toast.error(apiErrorMessage(error, "Could not connect Google Drive.")),
  });
  const rows = query.data?.candidates ?? [];
  const syncMutation = useMutation({
    mutationFn: () => syncGoogleDriveCandidates({ limit: 25 }),
    onSuccess: () => {
      toast.success("Drive metadata synced");
      queryClient.invalidateQueries({ queryKey: ["drive-candidates"] });
      queryClient.invalidateQueries({ queryKey: ["drive", "google", "status"] });
    },
    onError: (error) => {
      queryClient.invalidateQueries({ queryKey: ["drive", "google", "status"] });
      toast.error(apiErrorMessage(error, "Could not sync Drive metadata."));
    },
  });
  const reviewMutation = useMutation({
    mutationFn: (input: {
      candidateId: string;
      action: "link_metadata" | "import_file" | "ignore" | "retry";
    }) =>
      reviewDriveCandidate({
        candidateId: input.candidateId,
        action: input.action,
        matterId: actionMatterId || null,
      }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["drive-candidates"] }),
    onError: (error) => {
      queryClient.invalidateQueries({ queryKey: ["drive", "google", "status"] });
      toast.error(apiErrorMessage(error, "Could not review Drive file."));
    },
  });

  return (
    <div className="flex flex-col gap-6">
      <OAuthCallbackNotice area="drive" />
      <PageHeader
        eyebrow="Drive"
        title="Document review queue"
        description="Files from Google Drive, OneDrive and SharePoint waiting to be added to a matter."
        actions={
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              variant="outline"
              disabled={connectMutation.isPending || connectionQuery.isPending}
              onClick={() => connectMutation.mutate()}
            >
              {connected || needsReconnect ? "Reconnect Google Drive" : "Connect Google Drive"}
            </Button>
            <Button
              type="button"
              disabled={syncMutation.isPending || connectionQuery.isPending || !connected}
              onClick={() => syncMutation.mutate()}
            >
              {syncMutation.isPending ? (
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
              ) : (
                <RefreshCw className="h-4 w-4" aria-hidden />
              )}
              Sync Google Drive
            </Button>
          </div>
        }
      />

      {needsReconnect ? (
        <p role="status" className="text-sm text-amber-800">
          Google Drive authorization needs to be reconnected. Existing review items are retained.
        </p>
      ) : null}

      <Card>
        <CardContent className="grid gap-3 md:grid-cols-2">
          <div className="min-w-0">
            <Label htmlFor="drive-status">Status</Label>
            <select
              id="drive-status"
              className="mt-1 h-10 w-full min-w-0 rounded-md border border-[var(--color-line)] bg-white px-3 text-sm"
              value={status}
              onChange={(event) => setStatus(event.target.value)}
            >
              {STATUS_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>{option.label}</option>
              ))}
            </select>
          </div>
          <div className="min-w-0">
            <MatterPicker
              id="drive-matter"
              label="Matter for Link and Import"
              searchLabel="Search Matters for Link and Import"
              value={matterId}
              disabledReason={matterBlockedReason}
              error={matterBlocked ? `This Matter cannot be used: ${matterBlocked}.` : null}
              onChange={(next, matter) => {
                setMatterId(next);
                setMatterBlocked(matter ? matterBlockedReason(matter) : null);
              }}
            />
            <p className="mt-1 text-xs text-[var(--color-mute)]">
              Used for files without a suggested Matter. Files with a suggestion use their suggested Matter unless you choose one here.
            </p>
          </div>
        </CardContent>
      </Card>

      {query.isPending ? (
        <Card>
          <CardContent className="space-y-3">
            <Skeleton className="h-16 w-full" />
            <Skeleton className="h-16 w-full" />
          </CardContent>
        </Card>
      ) : query.isError ? (
        <QueryErrorState
          title="Could not load Drive candidates"
          error={query.error}
          onRetry={query.refetch}
        />
      ) : rows.length === 0 ? (
        <EmptyState icon={HardDrive} title="No file candidates" description="The queue is empty." />
      ) : (
        <Card>
          <CardHeader>
            <CardTitle as="h2">Files</CardTitle>
          </CardHeader>
          <CardContent className="p-0">
            {rows.map((row) => (
              <CandidateRow
                key={row.id}
                row={row}
                matterId={actionMatterId}
                busy={reviewMutation.isPending}
                onAction={(action) =>
                  reviewMutation.mutate({ candidateId: row.id, action })
                }
              />
            ))}
          </CardContent>
        </Card>
      )}

      <Card>
        <CardContent className="flex items-center gap-3 text-sm text-[var(--color-mute)]">
          <FileCheck2 className="h-4 w-4" aria-hidden />
          Imports use the existing document upload pipeline.
        </CardContent>
      </Card>
    </div>
  );
}
