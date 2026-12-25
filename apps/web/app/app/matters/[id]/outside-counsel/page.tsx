"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Banknote,
  CheckCircle2,
  ClipboardCheck,
  Download,
  FileText,
  MessageSquareWarning,
  Plus,
  Users,
  XCircle,
} from "lucide-react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useMemo, useState, type ReactNode } from "react";
import { toast } from "sonner";

import { CounselCurrencyTotals, formatCounselAmount as formatMoney, sumCounselAmounts } from "@/components/app/CounselCurrencyTotals";
import { OutsideCounselDirectorySearch } from "@/components/app/OutsideCounselDirectorySearch";
import { Badge } from "@/components/ui/Badge";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/Dialog";
import { EmptyState } from "@/components/ui/EmptyState";
import { Input } from "@/components/ui/Input";
import { Label } from "@/components/ui/Label";
import { QueryErrorState } from "@/components/ui/QueryErrorState";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/Select";
import { Skeleton } from "@/components/ui/Skeleton";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { Textarea } from "@/components/ui/Textarea";
import { apiErrorMessage } from "@/lib/api/config";
import {
  createOutsideCounselAssignment,
  createOutsideCounselSpendRecord,
  fetchOutsideCounselWorkspace,
  setMatterOcCrossVisibility,
} from "@/lib/api/endpoints";
import {
  cancelFirmOcTask,
  downloadFirmOcTaskFile,
  fetchFirmMatterOcSubmissions,
  fetchFirmMatterOcTasks,
  reviewFirmOcTask,
  type OutsideCounselTask,
} from "@/lib/api/outside-counsel-workflow";
import { useCapability } from "@/lib/capabilities";
import { formatLegalDate, formatLegalDateTime } from "@/lib/dates";
import { codeLabel } from "@/lib/display-labels";
import {
  ipIdentifierError,
  isoCurrencyCodeError,
  meaningfulTextError,
  validCalendarDateError,
} from "@/lib/field-validation";
import { useMatterWorkspace } from "@/lib/use-matter-workspace";

/**
 * Per-matter Outside Counsel view (Hari-II-BUG-019 Codex fix
 * 2026-04-21). Disambiguates from the Hari III sheet's BUG-019
 * (drafting 503) — always use the sheet prefix when referencing.
 *
 * Previous versions redirected to the workspace list, which Codex
 * (correctly) demoted to "Partial" — the redirect is a band-aid, not
 * a feature. This page fetches the workspace-wide counsel data and
 * filters to the current matter: shows each counsel assigned to
 * this matter with role / budget / spend, and exposes an Assign-counsel
 * action.
 */
export default function PerMatterOutsideCounselPage() {
  const params = useParams<{ id: string }>();
  const matterId = params.id;
  const canManage = useCapability("outside_counsel:manage");
  const { data: matterData } = useMatterWorkspace(matterId);
  const workspaceQuery = useQuery({
    queryKey: ["outside-counsel", "workspace"],
    queryFn: () => fetchOutsideCounselWorkspace(),
  });

  const matterAssignments = useMemo(
    () =>
      (workspaceQuery.data?.assignments ?? []).filter(
        (a) => a.matter_id === matterId,
      ),
    [workspaceQuery.data, matterId],
  );
  const matterSpend = useMemo(
    () =>
      (workspaceQuery.data?.spend_records ?? []).filter(
        (s) => s.matter_id === matterId,
      ),
    [workspaceQuery.data, matterId],
  );
  const matterSummary = useMemo(
    () =>
      (workspaceQuery.data?.matter_summaries ?? []).find(
        (summary) => summary.matter_id === matterId,
      ),
    [workspaceQuery.data, matterId],
  );
  const currency =
    matterSummary?.currency ?? matterAssignments[0]?.currency ?? matterSpend[0]?.currency ?? "INR";
  const hasMultipleCurrencies = matterSummary?.multi_currency ?? false;

  const totalBudget = matterAssignments.reduce(
    (acc, a) => acc + (a.budget_amount_minor ?? 0),
    0,
  );
  const totalSpend = matterSpend.reduce((acc, s) => acc + s.amount_minor, 0);
  const totalPaid =
    matterSummary?.total_paid_minor ??
    matterSpend.reduce((acc, s) => acc + (s.paid_amount_minor ?? 0), 0);
  const totalPending =
    matterSummary?.total_pending_minor ??
    matterSpend.reduce(
      (acc, s) => acc + (s.pending_amount_minor ?? s.amount_minor),
      0,
    );

  return (
    <div className="flex flex-col gap-6">
      <header className="flex flex-wrap items-start justify-between gap-4 border-b border-[var(--color-line)] pb-4">
        <div className="min-w-0">
          <div className="text-xs font-medium text-[var(--color-mute)]">
            Matter · Outside counsel
          </div>
          <h2 className="mt-1 text-lg font-semibold text-[var(--color-ink)]">
            {matterData?.matter.title
              ? `${matterData.matter.title} — Outside counsel`
              : "Outside counsel on this matter"}
          </h2>
          <p className="mt-1 text-sm text-[var(--color-mute)]">
            Counsel engaged on this matter. Add or remove assignments; budgets and spend track against the matter.
          </p>
        </div>
        {canManage ? (
          <div className="flex flex-wrap items-center gap-2">
            <OutsideCounselDirectorySearch
              matterId={matterId}
              canManage={canManage}
              triggerLabel="Find external counsel"
            />
            <AssignCounselDialog
              matterId={matterId}
              availableCounsel={workspaceQuery.data?.profiles ?? []}
            />
            {matterAssignments.length > 0 ? (
              <LogSpendDialog
                matterId={matterId}
                assignments={matterAssignments}
              />
            ) : null}
          </div>
        ) : (
          <div className="flex flex-wrap items-center gap-3">
            <OutsideCounselDirectorySearch
              matterId={matterId}
              canManage={false}
              triggerLabel="Find external counsel"
            />
            <Link
              className="text-xs text-[var(--color-brand-700)] underline-offset-4 hover:underline"
              href="/app/outside-counsel"
            >
              Open panel →
            </Link>
          </div>
        )}
      </header>

      <section className="grid gap-3 sm:grid-cols-2 md:grid-cols-5">
        <KpiCard
          icon={Users}
          label="Counsel assigned"
          value={String(matterAssignments.length)}
        />
        <KpiCard
          icon={Banknote}
          label="Fee agreed"
          value={hasMultipleCurrencies ? (
            <CounselCurrencyTotals rows={matterAssignments} renderAmount={(group, code) => (
              formatMoney(sumCounselAmounts(group, (row) => row.budget_amount_minor), code)
            )} />
          ) : formatMoney(totalBudget, currency)}
        />
        <KpiCard
          icon={Banknote}
          label="Recorded spend"
          value={hasMultipleCurrencies ? (
            <CounselCurrencyTotals rows={matterSpend} renderAmount={(group, code) => (
              formatMoney(sumCounselAmounts(group, (row) => row.amount_minor), code)
            )} />
          ) : formatMoney(totalSpend, currency)}
        />
        <KpiCard
          icon={Banknote}
          label="Paid"
          value={hasMultipleCurrencies ? (
            sumCounselAmounts(matterSpend, (row) => row.paid_amount_minor) === totalPaid ? (
              <CounselCurrencyTotals rows={matterSpend} renderAmount={(group, code) => (
                formatMoney(sumCounselAmounts(group, (row) => row.paid_amount_minor), code)
              )} />
            ) : "Unavailable"
          ) : formatMoney(totalPaid, currency)}
        />
        <KpiCard
          icon={Banknote}
          label="Pending"
          value={hasMultipleCurrencies ? (
            sumCounselAmounts(matterSpend, (row) => row.pending_amount_minor) === totalPending ? (
              <CounselCurrencyTotals rows={matterSpend} renderAmount={(group, code) => (
                formatMoney(sumCounselAmounts(group, (row) => row.pending_amount_minor), code)
              )} />
            ) : "Unavailable"
          ) : formatMoney(totalPending, currency)}
        />
      </section>
      {hasMultipleCurrencies ? (
        <p className="rounded-md border border-[var(--color-line)] bg-[var(--color-bg)] px-3 py-2 text-xs text-[var(--color-ink-2)]">
          Recorded amounts are grouped by currency.
        </p>
      ) : null}

      <CrossVisibilityCard
        matterId={matterId}
        canManage={canManage && matterData?.matter.status !== "disposed"}
        expectedUpdatedAt={matterData?.matter.updated_at ?? null}
        currentValue={
          matterData?.matter.oc_cross_visibility_enabled ?? false
        }
      />

      <Card>
        <CardHeader>
          <CardTitle as="h2" className="text-base">
            Assignments
          </CardTitle>
          <CardDescription>
            Counsel engaged on <span className="tabular-nums">{matterData?.matter.matter_code ?? "this matter"}</span>.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {workspaceQuery.isPending ? (
            <div className="flex flex-col gap-2">
              <Skeleton className="h-10 w-full" />
              <Skeleton className="h-10 w-full" />
            </div>
          ) : workspaceQuery.isError ? (
            <QueryErrorState
              title="Could not load outside counsel"
              error={workspaceQuery.error}
              onRetry={workspaceQuery.refetch}
            />
          ) : matterAssignments.length === 0 ? (
            <EmptyState
              icon={Users}
              title="No counsel assigned to this matter yet"
              description={
                canManage
                  ? "Add a counsel from your panel to track engagement + spend against this matter."
                  : "A partner on your team can assign counsel from the panel."
              }
              action={
                canManage ? (
                  <AssignCounselDialog
                    matterId={matterId}
                    availableCounsel={workspaceQuery.data?.profiles ?? []}
                  />
                ) : undefined
              }
            />
          ) : (
            <ul className="flex flex-col gap-2">
              {matterAssignments.map((a) => (
                <li
                  key={a.id}
                  className="flex flex-col gap-1 rounded-lg border border-[var(--color-line)] bg-white px-3 py-2"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0 flex-1">
                      <div className="text-sm font-semibold text-[var(--color-ink)]">
                        {a.counsel_name}
                      </div>
                      {a.role_summary ? (
                        <div className="text-xs text-[var(--color-mute)]">
                          {a.role_summary}
                        </div>
                      ) : null}
                    </div>
                    <StatusBadge status={a.status} />
                  </div>
                  <div className="flex items-center justify-between text-xs text-[var(--color-mute)]">
                    <span>
                      Fee agreed:{" "}
                      {(a.fee_agreed_minor ?? a.budget_amount_minor) != null
                        ? formatMoney(
                            a.fee_agreed_minor ?? a.budget_amount_minor ?? 0,
                            a.currency,
                          )
                        : "—"}
                    </span>
                    <span>
                      Assigned by {a.assigned_by_name ?? "—"}
                    </span>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>

      {matterSpend.length > 0 ? (
        <Card>
          <CardHeader>
            <CardTitle as="h2" className="text-base">
              Spend records
            </CardTitle>
            <CardDescription>
              Line-item costs billed to this matter by outside counsel.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <ul className="flex flex-col gap-2">
              {matterSpend.map((s) => (
                <li
                  key={s.id}
                  className="flex items-start justify-between gap-3 rounded-lg border border-[var(--color-line)] bg-white px-3 py-2"
                >
                  <div className="min-w-0 flex-1">
                    <div className="text-sm font-medium text-[var(--color-ink)]">
                      {s.description}
                    </div>
                    <div className="text-xs text-[var(--color-mute)]">
                      {s.counsel_name}
                      {s.stage_label ? ` · ${s.stage_label}` : ""}
                      {s.invoice_reference ? ` · invoice ${s.invoice_reference}` : ""}
                    </div>
                    <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-[var(--color-mute)]">
                      <StatusBadge
                        status={
                          s.payment_tracking_status ??
                          s.payment_status ??
                          s.status
                        }
                      />
                      <span>Paid {formatMoney(s.paid_amount_minor ?? 0, s.currency)}</span>
                      <span>
                        Pending{" "}
                        {formatMoney(
                          s.pending_amount_minor ?? s.amount_minor,
                          s.currency,
                        )}
                      </span>
                    </div>
                  </div>
                  <div className="text-right text-sm font-semibold tabular text-[var(--color-ink)]">
                    {formatMoney(s.amount_minor, s.currency)}
                  </div>
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      ) : null}

      <FirmMatterOcTasksCard matterId={matterId} canManage={canManage} />
      <FirmMatterOcSubmissionsCard matterId={matterId} />
    </div>
  );
}


function FirmMatterOcTasksCard({
  matterId,
  canManage,
}: {
  matterId: string;
  canManage: boolean;
}) {
  const queryClient = useQueryClient();
  const [changesTask, setChangesTask] = useState<OutsideCounselTask | null>(null);
  const [changesComment, setChangesComment] = useState("");
  const [rejectingTask, setRejectingTask] = useState<OutsideCounselTask | null>(null);
  const [rejectComment, setRejectComment] = useState("");
  const [cancellingTask, setCancellingTask] = useState<OutsideCounselTask | null>(null);
  const [cancelReason, setCancelReason] = useState("");

  const tasksQuery = useQuery({
    queryKey: ["outside-counsel", "matter", matterId, "tasks"],
    queryFn: () => fetchFirmMatterOcTasks(matterId),
    enabled: Boolean(matterId),
    retry: 0,
  });

  const invalidateAll = async () => {
    await queryClient.invalidateQueries({ queryKey: ["outside-counsel"] });
  };

  const reviewMutation = useMutation({
    mutationFn: (input: {
      taskId: string;
      decision: "approve" | "request_changes" | "reject";
      comment?: string | null;
    }) => reviewFirmOcTask({ matterId, ...input }),
    onSuccess: async (_res, vars) => {
      await invalidateAll();
      setChangesTask(null);
      setChangesComment("");
      setRejectComment("");
      const message =
        vars.decision === "approve"
          ? "Submission approved and task marked Completed."
          : vars.decision === "request_changes"
            ? "Changes requested. Outside counsel has been notified."
            : "Submission rejected and decision recorded.";
      toast.success(message);
    },
    onError: (err) => {
      toast.error(apiErrorMessage(err, "Could not record review decision."));
    },
  });

  const cancelMutation = useMutation({
    mutationFn: ({ taskId, reason }: { taskId: string; reason: string }) =>
      cancelFirmOcTask({ matterId, taskId, reason }),
    onSuccess: async () => {
      setCancelReason("");
      await invalidateAll();
      toast.success("Task cancelled while preserving history.");
    },
    onError: (err) => {
      toast.error(apiErrorMessage(err, "Could not cancel task."));
    },
  });

  const tasks = tasksQuery.data?.tasks ?? [];
  if (tasksQuery.isError || (!tasksQuery.isPending && tasks.length === 0)) return null;

  return (
    <Card data-testid="matter-oc-tasks-card">
      <CardHeader>
        <CardTitle as="h2" className="flex items-center gap-2 text-base">
          <ClipboardCheck className="h-4 w-4" aria-hidden /> Assigned tasks &amp; review ({tasks.length})
        </CardTitle>
        <CardDescription>
          Review submitted outside-counsel deliverables. Approving updates the same Matter
          Document record in place without duplicates.
        </CardDescription>
      </CardHeader>
      <CardContent>
        {tasksQuery.isPending ? (
          <Skeleton className="h-20 w-full" />
        ) : (
          <ul className="flex flex-col gap-3">
            {tasks.map((task) => (
              <li
                key={task.id}
                className="flex flex-col gap-2 rounded-lg border border-[var(--color-line)] bg-white p-3"
                data-testid={`firm-oc-task-${task.id}`}
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-semibold text-[var(--color-ink)]">
                        {task.title}
                      </span>
                      <Badge
                        tone={task.priority === "urgent" ? "warning" : "neutral"}
                        className={
                          task.priority === "urgent"
                            ? "border-[var(--color-line)] text-[var(--color-danger-700)]"
                            : undefined
                        }
                      >
                        {codeLabel(task.priority)}
                      </Badge>
                      {task.is_overdue ? (
                        <Badge tone="warning" className="border-[var(--color-line)] text-[var(--color-danger-700)]">
                          Overdue
                        </Badge>
                      ) : null}
                    </div>
                    <div className="mt-0.5 text-xs text-[var(--color-mute)]">
                      Counsel: {task.counsel_name ?? task.portal_user_name ?? "Outside Counsel"}
                      {task.due_on ? ` · Due ${formatLegalDate(task.due_on)}` : ""}
                      {task.submitted_at
                        ? ` · Submitted ${formatLegalDateTime(task.submitted_at)} (v${task.submission_version})`
                        : ""}
                    </div>
                  </div>
                  <Badge
                    tone={
                      task.status === "completed"
                        ? "success"
                        : task.status === "submitted_for_review"
                          ? "brand"
                          : "neutral"
                    }
                    data-testid={`firm-oc-task-status-${task.id}`}
                  >
                    {task.firm_status_label}
                  </Badge>
                </div>

                {task.completion_note ? (
                  <p className="rounded-md bg-[var(--color-bg)] px-2.5 py-1.5 text-xs text-[var(--color-ink-2)]">
                    <span className="font-medium">Counsel update:</span> {task.completion_note}
                  </p>
                ) : null}

                {task.review_comment ? (
                  <p className="text-xs text-[var(--color-mute)]">
                    <span className="font-medium">Last review comment:</span> {task.review_comment}
                  </p>
                ) : null}

                {task.files.length > 0 ? (
                  <ul className="flex flex-col gap-1.5">
                    {task.files.map((f) => (
                      <li
                        key={f.id}
                        className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-[var(--color-line)] bg-[var(--color-bg)] px-2.5 py-1.5 text-xs"
                      >
                        <div>
                          <span className="font-medium text-[var(--color-ink)]">
                            {f.original_filename}
                          </span>{" "}
                          <span className="text-[var(--color-mute)]">
                            · v{f.submission_version} · {codeLabel(f.review_status)}
                          </span>
                        </div>
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          onClick={() =>
                            void downloadFirmOcTaskFile({
                              matterId,
                              taskId: task.id,
                              fileId: f.id,
                              fallbackFilename: f.original_filename,
                            })
                          }
                          data-testid={`firm-oc-file-download-${f.id}`}
                        >
                          <Download className="h-3.5 w-3.5" aria-hidden /> Download
                        </Button>
                      </li>
                    ))}
                  </ul>
                ) : null}

                {canManage ? (
                  <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
                    {task.status === "submitted_for_review" ? (
                      <>
                        <Button
                          type="button"
                          size="sm"
                          disabled={reviewMutation.isPending}
                          onClick={() =>
                            reviewMutation.mutate({ taskId: task.id, decision: "approve" })
                          }
                          data-testid={`firm-oc-task-approve-${task.id}`}
                        >
                          <CheckCircle2 className="h-3.5 w-3.5" aria-hidden /> Approve
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          disabled={reviewMutation.isPending}
                          onClick={() => {
                            setChangesTask(task);
                            setChangesComment("");
                          }}
                          data-testid={`firm-oc-task-changes-${task.id}`}
                        >
                          <MessageSquareWarning className="h-3.5 w-3.5" aria-hidden /> Request changes
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          disabled={reviewMutation.isPending}
                          onClick={() => {
                            setRejectingTask(task);
                            setRejectComment("");
                          }}
                          data-testid={`firm-oc-task-reject-${task.id}`}
                        >
                          <XCircle className="h-3.5 w-3.5" aria-hidden /> Reject
                        </Button>
                      </>
                    ) : null}
                    {task.status !== "completed" && task.status !== "cancelled" ? (
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        onClick={() => {
                          setCancellingTask(task);
                          setCancelReason("");
                        }}
                        data-testid={`firm-oc-task-cancel-${task.id}`}
                      >
                        Cancel task
                      </Button>
                    ) : null}
                  </div>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </CardContent>

      <Dialog open={changesTask !== null} onOpenChange={(open) => !open && setChangesTask(null)}>
        <DialogContent className="sm:max-w-md" data-testid="firm-oc-request-changes-dialog">
          <DialogHeader>
            <DialogTitle>Request changes on &quot;{changesTask?.title}&quot;</DialogTitle>
            <DialogDescription>
              Explain what outside counsel should revise. Earlier submitted files remain preserved
              in version history.
            </DialogDescription>
          </DialogHeader>
          {(() => {
            const changesError = changesComment.trim()
              ? meaningfulTextError(changesComment, "Review comments", {
                  required: true,
                  minLength: 3,
                  maxLength: 2000,
                  allowMultiline: true,
                })
              : null;
            const changesInvalid = Boolean(
              meaningfulTextError(changesComment, "Review comments", {
                required: true,
                minLength: 3,
                maxLength: 2000,
                allowMultiline: true,
              }),
            );
            return (
              <>
                <div className="flex flex-col gap-2">
                  <Label htmlFor="firm-oc-changes-comment">Review comments</Label>
                  <Textarea
                    id="firm-oc-changes-comment"
                    rows={3}
                    value={changesComment}
                    aria-invalid={Boolean(changesError) || undefined}
                    aria-describedby={changesError ? "firm-oc-changes-comment-error" : undefined}
                    onChange={(e) => setChangesComment(e.target.value)}
                    placeholder="Specify required changes…"
                    data-testid="firm-oc-changes-comment-input"
                  />
                  {changesError ? (
                    <p
                      id="firm-oc-changes-comment-error"
                      role="alert"
                      className="text-xs text-[var(--color-danger-500)]"
                    >
                      {changesError}
                    </p>
                  ) : null}
                </div>
                <DialogFooter>
                  <Button type="button" variant="ghost" onClick={() => setChangesTask(null)}>
                    Cancel
                  </Button>
                  <Button
                    type="button"
                    disabled={changesInvalid || reviewMutation.isPending}
                    onClick={() =>
                      changesTask &&
                      !changesInvalid &&
                      reviewMutation.mutate({
                        taskId: changesTask.id,
                        decision: "request_changes",
                        comment: changesComment.trim(),
                      })
                    }
                    data-testid="firm-oc-changes-submit"
                  >
                    Send change request
                  </Button>
                </DialogFooter>
              </>
            );
          })()}
        </DialogContent>
      </Dialog>

      {rejectingTask ? (() => {
        const rejectVisibleError = rejectComment.trim()
          ? meaningfulTextError(rejectComment, "Rejection reason", {
              required: true,
              minLength: 3,
              maxLength: 2000,
              allowMultiline: true,
            })
          : null;
        const rejectInvalid = Boolean(
          meaningfulTextError(rejectComment, "Rejection reason", {
            required: true,
            minLength: 3,
            maxLength: 2000,
            allowMultiline: true,
          }),
        );
        return (
          <ConfirmDialog
            open
            onOpenChange={(open) => {
              if (!open) setRejectingTask(null);
            }}
            title={`Reject submission for "${rejectingTask.title}"?`}
            description="The decision and reason are recorded for audit; submitted files remain preserved and are never silently deleted."
            confirmLabel="Reject submission"
            pendingLabel="Rejecting…"
            confirmDisabled={rejectInvalid}
            onConfirm={() =>
              reviewMutation.mutateAsync({
                taskId: rejectingTask.id,
                decision: "reject",
                comment: rejectComment.trim(),
              })
            }
            errorFallback="Could not reject submission."
            testId="firm-oc-reject-dialog"
          >
            <div className="mt-2 flex flex-col gap-1">
              <Label htmlFor="firm-oc-reject-reason">Rejection reason</Label>
              <Textarea
                id="firm-oc-reject-reason"
                rows={2}
                value={rejectComment}
                aria-invalid={Boolean(rejectVisibleError) || undefined}
                aria-describedby={rejectVisibleError ? "firm-oc-reject-reason-error" : undefined}
                onChange={(e) => setRejectComment(e.target.value)}
                placeholder="Enter mandatory reason…"
                data-testid="firm-oc-reject-reason-input"
              />
              {rejectVisibleError ? (
                <p
                  id="firm-oc-reject-reason-error"
                  role="alert"
                  className="text-xs text-[var(--color-danger-500)]"
                >
                  {rejectVisibleError}
                </p>
              ) : null}
            </div>
          </ConfirmDialog>
        );
      })() : null}

      {cancellingTask ? (() => {
        const cancelVisibleError = cancelReason.trim()
          ? meaningfulTextError(cancelReason, "Cancellation reason", {
              required: true,
              minLength: 3,
              maxLength: 2000,
              allowMultiline: true,
            })
          : null;
        const cancelInvalid = Boolean(
          meaningfulTextError(cancelReason, "Cancellation reason", {
            required: true,
            minLength: 3,
            maxLength: 2000,
            allowMultiline: true,
          }),
        );
        return (
          <ConfirmDialog
            open
            onOpenChange={(open) => {
              if (!open) setCancellingTask(null);
            }}
            title={`Cancel task "${cancellingTask.title}"?`}
            description="Cancelling closes this task while keeping all previously submitted files and history intact."
            confirmLabel="Cancel task"
            pendingLabel="Cancelling…"
            confirmDisabled={cancelInvalid}
            onConfirm={() =>
              cancelMutation.mutateAsync({
                taskId: cancellingTask.id,
                reason: cancelReason.trim(),
              })
            }
            errorFallback="Could not cancel task."
            testId="firm-oc-cancel-dialog"
          >
            <div className="mt-2 flex flex-col gap-1">
              <Label htmlFor="firm-oc-cancel-reason">Cancellation reason</Label>
              <Textarea
                id="firm-oc-cancel-reason"
                rows={2}
                value={cancelReason}
                aria-invalid={Boolean(cancelVisibleError) || undefined}
                aria-describedby={cancelVisibleError ? "firm-oc-cancel-reason-error" : undefined}
                onChange={(e) => setCancelReason(e.target.value)}
                placeholder="Reason for cancelling this task…"
              />
              {cancelVisibleError ? (
                <p
                  id="firm-oc-cancel-reason-error"
                  role="alert"
                  className="text-xs text-[var(--color-danger-500)]"
                >
                  {cancelVisibleError}
                </p>
              ) : null}
            </div>
          </ConfirmDialog>
        );
      })() : null}
    </Card>
  );
}


function FirmMatterOcSubmissionsCard({ matterId }: { matterId: string }) {
  const [search, setSearch] = useState("");
  const [reviewFilter, setReviewFilter] = useState("");

  const submissionsQuery = useQuery({
    queryKey: ["outside-counsel", "matter", matterId, "submissions", search, reviewFilter],
    queryFn: () =>
      fetchFirmMatterOcSubmissions(matterId, {
        q: search.trim() || undefined,
        reviewStatus: reviewFilter || undefined,
      }),
    enabled: Boolean(matterId),
    retry: 0,
  });

  const submissions = submissionsQuery.data?.submissions ?? [];
  if (submissionsQuery.isError || (!submissionsQuery.isPending && submissions.length === 0 && !search && !reviewFilter)) {
    return null;
  }

  return (
    <Card data-testid="matter-oc-submissions-card">
      <CardHeader>
        <CardTitle as="h2" className="flex items-center gap-2 text-base">
          <FileText className="h-4 w-4" aria-hidden /> Outside counsel submissions ({submissions.length})
        </CardTitle>
        <CardDescription>
          Promoted deliverables filed in Matter Documents with task category, counsel attribution,
          review status, and version history.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        <div className="grid gap-2 sm:grid-cols-2">
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search by file, task, or counsel…"
            aria-label="Search outside counsel submissions"
            data-testid="firm-oc-submissions-search"
          />
          <select
            value={reviewFilter}
            onChange={(e) => setReviewFilter(e.target.value)}
            aria-label="Filter submissions by review status"
            className="rounded-md border border-[var(--color-border)] bg-[var(--color-surface)] px-3 py-2 text-sm"
            data-testid="firm-oc-submissions-status-filter"
          >
            <option value="">All review statuses</option>
            <option value="submitted_for_review">Submitted for review</option>
            <option value="changes_requested">Changes requested</option>
            <option value="approved">Approved</option>
            <option value="rejected">Rejected</option>
          </select>
        </div>

        {submissions.length === 0 ? (
          <p className="text-xs text-[var(--color-mute)]">
            No submitted documents match the current filter.
          </p>
        ) : (
          <ul className="flex flex-col gap-2">
            {submissions.map((sub) => (
              <li
                key={sub.attachment_id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--color-line)] bg-white px-3 py-2 text-sm"
                data-testid={`firm-oc-submission-${sub.attachment_id}`}
              >
                <div className="min-w-0">
                  <div className="font-medium text-[var(--color-ink)]">
                    {sub.original_filename}
                  </div>
                  <div className="text-xs text-[var(--color-mute)]">
                    {sub.category_label} · {sub.counsel_name ?? "Outside Counsel"} · v{sub.version}
                    {sub.submitted_at ? ` · ${formatLegalDateTime(sub.submitted_at)}` : ""}
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  {sub.review_status ? (
                    <Badge tone={sub.review_status === "approved" ? "success" : "neutral"}>
                      {codeLabel(sub.review_status)}
                    </Badge>
                  ) : null}
                </div>
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}


function KpiCard({
  icon: Icon,
  label,
  value,
}: {
  icon: typeof Users;
  label: string;
  value: ReactNode;
}): React.JSX.Element {
  return (
    <Card>
      <CardContent className="flex items-start gap-3 py-4">
        <span className="inline-flex h-10 w-10 items-center justify-center rounded-xl bg-[var(--color-bg)] text-[var(--color-ink-3)]">
          <Icon className="h-5 w-5" aria-hidden />
        </span>
        <div>
          <div className="text-xs font-semibold text-[var(--color-mute-2)]">
            {label}
          </div>
          <div className="tabular text-xl font-semibold text-[var(--color-ink)]">
            {value}
          </div>
        </div>
      </CardContent>
    </Card>
  );
}


function AssignCounselDialog({
  matterId,
  availableCounsel,
}: {
  matterId: string;
  availableCounsel: { id: string; name: string }[];
}): React.JSX.Element {
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [counselId, setCounselId] = useState("");
  const [role, setRole] = useState("");
  const [budget, setBudget] = useState("");
  // A foreign associate's quote must be in the assignment's currency for the
  // budget check (BUG-010/013), so the currency is chosen, not fixed to INR.
  const [currency, setCurrency] = useState("INR");
  const currencyError = isoCurrencyCodeError(currency, "Currency", true);
  const currencyValid = currencyError === null;
  const roleError = meaningfulTextError(role, "Role / summary", {
    required: false,
    minLength: 2,
    maxLength: 255,
  });

  const mutation = useMutation({
    mutationFn: () =>
      createOutsideCounselAssignment({
        matterId,
        counselId,
        roleSummary: role.trim() || null,
        budgetAmountMinor: budget
          ? Math.round(Number(budget) * 100)
          : null,
        currency,
      }),
    onSuccess: async () => {
      toast.success("Counsel assigned.");
      setOpen(false);
      setCounselId("");
      setRole("");
      setBudget("");
      setCurrency("INR");
      await queryClient.invalidateQueries({
        queryKey: ["outside-counsel", "workspace"],
      });
    },
    onError: (err) => {
      toast.error(apiErrorMessage(err, "Could not assign."));
    },
  });

  const canSubmit =
    counselId.trim().length > 0 &&
    currencyValid &&
    roleError === null &&
    !mutation.isPending;

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button size="sm" data-testid="matter-oc-assign-open">
          <Plus className="h-4 w-4" aria-hidden /> Assign counsel
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Assign outside counsel</DialogTitle>
          <DialogDescription>
            Pick a counsel from your panel. You can log spend against this
            assignment later.
          </DialogDescription>
        </DialogHeader>
        <form
          className="flex flex-col gap-3"
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            if (canSubmit) mutation.mutate();
          }}
        >
          <div>
            <Label htmlFor="oc-counsel">Counsel</Label>
            {availableCounsel.length === 0 ? (
              <p className="text-xs text-[var(--color-mute)]">
                No counsel on your panel yet.{" "}
                <Link
                  className="text-[var(--color-brand-700)] underline-offset-4 hover:underline"
                  href="/app/outside-counsel"
                >
                  Add one
                </Link>{" "}
                first.
              </p>
            ) : (
              <Select value={counselId} onValueChange={setCounselId}>
                <SelectTrigger id="oc-counsel" data-testid="matter-oc-counsel-picker">
                  <SelectValue placeholder="Pick a counsel…" />
                </SelectTrigger>
                <SelectContent>
                  {availableCounsel.map((c) => (
                    <SelectItem key={c.id} value={c.id}>
                      {c.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
          </div>
          <div>
            <Label htmlFor="oc-role">Role / summary</Label>
            <Input
              id="oc-role"
              value={role}
              onChange={(e) => setRole(e.target.value)}
              placeholder="Lead counsel on the bail petition"
              maxLength={255}
              aria-invalid={Boolean(roleError) || undefined}
              aria-describedby={roleError ? "oc-role-error" : undefined}
            />
            {roleError ? (
              <p id="oc-role-error" role="alert" className="mt-1 text-xs font-medium text-[var(--color-danger-text)]">
                {roleError}
              </p>
            ) : null}
          </div>
          <div className="grid grid-cols-[minmax(0,1fr)_6rem] gap-3">
            <div className="min-w-0">
              <Label htmlFor="oc-budget">Budget ceiling ({currencyValid ? currency : "currency"})</Label>
              <Input
                id="oc-budget"
                type="number"
                min={0}
                value={budget}
                onChange={(e) => setBudget(e.target.value)}
                placeholder="optional"
                aria-describedby="oc-budget-hint"
              />
            </div>
            <div className="min-w-0">
              <Label htmlFor="oc-currency">Currency</Label>
              <Input
                id="oc-currency"
                value={currency}
                onChange={(e) => setCurrency(e.target.value.toUpperCase().slice(0, 3))}
                maxLength={3}
                autoCapitalize="characters"
                aria-invalid={currencyValid ? undefined : true}
                aria-describedby={currencyValid ? "oc-budget-hint" : "oc-currency-error oc-budget-hint"}
              />
            </div>
            {currencyValid ? null : (
              <p id="oc-currency-error" role="alert" className="col-span-2 text-xs font-medium text-[var(--color-danger-text)]">
                Currency: enter a 3-letter code, for example INR, GBP or USD.
              </p>
            )}
            <p id="oc-budget-hint" className="col-span-2 text-xs text-[var(--color-mute)]">
              Foreign-associate IP instructions need a budget ceiling, and the
              associate&apos;s quote must be in this currency and within it.
            </p>
          </div>
          <DialogFooter>
            <Button
              type="button"
              variant="ghost"
              onClick={() => setOpen(false)}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              disabled={!canSubmit || availableCounsel.length === 0}
              data-testid="matter-oc-assign-submit"
            >
              {mutation.isPending ? "Assigning…" : "Assign"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}


function LogSpendDialog({
  matterId,
  assignments,
}: {
  matterId: string;
  assignments: {
    id: string;
    counsel_id: string;
    counsel_name: string;
    currency: string;
  }[];
}): React.JSX.Element {
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  // Never pre-chosen: with several counsel the first one is an arbitrary pick.
  const [assignmentId, setAssignmentId] = useState("");
  const [description, setDescription] = useState("");
  const [invoiceReference, setInvoiceReference] = useState("");
  const [amount, setAmount] = useState("");
  const [status, setStatus] = useState("submitted");
  const [dueOn, setDueOn] = useState("");

  const selected = assignments.find((assignment) => assignment.id === assignmentId);
  const amountMinor = amount ? Math.round(Number(amount) * 100) : 0;
  const approvedAmountMinor =
    status === "approved" || status === "paid" ? amountMinor : null;
  const invoiceRefError = invoiceReference.trim()
    ? ipIdentifierError(invoiceReference.trim(), "Invoice reference", {
        required: false,
        minLength: 2,
        maxLength: 120,
      })
    : null;
  const descriptionError = meaningfulTextError(description, "Description", {
    required: true,
    minLength: 2,
    maxLength: 500,
    allowMultiline: true,
  });
  const descriptionVisibleError = description.trim() ? descriptionError : null;
  const dueOnError = validCalendarDateError(dueOn, "Due date");

  const mutation = useMutation({
    mutationFn: () =>
      createOutsideCounselSpendRecord({
        matterId,
        counselId: selected!.counsel_id,
        assignmentId: selected!.id,
        invoiceReference: invoiceReference.trim() || null,
        description: description.trim(),
        amountMinor,
        approvedAmountMinor,
        status: status as "submitted" | "approved" | "disputed" | "paid",
        currency: selected!.currency,
        dueOn: dueOn || null,
      }),
    onSuccess: async () => {
      toast.success("Spend recorded.");
      setOpen(false);
      setDescription("");
      setInvoiceReference("");
      setAmount("");
      setStatus("submitted");
      setDueOn("");
      await queryClient.invalidateQueries({
        queryKey: ["outside-counsel", "workspace"],
      });
    },
    onError: (err) => {
      toast.error(apiErrorMessage(err, "Could not record spend."));
    },
  });

  const canSubmit =
    Boolean(selected) &&
    descriptionError === null &&
    invoiceRefError === null &&
    dueOnError === null &&
    Number.isFinite(Number(amount)) &&
    amountMinor >= 0 &&
    !mutation.isPending;

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button size="sm" variant="outline" data-testid="matter-oc-spend-open">
          <Plus className="h-4 w-4" aria-hidden /> Log spend
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Log outside-counsel spend</DialogTitle>
          <DialogDescription>
            Record factual invoice and payment status for this matter.
          </DialogDescription>
        </DialogHeader>
        <form
          className="flex flex-col gap-3"
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            if (canSubmit) mutation.mutate();
          }}
        >
          <div>
            <Label htmlFor="oc-spend-assignment">Counsel</Label>
            <Select value={assignmentId} onValueChange={setAssignmentId}>
              <SelectTrigger id="oc-spend-assignment" aria-describedby={selected ? undefined : "oc-spend-assignment-hint"}>
                <SelectValue placeholder="Pick an assignment" />
              </SelectTrigger>
              <SelectContent>
                {assignments.map((assignment) => (
                  <SelectItem key={assignment.id} value={assignment.id}>
                    {assignment.counsel_name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {selected ? null : (
              <p id="oc-spend-assignment-hint" className="mt-1 text-xs text-[var(--color-mute)]">
                Choose the counsel whose invoice this is.
              </p>
            )}
          </div>
          <div>
            <Label htmlFor="oc-spend-invoice">Invoice reference</Label>
            <Input
              id="oc-spend-invoice"
              value={invoiceReference}
              onChange={(e) => setInvoiceReference(e.target.value)}
              maxLength={120}
              placeholder="optional"
              aria-invalid={Boolean(invoiceRefError) || undefined}
              aria-describedby={invoiceRefError ? "oc-spend-invoice-error" : undefined}
            />
            {invoiceRefError ? (
              <p id="oc-spend-invoice-error" role="alert" className="mt-1 text-xs font-medium text-[var(--color-danger-text)]">
                {invoiceRefError}
              </p>
            ) : null}
          </div>
          <div>
            <Label htmlFor="oc-spend-description">Description</Label>
            <Input
              id="oc-spend-description"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              maxLength={500}
              placeholder="Invoice or stage description"
              aria-invalid={Boolean(descriptionVisibleError) || undefined}
              aria-describedby={descriptionVisibleError ? "oc-spend-description-error" : undefined}
            />
            {descriptionVisibleError ? (
              <p id="oc-spend-description-error" role="alert" className="mt-1 text-xs font-medium text-[var(--color-danger-text)]">
                {descriptionVisibleError}
              </p>
            ) : null}
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <Label htmlFor="oc-spend-amount">Amount ({selected?.currency ?? "INR"})</Label>
              <Input
                id="oc-spend-amount"
                type="number"
                min={0}
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                placeholder="0"
              />
            </div>
            <div>
              <Label htmlFor="oc-spend-due">Due date</Label>
              <Input
                id="oc-spend-due"
                type="date"
                value={dueOn}
                onChange={(e) => setDueOn(e.target.value)}
                aria-invalid={Boolean(dueOnError) || undefined}
                aria-describedby={dueOnError ? "oc-spend-due-error" : undefined}
              />
              {dueOnError ? (
                <p id="oc-spend-due-error" role="alert" className="mt-1 text-xs font-medium text-[var(--color-danger-text)]">
                  {dueOnError}
                </p>
              ) : null}
            </div>
          </div>
          <div>
            <Label htmlFor="oc-spend-status">Payment status</Label>
            <Select value={status} onValueChange={setStatus}>
              <SelectTrigger id="oc-spend-status">
                <SelectValue placeholder="Pick status" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="submitted">Submitted</SelectItem>
                <SelectItem value="approved">Approved</SelectItem>
                <SelectItem value="disputed">Disputed</SelectItem>
                <SelectItem value="paid">Paid</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <DialogFooter>
            <Button
              type="button"
              variant="ghost"
              onClick={() => setOpen(false)}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              disabled={!canSubmit || assignments.length === 0}
              data-testid="matter-oc-spend-submit"
            >
              {mutation.isPending ? "Recording..." : "Record spend"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}


function CrossVisibilityCard({
  matterId,
  canManage,
  currentValue,
  expectedUpdatedAt,
}: {
  matterId: string;
  canManage: boolean;
  currentValue: boolean;
  expectedUpdatedAt: string | null;
}) {
  const queryClient = useQueryClient();
  const mutation = useMutation({
    mutationFn: (next: boolean) => {
      if (!expectedUpdatedAt) {
        throw new Error("Refresh this matter before changing visibility.");
      }
      return setMatterOcCrossVisibility(matterId, next, expectedUpdatedAt);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({
        queryKey: ["matters", matterId, "workspace"],
      });
      toast.success("Cross-counsel visibility updated.");
    },
    onError: (err) => {
      toast.error(apiErrorMessage(err, "Could not update visibility."));
    },
  });

  return (
    <Card>
      <CardHeader>
        <CardTitle as="h2" className="text-base">
          Cross-counsel visibility
        </CardTitle>
        <CardDescription>
          When OFF (default), each outside counsel sees only their own
          work product, time entries, and invoice submissions on this
          matter. Turn ON to let every OC on the matter see every other
          OC&apos;s submissions.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <div className="flex items-center justify-between gap-3 rounded-md border border-[var(--color-line)] px-3 py-2">
          <div className="flex flex-col">
            <span className="text-sm font-medium text-[var(--color-ink)]">
              {currentValue ? "Cross-visibility ON" : "Cross-visibility OFF (default)"}
            </span>
            <span className="text-xs text-[var(--color-mute)]">
              {currentValue
                ? "Every OC on this matter sees every other OC's submissions."
                : "Each OC sees only their own submissions."}
            </span>
          </div>
          <label className="inline-flex items-center gap-2">
            <input
              type="checkbox"
              checked={currentValue}
              disabled={!canManage || !expectedUpdatedAt || mutation.isPending}
              onChange={(e) => mutation.mutate(e.target.checked)}
              data-testid="matter-oc-cross-visibility-toggle"
              className="h-4 w-4"
            />
            <span className="text-sm text-[var(--color-ink-2)]">
              {currentValue ? "On" : "Off"}
            </span>
          </label>
        </div>
        {!canManage ? (
          <p className="mt-2 text-xs text-[var(--color-mute)]">
            Only owners and admins can change this setting.
          </p>
        ) : null}
      </CardContent>
    </Card>
  );
}
