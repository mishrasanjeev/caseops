"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  CheckCircle2,
  RotateCcw,
  ServerCog,
  ShieldAlert,
  XCircle,
} from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/Card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/Dialog";
import { EmptyState } from "@/components/ui/EmptyState";
import { PageHeader } from "@/components/ui/PageHeader";
import { QueryErrorState } from "@/components/ui/QueryErrorState";
import { Skeleton } from "@/components/ui/Skeleton";
import { Textarea } from "@/components/ui/Textarea";
import { apiErrorMessage } from "@/lib/api/config";
import {
  fetchProviderReadiness,
  ignoreProviderOperation,
  listProviderOperations,
  markProviderOperationResolved,
  previewProviderOperationReplay,
  replayProviderOperation,
  resolveCaseTrackingProviderIncident,
} from "@/lib/api/endpoints";
import type {
  ProviderOperationRecord,
  ProviderReadinessRecord,
} from "@/lib/api/schemas";
import { useCapability } from "@/lib/capabilities";
import { codeLabel } from "@/lib/display-labels";

function toneForStatus(status: string): "success" | "warning" | "neutral" | "brand" {
  if (status === "synced" || status === "delivered" || status === "ready") {
    return "success";
  }
  if (
    status === "failed" ||
    status === "dead_letter" ||
    status === "blocked" ||
    status.startsWith("blocked")
  ) {
    return "warning";
  }
  if (status === "retry_scheduled" || status === "queued" || status === "pending") {
    return "brand";
  }
  return "neutral";
}

function formatWhen(value: string | null): string {
  if (!value) return "None";
  try {
    return new Date(value).toLocaleString(undefined, {
      day: "2-digit",
      month: "short",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return value;
  }
}

type PendingAction = {
  action: "replay" | "ignore" | "mark_resolved";
  operation: ProviderOperationRecord;
};

function actionLabel(action: PendingAction["action"]): string {
  if (action === "mark_resolved") return "Mark resolved";
  return action[0].toUpperCase() + action.slice(1);
}

export default function ProviderOperationsPage() {
  const canAdmin = useCapability("workspace:admin");
  const queryClient = useQueryClient();
  const [pendingAction, setPendingAction] = useState<PendingAction | null>(null);
  const [actionReason, setActionReason] = useState("");
  const [incidentPrevention, setIncidentPrevention] = useState("");
  const [incidentCanaryEvidence, setIncidentCanaryEvidence] = useState("");
  // "all" includes resolved and ignored history; "open" lists only operations
  // that still need action, so handling one makes room for the next.
  const [view, setView] = useState<"all" | "open">("all");
  const operationsQuery = useQuery({
    queryKey: ["admin", "provider-operations", "jobs", view],
    queryFn: () => listProviderOperations({ includeResolved: view === "all", limit: 100 }),
    enabled: canAdmin,
  });
  const readinessQuery = useQuery({
    queryKey: ["admin", "provider-operations", "readiness"],
    queryFn: fetchProviderReadiness,
    enabled: canAdmin,
  });

  const refreshJobs = async () => {
    await queryClient.invalidateQueries({
      queryKey: ["admin", "provider-operations", "jobs"],
    });
  };
  const previewMutation = useMutation({
    mutationFn: previewProviderOperationReplay,
    onError: (error) =>
      toast.error(apiErrorMessage(error, "Could not preview provider replay.")),
  });
  const closeActionDialog = () => {
    setPendingAction(null);
    setActionReason("");
    setIncidentPrevention("");
    setIncidentCanaryEvidence("");
    previewMutation.reset();
  };
  const replayMutation = useMutation({
    mutationFn: replayProviderOperation,
    onSuccess: async (result) => {
      toast.success(result.message);
      closeActionDialog();
      await refreshJobs();
    },
    onError: (error) =>
      toast.error(apiErrorMessage(error, "Could not replay provider operation.")),
  });
  const ignoreMutation = useMutation({
    mutationFn: ignoreProviderOperation,
    onSuccess: async (result) => {
      toast.success(result.message);
      closeActionDialog();
      await refreshJobs();
    },
    onError: (error) =>
      toast.error(apiErrorMessage(error, "Could not ignore provider operation.")),
  });
  const resolveMutation = useMutation({
    mutationFn: markProviderOperationResolved,
    onSuccess: async (result) => {
      toast.success(result.message);
      closeActionDialog();
      await refreshJobs();
    },
    onError: (error) =>
      toast.error(apiErrorMessage(error, "Could not resolve provider operation.")),
  });
  const trackingResolveMutation = useMutation({
    mutationFn: resolveCaseTrackingProviderIncident,
    onSuccess: async (result) => {
      toast.success(result.message);
      closeActionDialog();
      await refreshJobs();
    },
    onError: (error) =>
      toast.error(apiErrorMessage(error, "Could not close tracked-case incident.")),
  });
  const actionBusy =
    previewMutation.isPending ||
    replayMutation.isPending ||
    ignoreMutation.isPending ||
    resolveMutation.isPending;
  const anyActionBusy = actionBusy || trackingResolveMutation.isPending;
  const openActionDialog = (
    action: PendingAction["action"],
    operation: ProviderOperationRecord,
  ) => {
    setPendingAction({ action, operation });
    setActionReason("");
    setIncidentPrevention("");
    setIncidentCanaryEvidence("");
    previewMutation.reset();
    if (action === "replay") {
      previewMutation.mutate({ operationIds: [operation.id] });
    }
  };
  const submitAction = () => {
    if (!pendingAction) return;
    const reason = actionReason.trim();
    if (reason.length < 8) return;
    const input = { operationId: pendingAction.operation.id, reason };
    if (pendingAction.action === "replay") {
      const previewToken = previewMutation.data?.preview_token;
      if (!previewToken) return;
      replayMutation.mutate({ ...input, previewToken });
    } else if (pendingAction.action === "ignore") {
      ignoreMutation.mutate(input);
    } else {
      if (pendingAction.operation.job_kind === "case_tracking_record") {
        trackingResolveMutation.mutate({
          operationId: input.operationId,
          rootCause: reason,
          prevention: incidentPrevention.trim(),
          canaryEvidence: incidentCanaryEvidence.trim(),
        });
      } else {
        resolveMutation.mutate(input);
      }
    }
  };

  if (!canAdmin) {
    return (
      <EmptyState
        icon={ServerCog}
        title="Workspace admin required"
        description="Provider operations are limited to workspace owners and admins."
      />
    );
  }

  const operations = operationsQuery.data?.operations ?? [];

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        eyebrow="Admin - Provider operations"
        title="Provider operations"
        description="Retry, dead-letter, and readiness status for tenant-scoped provider automation."
      />

      <section className="grid gap-3 md:grid-cols-4">
        <Kpi label="Open" value={operationsQuery.data?.open_count ?? 0} />
        <Kpi label="Replayable" value={operationsQuery.data?.replayable_count ?? 0} />
        <Kpi label="Ignored" value={operationsQuery.data?.ignored_count ?? 0} />
        <Kpi label="Resolved" value={operationsQuery.data?.resolved_count ?? 0} />
      </section>
      <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Operations shown">
        <Button
          type="button"
          size="sm"
          variant={view === "all" ? "selected" : "outline"}
          aria-pressed={view === "all"}
          onClick={() => setView("all")}
        >
          All operations
        </Button>
        <Button
          type="button"
          size="sm"
          variant={view === "open" ? "selected" : "outline"}
          aria-pressed={view === "open"}
          onClick={() => setView("open")}
        >
          Needs action only
        </Button>
      </div>
      {operationsQuery.data?.has_more ? (
        <p role="status" className="text-sm text-[var(--color-mute)]" data-testid="provider-operations-cap">
          {view === "all" ? (
            <>
              These counts and the list cover the {operationsQuery.data.returned_count} most recently updated
              operations, including resolved and ignored ones; older operations are not listed here. Choose
              Needs action only to list the operations that still need action.
            </>
          ) : (
            <>
              These counts and the list cover the {operationsQuery.data.returned_count} most recently updated
              operations that need action; more exist. Resolving or ignoring a listed operation removes it from
              this view and brings the next one in.
            </>
          )}
        </p>
      ) : null}

      <Card>
        <CardHeader>
          <CardTitle as="h2">Readiness gates</CardTitle>
        </CardHeader>
        <CardContent>
          {readinessQuery.isPending ? (
            <Skeleton className="h-28 w-full" />
          ) : readinessQuery.isError ? (
            <QueryErrorState
              title="Could not load provider readiness"
              error={readinessQuery.error}
              onRetry={readinessQuery.refetch}
            />
          ) : (
            <div className="grid gap-3 lg:grid-cols-3">
              {readinessQuery.data.providers.map((provider) => (
                <ReadinessTile key={provider.provider} provider={provider} />
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle as="h2">Failed and blocked jobs</CardTitle>
        </CardHeader>
        <CardContent>
          {operationsQuery.isPending ? (
            <div className="flex flex-col gap-2">
              <Skeleton className="h-16 w-full" />
              <Skeleton className="h-16 w-full" />
            </div>
          ) : operationsQuery.isError ? (
            <QueryErrorState
              title="Could not load provider operations"
              error={operationsQuery.error}
              onRetry={operationsQuery.refetch}
            />
          ) : operations.length === 0 ? (
            <EmptyState
              icon={ShieldAlert}
              title="No provider operations need attention"
              description="Failed, blocked, or dead-letter provider jobs will appear here."
            />
          ) : (
            <ul className="divide-y divide-[var(--color-line)]">
              {operations.map((operation) => (
                <OperationRow
                  key={operation.id}
                  operation={operation}
                  busy={anyActionBusy}
                  onReplay={() => openActionDialog("replay", operation)}
                  onIgnore={() => openActionDialog("ignore", operation)}
                  onResolve={() => openActionDialog("mark_resolved", operation)}
                />
              ))}
            </ul>
          )}
        </CardContent>
      </Card>

      <Dialog
        open={pendingAction !== null}
        onOpenChange={(open) => {
          if (!open && !anyActionBusy) closeActionDialog();
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {pendingAction ? `${actionLabel(pendingAction.action)} provider operation` : ""}
            </DialogTitle>
            <DialogDescription>
              This action writes an audit event and applies only to the selected
              tenant-scoped provider job.
            </DialogDescription>
          </DialogHeader>
          <div className="flex flex-col gap-2">
            {pendingAction?.action === "replay" ? (
              <div
                className="rounded-md border border-[var(--color-line)] bg-[var(--color-bg-2)] p-3 text-sm"
                data-testid="provider-operation-replay-preview"
              >
                {previewMutation.isPending ? (
                  <span>Calculating bounded replay scope and provider cost...</span>
                ) : previewMutation.isError ? (
                  <span className="text-[var(--color-warn-700,#a55400)]">
                    Replay preview is unavailable. Close and retry after refreshing.
                  </span>
                ) : previewMutation.data ? (
                  <div className="flex flex-col gap-1">
                    <span className="font-medium text-[var(--color-ink)]">
                      Scope: {previewMutation.data.operation_count} operation
                    </span>
                    <span className="text-[var(--color-mute)]">
                      Estimated provider cost: {previewMutation.data.currency}{" "}
                      {(previewMutation.data.estimated_total_cost_minor / 100).toFixed(2)}
                    </span>
                    {previewMutation.data.warnings.map((warning) => (
                      <span key={warning} className="text-xs text-[var(--color-mute)]">
                        {warning}
                      </span>
                    ))}
                  </div>
                ) : null}
              </div>
            ) : null}
            <label
              htmlFor="provider-operation-reason"
              className="text-sm font-medium text-[var(--color-ink)]"
            >
              Reason
            </label>
            <Textarea
              id="provider-operation-reason"
              value={actionReason}
              onChange={(event) => setActionReason(event.target.value)}
              disabled={anyActionBusy}
              maxLength={500}
              placeholder="Record the operator reason for audit."
            />
            <div className="text-xs text-[var(--color-mute)]">
              {actionReason.trim().length}/500
            </div>
            {pendingAction?.action === "mark_resolved" &&
            pendingAction.operation.job_kind === "case_tracking_record" ? (
              <>
                <label htmlFor="provider-operation-prevention" className="text-sm font-medium">
                  Prevention
                </label>
                <Textarea
                  id="provider-operation-prevention"
                  value={incidentPrevention}
                  onChange={(event) => setIncidentPrevention(event.target.value)}
                  disabled={anyActionBusy}
                  maxLength={1000}
                  placeholder="Record the durable prevention or monitoring change."
                />
                <label htmlFor="provider-operation-canary" className="text-sm font-medium">
                  Canary evidence
                </label>
                <Textarea
                  id="provider-operation-canary"
                  value={incidentCanaryEvidence}
                  onChange={(event) => setIncidentCanaryEvidence(event.target.value)}
                  disabled={anyActionBusy}
                  maxLength={1000}
                  placeholder="Reference the successful replay/canary and monitoring result."
                />
              </>
            ) : null}
          </div>
          <DialogFooter>
            <Button
              type="button"
              variant="ghost"
              onClick={closeActionDialog}
              disabled={anyActionBusy}
            >
              Cancel
            </Button>
            <Button
              type="button"
              onClick={submitAction}
              disabled={
                anyActionBusy ||
                actionReason.trim().length < 8 ||
                (pendingAction?.action === "mark_resolved" &&
                  pendingAction.operation.job_kind === "case_tracking_record" &&
                  (incidentPrevention.trim().length < 8 ||
                    incidentCanaryEvidence.trim().length < 8)) ||
                (pendingAction?.action === "replay" && !previewMutation.data)
              }
              data-testid="provider-operation-confirm-action"
            >
              {pendingAction ? actionLabel(pendingAction.action) : "Confirm"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function Kpi({ label, value }: { label: string; value: number }) {
  return (
    <div className="rounded-md border border-[var(--color-line)] bg-white px-3 py-2">
      <div className="text-xs text-[var(--color-mute)]">{label}</div>
      <div className="mt-1 text-xl font-semibold tabular-nums text-[var(--color-ink)]">
        {value}
      </div>
    </div>
  );
}

function ReadinessTile({ provider }: { provider: ProviderReadinessRecord }) {
  const missing = [
    ...provider.missing_config_names,
    ...provider.missing_approval_keys,
  ];
  return (
    <div
      className="rounded-md border border-[var(--color-line)] bg-white p-3"
      data-testid={`readiness-${provider.provider}`}
    >
      <div className="flex items-start justify-between gap-3">
        <div>
          <div className="text-xs font-medium text-[var(--color-mute)]">
            {provider.adp_slice}
          </div>
          <h3 className="mt-1 text-sm font-semibold text-[var(--color-ink)]">
            {provider.display_name}
          </h3>
        </div>
        <Badge tone={toneForStatus(provider.state)}>
          {provider.state.replaceAll("_", " ")}
        </Badge>
      </div>
      <div className="mt-3 flex flex-wrap gap-1.5">
        <Badge tone={provider.enabled ? "success" : "neutral"}>
          {provider.enabled ? "enabled" : "disabled"}
        </Badge>
        <Badge tone={provider.external_calls_enabled ? "success" : "warning"}>
          {provider.external_calls_enabled ? "external calls on" : "external calls off"}
        </Badge>
        <Badge tone={provider.durable_workflow_available ? "success" : "neutral"}>
          {provider.durable_workflow_available ? "workflow ready" : "workflow gated"}
        </Badge>
      </div>
      {provider.adapter_contract ? (
        <div className="mt-3 text-xs text-[var(--color-mute)]">
          <div>
            {provider.adapter_contract.domain.replaceAll("_", " ")} · {" "}
            {provider.adapter_contract.adapter_status.replaceAll("_", " ")} · {" "}
            {provider.adapter_contract.implemented_capabilities.length}/
            {provider.adapter_contract.required_capabilities.length} capabilities
          </div>
          <div className="mt-1 break-words">
            Controls: {[
              provider.adapter_contract.support_matrix_path,
              provider.adapter_contract.health_path,
              provider.adapter_contract.operations_path,
            ].filter(Boolean).join(", ")}
          </div>
        </div>
      ) : null}
      {missing.length ? (
        <div className="mt-3 text-xs text-[var(--color-mute)]">
          Missing: {missing.slice(0, 4).join(", ")}
          {missing.length > 4 ? ` +${missing.length - 4}` : ""}
        </div>
      ) : null}
      <div className="mt-2 text-xs text-[var(--color-mute)]">
        {provider.retry_dead_letter}
      </div>
    </div>
  );
}

function OperationRow({
  operation,
  busy,
  onReplay,
  onIgnore,
  onResolve,
}: {
  operation: ProviderOperationRecord;
  busy: boolean;
  onReplay: () => void;
  onIgnore: () => void;
  onResolve: () => void;
}) {
  return (
    <li className="flex flex-col gap-3 py-3" data-testid={`provider-operation-${operation.id}`}>
      <div className="flex min-w-0 flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone={toneForStatus(operation.status)}>
              {operation.status.replaceAll("_", " ")}
            </Badge>
            <Badge tone={operation.operator_state === "open" ? "brand" : "neutral"}>
              {codeLabel(operation.operator_state)}
            </Badge>
            <Badge tone={operation.freshness_state === "fresh" ? "success" : "warning"}>
              {operation.freshness_state.replaceAll("_", " ")}
            </Badge>
            <Badge tone={operation.response_class === "success" ? "success" : "neutral"}>
              {operation.response_class.replaceAll("_", " ")}
            </Badge>
            <span className="text-sm font-medium text-[var(--color-ink)]">
              {operation.job_kind.replaceAll("_", " ")}
            </span>
          </div>
          <div className="mt-1 text-xs text-[var(--color-mute)]">
            {operation.provider}
            {operation.source_type ? ` - ${codeLabel(operation.source_type)}` : ""}
            {operation.source_ref ? ` - ${operation.source_ref}` : ""}
            {" - "}
            attempts {operation.attempts}/{operation.max_attempts}
            {" - "}
            next retry {formatWhen(operation.next_attempt_at)}
          </div>
          <div className="mt-1 text-xs text-[var(--color-mute)]">
            last attempted {formatWhen(operation.last_attempted_at)}
            {" - "}last good {formatWhen(operation.last_good_at)}
            {operation.records_affected === null
              ? ""
              : ` - records affected ${operation.records_affected}`}
            {operation.correlation_ref ? ` - correlation ${operation.correlation_ref}` : ""}
          </div>
          <div
            className="mt-1 text-xs text-[var(--color-mute)]"
            data-testid={`provider-operation-cost-${operation.id}`}
          >
            cost {operation.estimated_cost_currency} {(
              operation.estimated_cost_minor / 100
            ).toFixed(2)}
            {" - "}
            {operation.estimated_cost_basis.replaceAll("_", " ")}
          </div>
          {operation.error_redacted ? (
            <div className="mt-1 text-xs text-[var(--color-warn-700,#a55400)]">
              {operation.error_redacted}
            </div>
          ) : null}
        </div>
        <div className="flex w-full min-w-0 flex-wrap gap-2 sm:w-auto">
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={onReplay}
            disabled={busy || !operation.replay_available}
            data-testid={`provider-operation-replay-${operation.id}`}
          >
            <RotateCcw className="h-4 w-4" aria-hidden /> Replay
          </Button>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            onClick={onIgnore}
            disabled={busy || !operation.ignore_available}
            data-testid={`provider-operation-ignore-${operation.id}`}
          >
            <XCircle className="h-4 w-4" aria-hidden /> Ignore
          </Button>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            onClick={onResolve}
            disabled={busy || !operation.mark_resolved_available}
            data-testid={`provider-operation-resolve-${operation.id}`}
          >
            <CheckCircle2 className="h-4 w-4" aria-hidden /> Resolve
          </Button>
        </div>
      </div>
      {operation.notes.length ? (
        <div className="text-xs text-[var(--color-mute)]">
          {operation.notes.join(" ")}
        </div>
      ) : null}
    </li>
  );
}
