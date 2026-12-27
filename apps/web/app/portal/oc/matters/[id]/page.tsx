"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowLeft,
  CheckCircle2,
  ClipboardList,
  Clock,
  Download,
  Eye,
  FileText,
  Play,
  Receipt,
  RefreshCw,
  Send,
  Trash2,
  Upload,
} from "lucide-react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";

import { PdfPreviewDialog } from "@/components/document/PdfPreviewDialog";
import { CourtName } from "@/components/matters/CourtName";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { IconButton } from "@/components/ui/IconButton";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/Card";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { EmptyState } from "@/components/ui/EmptyState";
import { Input } from "@/components/ui/Input";
import { Label } from "@/components/ui/Label";
import { PageHeader } from "@/components/ui/PageHeader";
import { QueryErrorState } from "@/components/ui/QueryErrorState";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/Tabs";
import { Textarea } from "@/components/ui/Textarea";
import { apiErrorMessage, apiFieldErrors } from "@/lib/api/config";
import {
  deletePortalOcTaskFile,
  downloadPortalOcReferenceDoc,
  downloadPortalOcTaskFile,
  fetchPortalOcTasks,
  portalOcTaskFilePreviewPath,
  replacePortalOcTaskFile,
  startPortalOcTask,
  submitPortalOcInvoiceWithTasks,
  submitPortalOcTask,
  uploadPortalOcTaskFile,
  type OutsideCounselTask,
  type OutsideCounselTaskFile,
} from "@/lib/api/outside-counsel-workflow";
import {
  fetchPortalOcInvoices,
  fetchPortalOcMatter,
  fetchPortalOcTimeEntries,
  fetchPortalOcWorkProduct,
  submitPortalOcInvoice,
  submitPortalOcTimeEntry,
  uploadPortalOcWorkProduct,
  type PortalOcInvoice,
} from "@/lib/api/portal";
import { formatLegalDate, formatLegalDateTime, todayLocalDateInput } from "@/lib/dates";
import {
  codeLabel,
  enumLabel,
  FORUM_LEVEL_LABELS,
  INVOICE_STATUS_LABELS,
  MATTER_STATUS_LABELS,
} from "@/lib/display-labels";
import { gstinError, panError } from "@/lib/tax-identifiers";

type ExtendedPortalInvoice = PortalOcInvoice & {
  amount_received_minor?: number;
  balance_due_minor?: number;
  rejection_reason?: string | null;
  linked_task_ids?: string[];
};

export default function PortalOcMatterDetailPage() {
  const params = useParams<{ id: string }>();
  const matterId = params?.id ?? "";
  const [activeTab, setActiveTab] = useState("overview");
  const [selectedTaskId, setSelectedTaskId] = useState("");

  const matterQuery = useQuery({
    queryKey: ["portal", "oc", "matter", matterId],
    queryFn: () => fetchPortalOcMatter(matterId),
    enabled: matterId.length > 0,
    retry: 0,
  });

  const tasksQuery = useQuery({
    queryKey: ["portal", "oc", "matter", matterId, "tasks"],
    queryFn: () => fetchPortalOcTasks(matterId),
    enabled: matterId.length > 0,
    retry: 0,
  });

  const tasks = tasksQuery.data?.tasks ?? [];
  const permissions = tasksQuery.data?.permissions ?? null;

  if (matterQuery.isError) {
    return (
      <main className="mx-auto flex min-h-screen max-w-3xl flex-col gap-6 px-6 py-10">
        <QueryErrorState
          error={matterQuery.error}
          title="We could not load this matter"
        />
        <Link href="/portal/oc">
          <Button variant="outline" size="sm">
            <ArrowLeft className="mr-1 h-3.5 w-3.5" /> Back to your matters
          </Button>
        </Link>
      </main>
    );
  }

  const matter = matterQuery.data;
  return (
    <main className="mx-auto flex min-h-screen max-w-4xl flex-col gap-6 px-6 py-10">
      <PageHeader
        eyebrow={matter?.matter_code ?? "Matter"}
        title={matter?.title ?? "Matter"}
        description={
          matter
            ? [matter.court_name, matter.practice_area].filter(Boolean).join(" · ")
            : "Loading…"
        }
        actions={
          <Link href="/portal/oc">
            <Button variant="outline" size="sm">
              <ArrowLeft className="mr-1 h-3.5 w-3.5" /> Back
            </Button>
          </Link>
        }
      />

      <Tabs value={activeTab} onValueChange={setActiveTab}>
        <TabsList>
          <TabsTrigger value="overview">Overview</TabsTrigger>
          <TabsTrigger value="work-product">
            <FileText className="mr-1 h-3.5 w-3.5" /> Work product
          </TabsTrigger>
          <TabsTrigger value="invoices">
            <Receipt className="mr-1 h-3.5 w-3.5" /> Invoices
          </TabsTrigger>
          <TabsTrigger value="time">
            <Clock className="mr-1 h-3.5 w-3.5" /> Time
          </TabsTrigger>
        </TabsList>

        <TabsContent value="overview">
          <div className="flex flex-col gap-4">
            <OverviewCard matter={matter} />
            <AssignedTasksCard
              matterId={matterId}
              tasks={tasks}
              isPending={tasksQuery.isPending}
              onSelectTaskForUpload={(taskId) => {
                setSelectedTaskId(taskId);
                setActiveTab("work-product");
              }}
            />
          </div>
        </TabsContent>

        <TabsContent value="work-product">
          <WorkProductCard
            matterId={matterId}
            tasks={tasks}
            permissions={permissions}
            selectedTaskId={selectedTaskId}
            onSelectTaskId={setSelectedTaskId}
          />
        </TabsContent>

        <TabsContent value="invoices">
          <InvoicesCard matterId={matterId} tasks={tasks} permissions={permissions} />
        </TabsContent>

        <TabsContent value="time">
          <TimeEntriesCard matterId={matterId} />
        </TabsContent>
      </Tabs>
    </main>
  );
}

function OverviewCard({
  matter,
}: {
  matter:
    | {
        title: string;
        matter_code: string | null;
        status: string;
        practice_area: string | null;
        forum_level: string | null;
        court_name: string | null;
        court_website_url?: string | null;
        next_hearing_on: string | null;
      }
    | undefined;
}) {
  if (!matter) return null;
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Status</CardTitle>
        <CardDescription>
          You see only what your firm has shared with you on this matter.
        </CardDescription>
      </CardHeader>
      <CardContent className="grid gap-3 text-sm md:grid-cols-2">
        <Row
          label="Status"
          value={<Badge tone="brand">{codeLabel(matter.status, MATTER_STATUS_LABELS)}</Badge>}
        />
        <Row label="Practice area" value={matter.practice_area ?? "—"} />
        <Row
          label="Court"
          value={
            <CourtName
              name={matter.court_name}
              websiteUrl={matter.court_website_url}
              testId="portal-matter-court"
            />
          }
        />
        <Row label="Forum level" value={matter.forum_level ? enumLabel(matter.forum_level, FORUM_LEVEL_LABELS) : "—"} />
        <Row
          label="Next hearing"
          value={
            matter.next_hearing_on
              ? formatLegalDate(matter.next_hearing_on)
              : "Not scheduled"
          }
        />
      </CardContent>
    </Card>
  );
}

function AssignedTasksCard({
  matterId,
  tasks,
  isPending,
  onSelectTaskForUpload,
}: {
  matterId: string;
  tasks: OutsideCounselTask[];
  isPending: boolean;
  onSelectTaskForUpload: (taskId: string) => void;
}) {
  const queryClient = useQueryClient();
  const startMutation = useMutation({
    mutationFn: (taskId: string) => startPortalOcTask(matterId, taskId),
    onSuccess: async () => {
      await queryClient.invalidateQueries({
        queryKey: ["portal", "oc", "matter", matterId, "tasks"],
      });
      toast.success("Task moved to In Progress.");
    },
    onError: (err) => {
      toast.error(apiErrorMessage(err, "Could not start task."));
    },
  });
  const refDownloadMutation = useMutation({
    mutationFn: (input: { taskId: string; attachmentId: string; filename: string }) =>
      downloadPortalOcReferenceDoc({
        matterId,
        taskId: input.taskId,
        attachmentId: input.attachmentId,
        fallbackFilename: input.filename,
      }),
    onError: (err) => {
      toast.error(apiErrorMessage(err, "Could not download reference document."));
    },
  });

  if (isPending && tasks.length === 0) return null;

  return (
    <Card data-testid="portal-oc-assigned-tasks">
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <ClipboardList className="h-4 w-4" aria-hidden /> Assigned tasks ({tasks.length})
        </CardTitle>
        <CardDescription>
          Tasks assigned to you on this matter. Upload deliverables and submit for firm review —
          tasks complete only after firm approval.
        </CardDescription>
      </CardHeader>
      <CardContent>
        {tasks.length === 0 ? (
          <p className="text-sm text-[var(--color-mute)]">
            No specific deliverable tasks have been assigned on this matter yet.
          </p>
        ) : (
          <ul className="flex flex-col gap-3">
            {tasks.map((task) => {
              const isActionable = ["pending", "in_progress", "changes_requested"].includes(
                task.status,
              );
              const stagedCount = task.files.filter((f) => f.stage_status === "staged").length;
              return (
                <li
                  key={task.id}
                  className="flex flex-col gap-2 rounded-lg border border-[var(--color-line)] bg-white p-3"
                  data-testid={`portal-oc-task-${task.id}`}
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
                          {enumLabel(task.priority)}
                        </Badge>
                        {task.is_overdue ? (
                          <span data-testid={`portal-oc-task-overdue-${task.id}`}>
                            <Badge tone="warning" className="border-[var(--color-line)] text-[var(--color-danger-700)]">
                              Overdue
                            </Badge>
                          </span>
                        ) : null}
                      </div>
                      <div className="mt-0.5 text-xs text-[var(--color-mute)]">
                        Assigned {formatLegalDate(task.assigned_on)}
                        {task.due_on ? ` · Due ${formatLegalDate(task.due_on)}` : ""}
                        {task.internal_contact_name
                          ? ` · Firm contact: ${task.internal_contact_name}`
                          : ""}
                      </div>
                    </div>
                    <span data-testid={`portal-oc-task-status-${task.id}`}>
                      <Badge
                        tone={
                          task.status === "completed"
                            ? "success"
                            : task.status === "changes_requested"
                              ? "warning"
                              : "brand"
                        }
                      >
                        {task.counsel_status_label}
                      </Badge>
                    </span>
                  </div>

                  {task.instructions ? (
                    <p className="whitespace-pre-wrap text-sm text-[var(--color-ink-2)]">
                      {task.instructions}
                    </p>
                  ) : null}

                  {task.expected_deliverables.length > 0 ? (
                    <div className="text-xs text-[var(--color-mute)]">
                      Expected deliverables: {task.expected_deliverables.join(", ")}
                    </div>
                  ) : null}

                  {task.review_comment ? (
                    <div
                      className="rounded-md border border-[var(--color-line)] px-3 py-2 text-xs text-[var(--color-warning-700)]"
                      data-testid={`portal-oc-task-review-comment-${task.id}`}
                    >
                      <span className="font-semibold">Firm review comment:</span>{" "}
                      {task.review_comment}
                    </div>
                  ) : null}

                  {task.reference_documents.length > 0 ? (
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-xs font-medium text-[var(--color-mute)]">
                        Reference docs:
                      </span>
                      {task.reference_documents.map((ref) => (
                        <Button
                          key={ref.id}
                          type="button"
                          size="sm"
                          variant="outline"
                          disabled={refDownloadMutation.isPending}
                          onClick={() =>
                            refDownloadMutation.mutate({
                              taskId: task.id,
                              attachmentId: ref.matter_attachment_id,
                              filename: ref.original_filename,
                            })
                          }
                          data-testid={`portal-oc-refdoc-${ref.matter_attachment_id}`}
                        >
                          <Download className="h-3.5 w-3.5" aria-hidden />
                          {ref.original_filename}
                        </Button>
                      ))}
                    </div>
                  ) : null}

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                    <span className="text-xs text-[var(--color-mute)]">
                      {stagedCount > 0
                        ? `${stagedCount} draft file${stagedCount === 1 ? "" : "s"} staged (not yet submitted)`
                        : task.submitted_at
                          ? `Last submitted ${formatLegalDateTime(task.submitted_at)} (v${task.submission_version})`
                          : task.requires_document
                            ? "Requires document upload before submission"
                            : "Written update or deliverable submission"}
                    </span>
                    <div className="flex flex-wrap items-center gap-2">
                      {task.status === "pending" ? (
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          disabled={startMutation.isPending}
                          onClick={() => startMutation.mutate(task.id)}
                          data-testid={`portal-oc-task-start-${task.id}`}
                        >
                          <Play className="h-3.5 w-3.5" aria-hidden /> Start work
                        </Button>
                      ) : null}
                      {isActionable ? (
                        <Button
                          type="button"
                          size="sm"
                          onClick={() => onSelectTaskForUpload(task.id)}
                          data-testid={`portal-oc-task-upload-cta-${task.id}`}
                        >
                          <Upload className="h-3.5 w-3.5" aria-hidden />
                          {task.status === "changes_requested"
                            ? "Upload revised deliverables"
                            : "Upload & submit"}
                        </Button>
                      ) : null}
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}

function Row({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-3 rounded-md border border-[var(--color-line)] px-3 py-2">
      <span className="text-xs text-[var(--color-mute)]">
        {label}
      </span>
      <span className="text-sm text-[var(--color-ink)]">{value}</span>
    </div>
  );
}

function WorkProductCard({
  matterId,
  tasks,
  permissions,
  selectedTaskId,
  onSelectTaskId,
}: {
  matterId: string;
  tasks: OutsideCounselTask[];
  permissions: { can_upload: boolean; can_reply: boolean; can_invoice: boolean } | null;
  selectedTaskId: string;
  onSelectTaskId: (taskId: string) => void;
}) {
  const queryClient = useQueryClient();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const taskFilesInputRef = useRef<HTMLInputElement>(null);
  const replaceInputRef = useRef<HTMLInputElement>(null);

  const [pickedFile, setPickedFile] = useState<File | null>(null);
  const [replacingFile, setReplacingFile] = useState<OutsideCounselTaskFile | null>(null);
  const [deletingFile, setDeletingFile] = useState<OutsideCounselTaskFile | null>(null);
  const [previewFile, setPreviewFile] = useState<OutsideCounselTaskFile | null>(null);
  const [writtenUpdate, setWrittenUpdate] = useState("");
  const [uploadingBatch, setUploadingBatch] = useState(false);
  const [uploadErrors, setUploadErrors] = useState<string[]>([]);

  const selectedTask = tasks.find((t) => t.id === selectedTaskId) ?? null;
  const canUpload = permissions ? permissions.can_upload : true;

  const itemsQuery = useQuery({
    queryKey: ["portal", "oc", "matter", matterId, "work-product"],
    queryFn: () => fetchPortalOcWorkProduct(matterId),
    enabled: matterId.length > 0,
  });

  const invalidateTasks = async () => {
    await queryClient.invalidateQueries({
      queryKey: ["portal", "oc", "matter", matterId, "tasks"],
    });
    await queryClient.invalidateQueries({
      queryKey: ["portal", "oc", "matter", matterId, "work-product"],
      exact: true,
    });
  };

  const uploadMutation = useMutation({
    mutationFn: (file: File) => uploadPortalOcWorkProduct(matterId, file),
    onSuccess: async () => {
      setPickedFile(null);
      if (fileInputRef.current) fileInputRef.current.value = "";
      await queryClient.cancelQueries({
        queryKey: ["portal", "oc", "matter", matterId, "work-product"],
        exact: true,
      });
      await queryClient.invalidateQueries({
        queryKey: ["portal", "oc", "matter", matterId, "work-product"],
        exact: true,
      });
      toast.success("Work product uploaded.");
    },
    onError: (err) => {
      toast.error(apiErrorMessage(err, "Could not upload."));
    },
  });

  const replaceMutation = useMutation({
    mutationFn: ({ fileId, file }: { fileId: string; file: File }) => {
      if (!selectedTask) throw new Error("Select a task first.");
      return replacePortalOcTaskFile(matterId, selectedTask.id, fileId, file);
    },
    onSuccess: async (replaced) => {
      setReplacingFile(null);
      if (replaceInputRef.current) replaceInputRef.current.value = "";
      await invalidateTasks();
      toast.success(
        `Replaced with ${replaced.original_filename}. Replacement limit reached for this file.`,
      );
    },
    onError: (err) => {
      setReplacingFile(null);
      toast.error(apiErrorMessage(err, "Could not replace file."));
    },
  });

  const deleteDraftMutation = useMutation({
    mutationFn: (fileId: string) => {
      if (!selectedTask) throw new Error("Select a task first.");
      return deletePortalOcTaskFile(matterId, selectedTask.id, fileId);
    },
    onSuccess: async () => {
      await invalidateTasks();
      toast.success("Draft file removed.");
    },
    onError: (err) => {
      toast.error(apiErrorMessage(err, "Could not remove draft file."));
    },
  });

  const submitTaskMutation = useMutation({
    mutationFn: () => {
      if (!selectedTask) throw new Error("Select a task first.");
      return submitPortalOcTask(matterId, selectedTask.id, writtenUpdate.trim() || null);
    },
    onSuccess: async (updated) => {
      setWrittenUpdate("");
      await invalidateTasks();
      toast.success(`"${updated.title}" submitted for firm review.`);
    },
    onError: (err) => {
      toast.error(apiErrorMessage(err, "Could not submit task for review."));
    },
  });

  const handleTaskMultiFileUpload = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0 || !selectedTask) return;
    setUploadingBatch(true);
    setUploadErrors([]);
    const errors: string[] = [];
    let uploadedCount = 0;
    for (const file of Array.from(fileList)) {
      try {
        await uploadPortalOcTaskFile(matterId, selectedTask.id, file);
        uploadedCount += 1;
      } catch (err) {
        errors.push(`${file.name}: ${apiErrorMessage(err, "Upload failed.")}`);
      }
    }
    if (taskFilesInputRef.current) taskFilesInputRef.current.value = "";
    setUploadingBatch(false);
    setUploadErrors(errors);
    if (uploadedCount > 0) {
      await invalidateTasks();
      toast.success(
        `${uploadedCount} draft file${uploadedCount === 1 ? "" : "s"} uploaded. Review and click Submit for Review when ready.`,
      );
    }
    if (errors.length > 0) {
      toast.error(errors[0]);
    }
  };

  const items = itemsQuery.data?.items ?? [];
  const selectedStagedFiles = (selectedTask?.files ?? []).filter(
    (f) => f.stage_status === "staged",
  );
  const selectedSubmittedFiles = (selectedTask?.files ?? []).filter(
    (f) => f.stage_status === "submitted" || f.stage_status === "superseded",
  );
  const selectedTaskEditable =
    selectedTask !== null &&
    ["pending", "in_progress", "changes_requested"].includes(selectedTask.status);
  const canSubmitSelectedTask =
    selectedTaskEditable &&
    !submitTaskMutation.isPending &&
    !uploadingBatch &&
    (selectedTask.requires_document
      ? selectedStagedFiles.length > 0 && canUpload
      : selectedStagedFiles.length > 0 || writtenUpdate.trim().length > 0);

  return (
    <div className="flex flex-col gap-4">
      {tasks.length > 0 ? (
        <Card data-testid="portal-oc-task-submission-card">
          <CardHeader>
            <CardTitle className="text-base">Submit task deliverables</CardTitle>
            <CardDescription>
              Choose the assigned task, upload one or more files, preview or replace once before
              submitting, then click Submit for Review. Unsubmitted drafts are never shared with
              the firm until you submit.
            </CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-4">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="portal-oc-task-select">Select assigned task</Label>
              <select
                id="portal-oc-task-select"
                value={selectedTaskId}
                onChange={(e) => {
                  onSelectTaskId(e.target.value);
                  setUploadErrors([]);
                }}
                className="w-full rounded-md border border-[var(--color-border)] bg-[var(--color-surface)] px-3 py-2 text-sm"
                data-testid="portal-oc-task-select"
              >
                <option value="">Choose an assigned task…</option>
                {tasks.map((task) => (
                  <option key={task.id} value={task.id}>
                    {task.title} ({task.counsel_status_label})
                  </option>
                ))}
              </select>
            </div>

            {selectedTask ? (
              <div className="flex flex-col gap-3 rounded-lg border border-[var(--color-line)] bg-[var(--color-bg)] p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="text-sm font-semibold text-[var(--color-ink)]">
                      {selectedTask.title}
                    </div>
                    <div className="text-xs text-[var(--color-mute)]">
                      {selectedTask.due_on
                        ? `Due ${formatLegalDate(selectedTask.due_on)}`
                        : "No due date"}
                    </div>
                  </div>
                  <Badge tone="brand">{selectedTask.counsel_status_label}</Badge>
                </div>

                {selectedTask.review_comment ? (
                  <div className="rounded-md border border-[var(--color-line)] px-3 py-2 text-xs text-[var(--color-warning-700)]">
                    <span className="font-semibold">Firm review comment:</span>{" "}
                    {selectedTask.review_comment}
                  </div>
                ) : null}

                {selectedTaskEditable ? (
                  <>
                    {!canUpload ? (
                      <p
                        className="rounded-md border border-[var(--color-line)] px-3 py-2 text-xs text-[var(--color-warning-700)]"
                        data-testid="portal-oc-upload-disabled-notice"
                      >
                        Document upload is disabled on your portal grant. Ask the firm to enable
                        &quot;Can upload&quot; if you need to attach files.
                      </p>
                    ) : (
                      <div className="flex flex-col gap-1.5">
                        <Label htmlFor="portal-oc-task-files">
                          Upload draft files (multiple supported)
                        </Label>
                        <input
                          ref={taskFilesInputRef}
                          id="portal-oc-task-files"
                          type="file"
                          multiple
                          disabled={uploadingBatch}
                          data-testid="portal-oc-task-file-input"
                          className="text-sm text-[var(--color-ink-2)] file:mr-2 file:rounded-md file:border file:border-[var(--color-line)] file:bg-white file:px-3 file:py-1.5 file:text-sm file:text-[var(--color-ink)]"
                          onChange={(e) => void handleTaskMultiFileUpload(e.target.files)}
                        />
                        {uploadingBatch ? (
                          <span className="text-xs text-[var(--color-mute)]">Uploading files…</span>
                        ) : null}
                      </div>
                    )}

                    {uploadErrors.length > 0 ? (
                      <ul
                        role="alert"
                        className="flex flex-col gap-1 rounded-md border border-[var(--color-danger-border)] bg-[var(--color-danger-bg)] px-3 py-2 text-xs text-[var(--color-danger-text)]"
                        data-testid="portal-oc-task-upload-errors"
                      >
                        {uploadErrors.map((msg) => (
                          <li key={msg}>{msg}</li>
                        ))}
                      </ul>
                    ) : null}

                    <input
                      ref={replaceInputRef}
                      type="file"
                      className="hidden"
                      data-testid="portal-oc-task-replace-input"
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        if (file && replacingFile) {
                          replaceMutation.mutate({ fileId: replacingFile.id, file });
                        }
                      }}
                    />

                    <div>
                      <div className="mb-1.5 text-xs font-semibold text-[var(--color-mute)]">
                        Staged draft files ({selectedStagedFiles.length})
                      </div>
                      {selectedStagedFiles.length === 0 ? (
                        <p className="text-xs text-[var(--color-mute)]">
                          No draft files uploaded yet.
                        </p>
                      ) : (
                        <ul className="flex flex-col gap-2">
                          {selectedStagedFiles.map((f) => {
                            const isPdf =
                              (f.content_type ?? "").toLowerCase().includes("pdf") ||
                              f.original_filename.toLowerCase().endsWith(".pdf");
                            return (
                              <li
                                key={f.id}
                                className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-[var(--color-line)] bg-white px-3 py-2"
                                data-testid={`portal-oc-staged-file-${f.id}`}
                              >
                                <div className="min-w-0">
                                  <div className="text-sm font-medium text-[var(--color-ink)]">
                                    {f.original_filename}
                                  </div>
                                  <div className="text-xs text-[var(--color-mute)]">
                                    {(f.size_bytes / 1024).toFixed(1)} KB · Draft (not yet submitted)
                                    {f.replace_count >= 1 ? " · Replaced once (limit reached)" : ""}
                                  </div>
                                </div>
                                <div className="flex flex-wrap items-center gap-1.5">
                                  {isPdf ? (
                                    <Button
                                      type="button"
                                      size="sm"
                                      variant="outline"
                                      onClick={() => setPreviewFile(f)}
                                      data-testid={`portal-oc-file-preview-${f.id}`}
                                    >
                                      <Eye className="h-3.5 w-3.5" aria-hidden /> Preview
                                    </Button>
                                  ) : null}
                                  <Button
                                    type="button"
                                    size="sm"
                                    variant="ghost"
                                    onClick={() =>
                                      void downloadPortalOcTaskFile({
                                        matterId,
                                        taskId: selectedTask.id,
                                        fileId: f.id,
                                        fallbackFilename: f.original_filename,
                                      })
                                    }
                                    data-testid={`portal-oc-file-download-${f.id}`}
                                  >
                                    <Download className="h-3.5 w-3.5" aria-hidden /> Download
                                  </Button>
                                  {f.can_replace && canUpload ? (
                                    <Button
                                      type="button"
                                      size="sm"
                                      variant="outline"
                                      disabled={replaceMutation.isPending}
                                      onClick={() => {
                                        setReplacingFile(f);
                                        replaceInputRef.current?.click();
                                      }}
                                      data-testid={`portal-oc-file-replace-${f.id}`}
                                    >
                                      <RefreshCw className="h-3.5 w-3.5" aria-hidden /> Replace (1 left)
                                    </Button>
                                  ) : (
                                    <Badge tone="neutral">Replace used</Badge>
                                  )}
                                  <Button
                                    type="button"
                                    size="sm"
                                    variant="ghost"
                                    onClick={() => setDeletingFile(f)}
                                    data-testid={`portal-oc-file-remove-${f.id}`}
                                  >
                                    <Trash2 className="h-3.5 w-3.5" aria-hidden /> Remove
                                  </Button>
                                </div>
                              </li>
                            );
                          })}
                        </ul>
                      )}
                    </div>

                    <div className="flex flex-col gap-1">
                      <Label htmlFor="portal-oc-written-update">
                        {selectedTask.requires_document
                          ? "Submission note (optional)"
                          : "Written update (required if no files uploaded)"}
                      </Label>
                      <Textarea
                        id="portal-oc-written-update"
                        rows={2}
                        value={writtenUpdate}
                        onChange={(e) => setWrittenUpdate(e.target.value)}
                        placeholder="Summarize your deliverable or written update for the firm…"
                        data-testid="portal-oc-task-written-update"
                      />
                    </div>

                    <div className="flex justify-end">
                      <Button
                        type="button"
                        disabled={!canSubmitSelectedTask}
                        onClick={() => submitTaskMutation.mutate()}
                        data-testid="portal-oc-task-submit"
                      >
                        <Send className="mr-1 h-3.5 w-3.5" aria-hidden />
                        {submitTaskMutation.isPending ? "Submitting…" : "Submit for Review"}
                      </Button>
                    </div>
                  </>
                ) : (
                  <p className="text-xs text-[var(--color-mute)]">
                    This task is currently &quot;{selectedTask.counsel_status_label}&quot; and
                    locked against further draft edits.
                  </p>
                )}

                {selectedSubmittedFiles.length > 0 ? (
                  <div className="border-t border-[var(--color-line)] pt-2">
                    <div className="mb-1.5 text-xs font-semibold text-[var(--color-mute)]">
                      Submitted versions ({selectedSubmittedFiles.length})
                    </div>
                    <ul className="flex flex-col gap-1.5">
                      {selectedSubmittedFiles.map((f) => (
                        <li
                          key={f.id}
                          className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-[var(--color-line)] bg-white px-3 py-2 text-xs"
                        >
                          <div>
                            <span className="font-medium text-[var(--color-ink)]">
                              {f.original_filename}
                            </span>{" "}
                            <span className="text-[var(--color-mute)]">
                              · v{f.submission_version} ·{" "}
                              {f.submitted_at ? formatLegalDateTime(f.submitted_at) : ""}
                            </span>
                          </div>
                          <div className="flex items-center gap-1.5">
                            <Badge tone="neutral">{enumLabel(f.review_status)}</Badge>
                            <IconButton
                              type="button"
                              size="sm"
                              variant="ghost"
                              label={`Download ${f.original_filename}`}
                              onClick={() =>
                                void downloadPortalOcTaskFile({
                                  matterId,
                                  taskId: selectedTask.id,
                                  fileId: f.id,
                                  fallbackFilename: f.original_filename,
                                })
                              }
                            >
                              <Download className="h-3.5 w-3.5" aria-hidden />
                            </IconButton>
                          </div>
                        </li>
                      ))}
                    </ul>
                  </div>
                ) : null}
              </div>
            ) : null}
          </CardContent>
        </Card>
      ) : null}

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Upload work product</CardTitle>
          <CardDescription>
            Briefs, opinions, exhibits. Files are virus-scanned. Other
            outside counsel on this matter can&apos;t see your uploads
            unless the firm enables cross-counsel visibility.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <div className="flex flex-col gap-2">
            <input
              ref={fileInputRef}
              type="file"
              disabled={!canUpload}
              data-testid="portal-oc-work-product-file"
              className="text-sm text-[var(--color-ink-2)] file:mr-2 file:rounded-md file:border file:border-[var(--color-line)] file:bg-[var(--color-surface)] file:px-3 file:py-1.5 file:text-sm file:text-[var(--color-ink)]"
              onChange={(e) => setPickedFile(e.target.files?.[0] ?? null)}
            />
            <Button
              type="button"
              disabled={!pickedFile || !canUpload || uploadMutation.isPending}
              onClick={() => pickedFile && uploadMutation.mutate(pickedFile)}
              data-testid="portal-oc-work-product-submit"
            >
              <Upload className="mr-1 h-3.5 w-3.5" />
              {uploadMutation.isPending ? "Uploading…" : "Upload"}
            </Button>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Your uploads</CardTitle>
        </CardHeader>
        <CardContent>
          {itemsQuery.isError ? (
            <QueryErrorState
              error={itemsQuery.error}
              title="Could not load uploads"
              onRetry={() => itemsQuery.refetch()}
            />
          ) : items.length === 0 ? (
            <EmptyState
              icon={FileText}
              title="No uploads yet"
              description="Drop a brief or opinion in the form above. Files are scanned before they appear on the firm side."
            />
          ) : (
            <ul className="flex flex-col gap-2">
              {items.map((it) => (
                <li
                  key={it.id}
                  className="flex items-center justify-between gap-2 rounded-md border border-[var(--color-line)] px-3 py-2"
                  data-testid={`portal-oc-wp-${it.id}`}
                >
                  <div className="flex flex-col">
                    <span className="text-sm font-medium text-[var(--color-ink)]">
                      {it.original_filename}
                    </span>
                    <span className="text-xs text-[var(--color-mute)]">
                      {(it.size_bytes / 1024).toFixed(1)} KB ·{" "}
                      {formatLegalDateTime(it.created_at)}
                    </span>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>

      <PdfPreviewDialog
        open={previewFile !== null}
        onOpenChange={(open) => {
          if (!open) setPreviewFile(null);
        }}
        title={previewFile ? previewFile.original_filename : "File preview"}
        description="Verify your draft deliverable before submitting it for firm review."
        source={
          previewFile && selectedTask
            ? portalOcTaskFilePreviewPath(matterId, selectedTask.id, previewFile.id)
            : null
        }
        fallbackFileName={previewFile?.original_filename ?? "deliverable.pdf"}
        testId="portal-oc-file-preview-dialog"
      />

      {deletingFile ? (
        <ConfirmDialog
          open
          onOpenChange={(open) => {
            if (!open) setDeletingFile(null);
          }}
          title={`Remove draft "${deletingFile.original_filename}"?`}
          description="This removes the unsubmitted draft file from this task. You can upload another file before submitting for review."
          confirmLabel="Remove draft"
          pendingLabel="Removing…"
          onConfirm={() => deleteDraftMutation.mutateAsync(deletingFile.id)}
          errorFallback="Could not remove draft file."
          testId="portal-oc-file-remove-dialog"
        />
      ) : null}
    </div>
  );
}

function InvoicesCard({
  matterId,
  tasks,
  permissions,
}: {
  matterId: string;
  tasks: OutsideCounselTask[];
  permissions: { can_upload: boolean; can_reply: boolean; can_invoice: boolean } | null;
}) {
  const queryClient = useQueryClient();
  const today = todayLocalDateInput();
  const [invoiceNumber, setInvoiceNumber] = useState("");
  const [issuedOn, setIssuedOn] = useState(today);
  const [dueOn, setDueOn] = useState("");
  const [lineDescription, setLineDescription] = useState("");
  const [lineAmountMinor, setLineAmountMinor] = useState<string>("");
  const [notes, setNotes] = useState("");
  const [linkedTaskIds, setLinkedTaskIds] = useState<string[]>([]);
  const [supplier, setSupplier] = useState({ firm: "", address: "", gstin: "", pan: "" });
  const supplierTouched = useRef(false);
  const [blurred, setBlurred] = useState({ gstin: false, pan: false });
  const [serverErrors, setServerErrors] = useState<Record<string, string>>({});
  const canInvoice = permissions ? permissions.can_invoice : true;

  const invoicesQuery = useQuery({
    queryKey: ["portal", "oc", "matter", matterId, "invoices"],
    queryFn: () => fetchPortalOcInvoices(matterId),
    enabled: matterId.length > 0,
  });
  useEffect(() => {
    const latest = invoicesQuery.data?.invoices[0];
    if (!latest || supplierTouched.current) return;
    setSupplier({
      firm: latest.counsel_firm_name ?? "",
      address: latest.counsel_address ?? "",
      gstin: latest.counsel_gstin ?? "",
      pan: latest.counsel_pan ?? "",
    });
  }, [invoicesQuery.data]);
  const editSupplier = (field: keyof typeof supplier, value: string) => {
    supplierTouched.current = true;
    setSupplier((current) => ({ ...current, [field]: value }));
    setServerErrors((current) => {
      if (!current[field]) return current;
      const next = { ...current };
      delete next[field];
      return next;
    });
  };
  const clientErrors = {
    gstin: gstinError(supplier.gstin),
    pan: panError(supplier.pan, supplier.gstin),
  };
  const identifierError = (field: "gstin" | "pan") =>
    serverErrors[field] ?? (blurred[field] ? clientErrors[field] : null);
  const submitMutation = useMutation({
    mutationFn: () => {
      const basePayload = {
        invoice_number: invoiceNumber.trim(),
        issued_on: issuedOn,
        due_on: dueOn || null,
        currency: "INR",
        line_items: [
          {
            description: lineDescription.trim(),
            amount_minor: Number(lineAmountMinor || 0),
          },
        ],
        notes: notes.trim() || null,
        counsel_firm_name: supplier.firm.trim() || null,
        counsel_address: supplier.address.trim() || null,
        counsel_gstin: supplier.gstin.trim() || null,
        counsel_pan: supplier.pan.trim() || null,
      };
      if (linkedTaskIds.length > 0) {
        return submitPortalOcInvoiceWithTasks(matterId, {
          ...basePayload,
          linked_task_ids: linkedTaskIds,
        });
      }
      return submitPortalOcInvoice(matterId, basePayload);
    },
    onSuccess: async () => {
      setInvoiceNumber("");
      setLineDescription("");
      setLineAmountMinor("");
      setNotes("");
      setLinkedTaskIds([]);
      await queryClient.cancelQueries({
        queryKey: ["portal", "oc", "matter", matterId, "invoices"],
        exact: true,
      });
      await queryClient.invalidateQueries({
        queryKey: ["portal", "oc", "matter", matterId, "invoices"],
        exact: true,
      });
      toast.success("Invoice submitted. The firm will review.");
    },
    onError: (err) => {
      setServerErrors(
        apiFieldErrors(err, {
          counsel_firm_name: "firm",
          counsel_address: "address",
          counsel_gstin: "gstin",
          counsel_pan: "pan",
        }),
      );
      toast.error(apiErrorMessage(err, "Could not submit invoice."));
    },
  });
  const submitInvoice = () => {
    if (clientErrors.gstin || clientErrors.pan) {
      setBlurred({ gstin: true, pan: true });
      return;
    }
    submitMutation.mutate();
  };
  const invoices = (invoicesQuery.data?.invoices ?? []) as ExtendedPortalInvoice[];
  const dueError =
    dueOn && issuedOn && dueOn < issuedOn
      ? "Due date cannot be earlier than the issue date."
      : null;
  const canSubmit =
    canInvoice &&
    invoiceNumber.trim().length > 0 &&
    !dueError &&
    lineDescription.trim().length > 0 &&
    Number(lineAmountMinor || 0) > 0 &&
    !submitMutation.isPending;

  return (
    <div className="flex flex-col gap-4">
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Submit an invoice</CardTitle>
          <CardDescription>
            Lands in the firm&apos;s billing inbox as &quot;needs review&quot;.
            They approve before any payment side-effects fire.
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          {!canInvoice ? (
            <p className="rounded-md border border-[var(--color-line)] px-3 py-2 text-xs text-[var(--color-warning-700)]">
              Invoice submission is disabled on your portal grant.
            </p>
          ) : null}
          <div className="grid gap-3 md:grid-cols-2">
            <div>
              <Label htmlFor="oc-inv-number">Invoice number</Label>
              <Input
                id="oc-inv-number"
                value={invoiceNumber}
                onChange={(e) => setInvoiceNumber(e.target.value)}
                placeholder="OC-2026-001"
                data-testid="portal-oc-invoice-number"
              />
            </div>
            <div>
              <Label htmlFor="oc-inv-issued">Issued on</Label>
              <Input
                id="oc-inv-issued"
                type="date"
                value={issuedOn}
                onChange={(e) => setIssuedOn(e.target.value)}
                data-testid="portal-oc-invoice-issued"
              />
            </div>
            <div>
              <Label htmlFor="oc-inv-due">Due on (optional)</Label>
              <Input
                id="oc-inv-due"
                type="date"
                value={dueOn}
                min={issuedOn || undefined}
                onChange={(e) => setDueOn(e.target.value)}
                aria-invalid={dueError ? true : undefined}
                aria-describedby={dueError ? "oc-inv-due-error" : undefined}
                data-testid="portal-oc-invoice-due"
              />
              {dueError ? (
                <p
                  id="oc-inv-due-error"
                  className="mt-1 text-xs text-[var(--color-danger-text)]"
                  data-testid="portal-oc-invoice-due-error"
                >
                  {dueError}
                </p>
              ) : null}
            </div>
            <div>
              <Label htmlFor="oc-inv-line-amount">
                Amount (paise / smallest unit)
              </Label>
              <Input
                id="oc-inv-line-amount"
                type="number"
                min={0}
                value={lineAmountMinor}
                onChange={(e) => setLineAmountMinor(e.target.value)}
                placeholder="500000"
                data-testid="portal-oc-invoice-amount"
              />
            </div>
          </div>
          <div>
            <Label htmlFor="oc-inv-line-desc">Line item description</Label>
            <Input
              id="oc-inv-line-desc"
              value={lineDescription}
              onChange={(e) => setLineDescription(e.target.value)}
              placeholder="Drafting brief — bail application"
              data-testid="portal-oc-invoice-description"
            />
          </div>

          {tasks.length > 0 ? (
            <fieldset className="flex flex-col gap-2 rounded-md border border-[var(--color-line)] p-3">
              <legend className="px-1 text-xs font-medium text-[var(--color-mute)]">
                Link to assigned tasks (optional)
              </legend>
              <div className="flex flex-wrap gap-3">
                {tasks.map((task) => {
                  const checked = linkedTaskIds.includes(task.id);
                  return (
                    <label key={task.id} className="inline-flex items-center gap-1.5 text-xs">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={(e) =>
                          setLinkedTaskIds((prev) =>
                            e.target.checked
                              ? [...prev, task.id]
                              : prev.filter((id) => id !== task.id),
                          )
                        }
                        data-testid={`portal-oc-invoice-task-${task.id}`}
                      />
                      <span>{task.title}</span>
                    </label>
                  );
                })}
              </div>
            </fieldset>
          ) : null}

          <fieldset className="grid gap-3 rounded-md border border-[var(--color-line)] p-3 md:grid-cols-2">
            <legend className="px-1 text-sm font-medium text-[var(--color-ink-2)]">
              Your billing details (printed as the supplier on the invoice)
            </legend>
            <div>
              <Label htmlFor="oc-inv-firm">Firm name</Label>
              <Input
                id="oc-inv-firm"
                value={supplier.firm}
                maxLength={255}
                onChange={(e) => editSupplier("firm", e.target.value)}
                aria-invalid={serverErrors.firm ? true : undefined}
                aria-describedby={serverErrors.firm ? "oc-inv-firm-error" : undefined}
                data-testid="portal-oc-invoice-firm"
              />
              {serverErrors.firm ? (
                <p
                  id="oc-inv-firm-error"
                  className="mt-1 text-xs text-[var(--color-danger)]"
                  data-testid="portal-oc-invoice-firm-error"
                >
                  {serverErrors.firm}
                </p>
              ) : null}
            </div>
            <div>
              <Label htmlFor="oc-inv-address">Firm address</Label>
              <Input
                id="oc-inv-address"
                value={supplier.address}
                maxLength={1000}
                onChange={(e) => editSupplier("address", e.target.value)}
                aria-invalid={serverErrors.address ? true : undefined}
                aria-describedby={serverErrors.address ? "oc-inv-address-error" : undefined}
                data-testid="portal-oc-invoice-address"
              />
              {serverErrors.address ? (
                <p
                  id="oc-inv-address-error"
                  className="mt-1 text-xs text-[var(--color-danger)]"
                  data-testid="portal-oc-invoice-address-error"
                >
                  {serverErrors.address}
                </p>
              ) : null}
            </div>
            <div>
              <Label htmlFor="oc-inv-gstin">GSTIN (optional)</Label>
              <Input
                id="oc-inv-gstin"
                value={supplier.gstin}
                maxLength={32}
                onChange={(e) => editSupplier("gstin", e.target.value)}
                onBlur={() => setBlurred((current) => ({ ...current, gstin: true }))}
                aria-invalid={identifierError("gstin") ? true : undefined}
                aria-describedby={identifierError("gstin") ? "oc-inv-gstin-error" : undefined}
                data-testid="portal-oc-invoice-gstin"
              />
              {identifierError("gstin") ? (
                <p
                  id="oc-inv-gstin-error"
                  className="mt-1 text-xs text-[var(--color-danger)]"
                  data-testid="portal-oc-invoice-gstin-error"
                >
                  {identifierError("gstin")}
                </p>
              ) : null}
            </div>
            <div>
              <Label htmlFor="oc-inv-pan">PAN (optional)</Label>
              <Input
                id="oc-inv-pan"
                value={supplier.pan}
                maxLength={16}
                onChange={(e) => editSupplier("pan", e.target.value)}
                onBlur={() => setBlurred((current) => ({ ...current, pan: true }))}
                aria-invalid={identifierError("pan") ? true : undefined}
                aria-describedby={identifierError("pan") ? "oc-inv-pan-error" : undefined}
                data-testid="portal-oc-invoice-pan"
              />
              {identifierError("pan") ? (
                <p
                  id="oc-inv-pan-error"
                  className="mt-1 text-xs text-[var(--color-danger)]"
                  data-testid="portal-oc-invoice-pan-error"
                >
                  {identifierError("pan")}
                </p>
              ) : null}
            </div>
          </fieldset>
          <div>
            <Label htmlFor="oc-inv-notes">Notes (optional)</Label>
            <Textarea
              id="oc-inv-notes"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              rows={2}
            />
          </div>
          <div className="flex justify-end">
            <Button
              type="button"
              disabled={!canSubmit}
              onClick={submitInvoice}
              data-testid="portal-oc-invoice-submit"
            >
              <CheckCircle2 className="mr-1 h-3.5 w-3.5" />
              {submitMutation.isPending ? "Submitting…" : "Submit invoice"}
            </Button>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Your submissions</CardTitle>
        </CardHeader>
        <CardContent>
          {invoicesQuery.isError ? (
            <QueryErrorState
              error={invoicesQuery.error}
              title="Could not load invoices"
              onRetry={() => invoicesQuery.refetch()}
            />
          ) : invoices.length === 0 ? (
            <EmptyState
              icon={Receipt}
              title="No invoices yet"
              description="Submit your first invoice above. The firm will see it in their billing inbox."
            />
          ) : (
            <ul className="flex flex-col gap-2">
              {invoices.map((inv) => (
                <li
                  key={inv.id}
                  className="flex flex-col gap-1 rounded-md border border-[var(--color-line)] px-3 py-2"
                  data-testid={`portal-oc-invoice-${inv.id}`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex flex-col">
                      <span className="text-sm font-medium text-[var(--color-ink)]">
                        {inv.invoice_number} ·{" "}
                        {(inv.total_amount_minor / 100).toLocaleString(undefined, {
                          minimumFractionDigits: 2,
                          maximumFractionDigits: 2,
                        })}{" "}
                        {inv.currency}
                      </span>
                      <span className="text-xs text-[var(--color-mute)]">
                        Issued {formatLegalDate(inv.issued_on)}
                        {inv.due_on ? ` · Due ${formatLegalDate(inv.due_on)}` : ""}
                        {typeof inv.amount_received_minor === "number" &&
                        inv.amount_received_minor > 0
                          ? ` · Paid ${(inv.amount_received_minor / 100).toLocaleString(undefined, {
                              minimumFractionDigits: 2,
                              maximumFractionDigits: 2,
                            })} ${inv.currency}`
                          : ""}
                      </span>
                    </div>
                    <Badge tone="neutral">{enumLabel(inv.status, INVOICE_STATUS_LABELS)}</Badge>
                  </div>
                  {inv.rejection_reason ? (
                    <p className="text-xs text-[var(--color-danger-text)]">
                      Reason: {inv.rejection_reason}
                    </p>
                  ) : null}
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

function TimeEntriesCard({ matterId }: { matterId: string }) {
  const queryClient = useQueryClient();
  const today = todayLocalDateInput();
  const [workDate, setWorkDate] = useState(today);
  const [description, setDescription] = useState("");
  const [durationMinutes, setDurationMinutes] = useState<string>("");
  const [rateAmountMinor, setRateAmountMinor] = useState<string>("");

  const entriesQuery = useQuery({
    queryKey: ["portal", "oc", "matter", matterId, "time-entries"],
    queryFn: () => fetchPortalOcTimeEntries(matterId),
    enabled: matterId.length > 0,
  });
  const submitMutation = useMutation({
    mutationFn: () =>
      submitPortalOcTimeEntry(matterId, {
        work_date: workDate,
        description: description.trim(),
        duration_minutes: Number(durationMinutes || 0),
        billable: true,
        rate_currency: "INR",
        rate_amount_minor: rateAmountMinor ? Number(rateAmountMinor) : null,
      }),
    onSuccess: async () => {
      setDescription("");
      setDurationMinutes("");
      setRateAmountMinor("");
      await queryClient.cancelQueries({
        queryKey: ["portal", "oc", "matter", matterId, "time-entries"],
        exact: true,
      });
      await queryClient.invalidateQueries({
        queryKey: ["portal", "oc", "matter", matterId, "time-entries"],
        exact: true,
      });
      toast.success("Time entry logged.");
    },
    onError: (err) => {
      toast.error(apiErrorMessage(err, "Could not log time entry."));
    },
  });
  const entries = entriesQuery.data?.entries ?? [];
  const canSubmit =
    description.trim().length > 0 &&
    Number(durationMinutes || 0) > 0 &&
    !submitMutation.isPending;

  return (
    <div className="flex flex-col gap-4">
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Log time</CardTitle>
          <CardDescription>
            Posts a time entry against this matter. The firm reviews and
            attaches it to an invoice; nothing auto-bills.
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          <div className="grid gap-3 md:grid-cols-2">
            <div>
              <Label htmlFor="oc-te-date">Work date</Label>
              <Input
                id="oc-te-date"
                type="date"
                value={workDate}
                onChange={(e) => setWorkDate(e.target.value)}
                data-testid="portal-oc-time-date"
              />
            </div>
            <div>
              <Label htmlFor="oc-te-duration">Duration (minutes)</Label>
              <Input
                id="oc-te-duration"
                type="number"
                min={1}
                value={durationMinutes}
                onChange={(e) => setDurationMinutes(e.target.value)}
                placeholder="90"
                data-testid="portal-oc-time-duration"
              />
            </div>
            <div className="md:col-span-2">
              <Label htmlFor="oc-te-desc">Description</Label>
              <Input
                id="oc-te-desc"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Reviewed client documents"
                data-testid="portal-oc-time-description"
              />
            </div>
            <div>
              <Label htmlFor="oc-te-rate">
                Hourly rate (paise / smallest unit, optional)
              </Label>
              <Input
                id="oc-te-rate"
                type="number"
                min={0}
                value={rateAmountMinor}
                onChange={(e) => setRateAmountMinor(e.target.value)}
                placeholder="500000"
              />
            </div>
          </div>
          <div className="flex justify-end">
            <Button
              type="button"
              disabled={!canSubmit}
              onClick={() => submitMutation.mutate()}
              data-testid="portal-oc-time-submit"
            >
              <Clock className="mr-1 h-3.5 w-3.5" />
              {submitMutation.isPending ? "Logging…" : "Log time"}
            </Button>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Your entries</CardTitle>
        </CardHeader>
        <CardContent>
          {entriesQuery.isError ? (
            <QueryErrorState
              error={entriesQuery.error}
              title="Could not load entries"
              onRetry={() => entriesQuery.refetch()}
            />
          ) : entries.length === 0 ? (
            <EmptyState
              icon={Clock}
              title="No time entries"
              description="Log your first time entry above."
            />
          ) : (
            <ul className="flex flex-col gap-2">
              {entries.map((te) => (
                <li
                  key={te.id}
                  className="flex items-center justify-between gap-2 rounded-md border border-[var(--color-line)] px-3 py-2"
                  data-testid={`portal-oc-te-${te.id}`}
                >
                  <div className="flex flex-col">
                    <span className="text-sm font-medium text-[var(--color-ink)]">
                      {formatLegalDate(te.work_date)} · {te.duration_minutes} min
                    </span>
                    <span className="text-xs text-[var(--color-mute)]">
                      {te.description}
                    </span>
                  </div>
                  {te.total_amount_minor ? (
                    <Badge tone="neutral">
                      {(te.total_amount_minor / 100).toLocaleString(undefined, {
                        minimumFractionDigits: 2,
                        maximumFractionDigits: 2,
                      })}{" "}
                      {te.rate_currency}
                    </Badge>
                  ) : null}
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
