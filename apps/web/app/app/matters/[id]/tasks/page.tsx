"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  CheckCircle2,
  ClipboardList,
  Loader2,
  Pencil,
  Plus,
  RotateCcw,
  TimerReset,
  Trash2,
} from "lucide-react";
import { type FormEvent, type ReactNode, useEffect, useMemo, useState } from "react";
import { useParams, useSearchParams } from "next/navigation";
import { toast } from "sonner";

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
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/Dialog";
import { EmptyState } from "@/components/ui/EmptyState";
import { Input } from "@/components/ui/Input";
import { Label } from "@/components/ui/Label";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { Textarea } from "@/components/ui/Textarea";
import {
  createMatterDeadline,
  createMatterTask,
  listMatterDeadlines,
  updateMatterDeadline,
  updateMatterTask,
  type MatterDeadlineRecord,
  type MatterTaskRecord,
} from "@/lib/api/endpoints";
import {
  deleteMatterTask,
  listCurrentCompanyUsers,
  listManagedMatterTasks,
  manageMatterTask,
} from "@/lib/api/matter-workflows";
import { apiErrorMessage } from "@/lib/api/config";
import { formatLegalDate, todayLocalDateInput } from "@/lib/dates";
import { meaningfulTextError } from "@/lib/field-validation";
import { useMatterWorkspace } from "@/lib/use-matter-workspace";
import { useSession } from "@/lib/use-session";
import { enumLabel } from "@/lib/display-labels";

type TaskForm = {
  title: string;
  due_on: string;
  priority: MatterTaskRecord["priority"];
  owner_membership_id: string;
};

type TaskEditForm = {
  title: string;
  description: string;
  due_on: string;
  priority: MatterTaskRecord["priority"];
  status: MatterTaskRecord["status"];
  owner_membership_id: string;
};

type DeadlineForm = {
  title: string;
  due_on: string;
  kind: string;
  assignee_membership_id: string;
};

type EmployeeOption = {
  membership_id: string;
  full_name: string;
  email: string;
  role?: string;
};

const PAST_DUE_DATE_ERROR =
  "Task due date cannot be in the past. Choose today or a future date.";

const ADMIN_ROLES = new Set(["admin", "owner"]);

const EMPTY_TASK: TaskForm = {
  title: "",
  due_on: "",
  priority: "medium",
  owner_membership_id: "",
};

const EMPTY_DEADLINE: DeadlineForm = {
  title: "",
  due_on: "",
  kind: "manual",
  assignee_membership_id: "",
};

function formatDate(value: string | null | undefined): string {
  if (!value) return "No date";
  return formatLegalDate(value);
}

function sourceLabel(item: MatterTaskRecord | MatterDeadlineRecord): string {
  if ("source_type" in item) {
    return item.source_type === "proceeding_intelligence"
      ? "Source-backed"
      : "User-created";
  }
  if (item.source_ref_type || item.source !== "custom") return "Source-backed";
  return "User-created";
}

function cleanPayload<T extends Record<string, string>>(value: T): T {
  return Object.fromEntries(
    Object.entries(value).map(([key, raw]) => [key, raw.trim()]),
  ) as T;
}

export default function MatterTasksPage() {
  const params = useParams<{ id: string }>();
  const matterId = params.id;
  const queryClient = useQueryClient();
  const { data: workspace } = useMatterWorkspace(matterId);
  const [taskForm, setTaskForm] = useState<TaskForm>(EMPTY_TASK);
  const [taskError, setTaskError] = useState<string | null>(null);
  const [deadlineForm, setDeadlineForm] = useState<DeadlineForm>(EMPTY_DEADLINE);
  const [editingTask, setEditingTask] = useState<MatterTaskRecord | null>(null);
  const [editForm, setEditForm] = useState<TaskEditForm>({
    title: "",
    description: "",
    due_on: "",
    priority: "medium",
    status: "todo",
    owner_membership_id: "",
  });
  const [editError, setEditError] = useState<string | null>(null);
  const [deletingTask, setDeletingTask] = useState<MatterTaskRecord | null>(null);
  const [taskAssigneeFilter, setTaskAssigneeFilter] = useState<string>("all");
  const { context: sessionContext } = useSession();
  const currentMembershipId = sessionContext?.membership.id ?? null;

  const assignees = workspace?.available_assignees ?? [];
  const isDisposed = workspace?.matter.status === "disposed";
  const todayIso = todayLocalDateInput();

  const companyUsersQuery = useQuery({
    queryKey: ["companies", "current", "users"],
    queryFn: () => listCurrentCompanyUsers(),
    enabled: Boolean(matterId) && !isDisposed,
  });

  const assigneeOptions = useMemo<EmployeeOption[]>(() => {
    const byId = new Map<string, EmployeeOption>();
    for (const member of assignees) {
      if (member.is_active) {
        byId.set(member.membership_id, {
          membership_id: member.membership_id,
          full_name: member.full_name,
          email: member.email,
          role: member.role,
        });
      }
    }
    for (const user of companyUsersQuery.data?.users ?? []) {
      if (user.membership_active && user.user_active && !byId.has(user.membership_id)) {
        byId.set(user.membership_id, {
          membership_id: user.membership_id,
          full_name: user.full_name,
          email: user.email,
          role: user.role,
        });
      }
    }
    return Array.from(byId.values()).sort((a, b) =>
      a.full_name.localeCompare(b.full_name),
    );
  }, [assignees, companyUsersQuery.data?.users]);

  const tasksQuery = useQuery({
    queryKey: ["matters", matterId, "tasks"],
    queryFn: () => listManagedMatterTasks(matterId),
    enabled: Boolean(matterId),
  });
  const deadlinesQuery = useQuery({
    queryKey: ["matters", matterId, "deadlines"],
    queryFn: () => listMatterDeadlines(matterId),
    enabled: Boolean(matterId),
  });

  async function refresh() {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ["matters", matterId, "tasks"] }),
      queryClient.invalidateQueries({ queryKey: ["matters", matterId, "deadlines"] }),
      queryClient.invalidateQueries({ queryKey: ["matters", matterId, "workspace"] }),
      // The cockpit Next action and Today list these items; refresh them so
      // Back after Complete does not offer the finished item again.
      queryClient.invalidateQueries({ queryKey: ["matter", matterId, "next-action"] }),
      queryClient.invalidateQueries({ queryKey: ["today"] }),
    ]);
  }

  const createTaskMutation = useMutation({
    mutationFn: (form: TaskForm) => {
      const payload = cleanPayload(form);
      return createMatterTask(matterId, {
        title: payload.title,
        due_on: payload.due_on || null,
        priority: payload.priority,
        owner_membership_id: payload.owner_membership_id || null,
      });
    },
    onSuccess: async () => {
      setTaskForm(EMPTY_TASK);
      setTaskError(null);
      await refresh();
      toast.success("Task created");
    },
    onError: (err) => toast.error(apiErrorMessage(err, "Could not create task.")),
  });

  const updateTaskMutation = useMutation({
    mutationFn: (input: { id: string; status: "todo" | "completed" }) =>
      updateMatterTask(matterId, input.id, { status: input.status }),
    onSuccess: refresh,
    onError: (err) => toast.error(apiErrorMessage(err, "Could not update task.")),
  });

  const editTaskMutation = useMutation({
    mutationFn: (input: { taskId: string; form: TaskEditForm }) =>
      manageMatterTask(matterId, input.taskId, {
        title: input.form.title.trim(),
        description: input.form.description.trim() || null,
        due_on: input.form.due_on || null,
        priority: input.form.priority,
        status: input.form.status,
        owner_membership_id: input.form.owner_membership_id || null,
      }),
    onSuccess: async () => {
      setEditingTask(null);
      setEditError(null);
      await refresh();
      toast.success("Task updated.");
    },
    onError: (err) => {
      const msg = apiErrorMessage(err, "Could not update task.");
      setEditError(msg);
      toast.error(msg);
    },
  });

  const reassignTaskMutation = useMutation({
    mutationFn: (input: { taskId: string; ownerMembershipId: string | null }) =>
      manageMatterTask(matterId, input.taskId, {
        owner_membership_id: input.ownerMembershipId,
      }),
    onSuccess: async () => {
      await refresh();
      toast.success("Task reassigned.");
    },
    onError: (err) => toast.error(apiErrorMessage(err, "Could not reassign task.")),
  });

  const createDeadlineMutation = useMutation({
    mutationFn: (form: DeadlineForm) => {
      const payload = cleanPayload(form);
      return createMatterDeadline(matterId, {
        source: "custom",
        kind: payload.kind || "manual",
        title: payload.title,
        due_on: payload.due_on,
        assignee_membership_id: payload.assignee_membership_id || null,
      });
    },
    onSuccess: async () => {
      setDeadlineForm(EMPTY_DEADLINE);
      await refresh();
      toast.success("Deadline created");
    },
    onError: (err) =>
      toast.error(apiErrorMessage(err, "Could not create deadline.")),
  });

  const updateDeadlineMutation = useMutation({
    mutationFn: (input: { id: string; status: MatterDeadlineRecord["status"] }) =>
      updateMatterDeadline(matterId, input.id, { status: input.status }),
    onSuccess: refresh,
    onError: (err) =>
      toast.error(apiErrorMessage(err, "Could not update deadline.")),
  });

  function submitTask(event: FormEvent) {
    event.preventDefault();
    const titleError = meaningfulTextError(taskForm.title, "Task title", {
      required: true,
      minLength: 2,
      maxLength: 255,
    });
    if (titleError) {
      setTaskError(titleError);
      toast.error(titleError);
      return;
    }
    const dueOn = taskForm.due_on.trim();
    if (dueOn && dueOn < todayIso) {
      setTaskError(PAST_DUE_DATE_ERROR);
      return;
    }
    setTaskError(null);
    createTaskMutation.mutate(taskForm);
  }

  function submitEditTask(event: FormEvent) {
    event.preventDefault();
    if (!editingTask) return;
    const titleError = meaningfulTextError(editForm.title, "Task title", {
      required: true,
      minLength: 2,
      maxLength: 255,
    });
    if (titleError) {
      setEditError(titleError);
      return;
    }
    if (editForm.description.trim()) {
      const descError = meaningfulTextError(editForm.description, "Description", {
        required: false,
        minLength: 2,
        maxLength: 4000,
      });
      if (descError) {
        setEditError(descError);
        return;
      }
    }
    const nextDueOn = editForm.due_on.trim();
    const originalDueOn = (editingTask.due_on ?? "").trim();
    if (nextDueOn && nextDueOn !== originalDueOn && nextDueOn < todayIso) {
      setEditError(PAST_DUE_DATE_ERROR);
      return;
    }
    setEditError(null);
    editTaskMutation.mutate({ taskId: editingTask.id, form: editForm });
  }

  function openEditDialog(task: MatterTaskRecord) {
    setEditingTask(task);
    setEditError(null);
    setEditForm({
      title: task.title,
      description: task.description ?? "",
      due_on: task.due_on ?? "",
      priority: task.priority,
      status: task.status,
      owner_membership_id: task.owner_membership_id ?? "",
    });
  }

  function submitDeadline(event: FormEvent) {
    event.preventDefault();
    createDeadlineMutation.mutate(deadlineForm);
  }

  const tasks = tasksQuery.data?.tasks ?? [];
  const deadlines = deadlinesQuery.data?.deadlines ?? [];

  // ?task=<id> / ?deadline=<id> come from Today and the cockpit "Next action"
  // Open link: scroll to the item, focus it and mark it (Nov 24 workbook row 2).
  const searchParams = useSearchParams();
  const focusTaskId = searchParams.get("task");
  const focusDeadlineId = focusTaskId ? null : searchParams.get("deadline");
  const focusKind = focusTaskId ? "task" : focusDeadlineId ? "deadline" : null;
  const focusItemId = focusTaskId ?? focusDeadlineId;
  const focusLoaded = focusKind === "task" ? tasksQuery.isSuccess : focusKind === "deadline" ? deadlinesQuery.isSuccess : false;
  const focusFound =
    focusKind === "task"
      ? tasks.some((task) => task.id === focusItemId)
      : focusKind === "deadline"
        ? deadlines.some((deadline) => deadline.id === focusItemId)
        : false;
  const focusElementId = focusKind && focusItemId ? `${focusKind}-${focusItemId}` : null;
  useEffect(() => {
    if (!focusElementId || !focusFound) return;
    const element = document.getElementById(focusElementId);
    if (!element) return;
    element.scrollIntoView?.({ block: "center" });
    element.focus({ preventScroll: true });
  }, [focusElementId, focusFound]);

  return (
    <div className="grid gap-5 xl:grid-cols-2">
      {focusKind && focusLoaded && !focusFound ? (
        <p
          role="status"
          className="rounded-md border border-[var(--color-line)] px-3 py-2 text-sm text-[var(--color-warning-700)] xl:col-span-2"
          data-testid="matter-tasks-focus-missing"
        >
          The {focusKind} you opened is no longer on this matter. It may have been removed.
        </p>
      ) : null}
      <Card>
        <CardHeader>
          <CardTitle>Tasks</CardTitle>
          <CardDescription>Open work and source-backed action items.</CardDescription>
        </CardHeader>
        <CardContent className="@container flex flex-col gap-5">
          {isDisposed ? (
            <p
              className="rounded-md border border-[var(--color-line)] bg-[var(--color-bg-2)] px-3 py-2 text-sm text-[var(--color-mute)]"
              data-testid="disposed-task-write-guard"
            >
              This matter is disposed. Its tasks are retained as history and cannot be
              created, changed, or reopened.
            </p>
          ) : (
          <form className="grid min-w-0 gap-3 @md:grid-cols-2 @2xl:grid-cols-[minmax(12rem,1fr)_10rem_9rem_auto]" noValidate onSubmit={submitTask}>
            <Field label="Task" className="@md:col-span-2 @2xl:col-span-1">
              <Input
                value={taskForm.title}
                onChange={(event) => {
                  setTaskError(null);
                  setTaskForm((current) => ({ ...current, title: event.target.value }));
                }}
                placeholder="Prepare reply affidavit"
                required
              />
            </Field>
            <Field label="Due">
              <Input
                type="date"
                min={todayIso}
                value={taskForm.due_on}
                onChange={(event) => {
                  setTaskError(null);
                  setTaskForm((current) => ({ ...current, due_on: event.target.value }));
                }}
              />
            </Field>
            <Field label="Priority">
              <select
                className="h-10 rounded-md border border-[var(--color-line)] bg-white px-3 text-sm"
                value={taskForm.priority}
                onChange={(event) =>
                  setTaskForm((current) => ({
                    ...current,
                    priority: event.target.value as MatterTaskRecord["priority"],
                  }))
                }
              >
                <option value="low">Low</option>
                <option value="medium">Medium</option>
                <option value="high">High</option>
                <option value="urgent">Urgent</option>
              </select>
            </Field>
            <Button
              className="self-end"
              type="submit"
              disabled={createTaskMutation.isPending}
            >
              <Plus className="h-4 w-4" aria-hidden /> Add
            </Button>
            <Field label="Owner" className="@2xl:col-span-3">
              <select
                className="h-10 rounded-md border border-[var(--color-line)] bg-white px-3 text-sm"
                value={taskForm.owner_membership_id}
                onChange={(event) =>
                  setTaskForm((current) => ({
                    ...current,
                    owner_membership_id: event.target.value,
                  }))
                }
              >
                <option value="">Unassigned</option>
                {assigneeOptions.map((member) => (
                  <option key={member.membership_id} value={member.membership_id}>
                    {member.full_name}
                  </option>
                ))}
              </select>
            </Field>
            {taskError ? (
              <p
                role="alert"
                data-testid="create-task-error"
                className="text-xs text-[var(--color-danger-text)] @md:col-span-2 @2xl:col-span-4"
              >
                {taskError}
              </p>
            ) : null}
          </form>
          )}

          {tasksQuery.isPending ? (
            <p className="text-sm text-[var(--color-mute)]">Loading tasks...</p>
          ) : tasks.length === 0 ? (
            <EmptyState
              icon={ClipboardList}
              title="No tasks"
              description="Add the first matter task above."
            />
          ) : (() => {
            const myCount = currentMembershipId
              ? tasks.filter((t) => t.owner_membership_id === currentMembershipId).length
              : 0;
            const unassignedCount = tasks.filter((t) => !t.owner_membership_id).length;
            const visibleTasks = tasks.filter((task) => {
              if (taskAssigneeFilter === "all") return true;
              if (taskAssigneeFilter === "mine") {
                return Boolean(
                  currentMembershipId && task.owner_membership_id === currentMembershipId,
                );
              }
              if (taskAssigneeFilter === "unassigned") {
                return !task.owner_membership_id;
              }
              return task.owner_membership_id === taskAssigneeFilter;
            });
            return (
              <div className="flex flex-col gap-3">
                <div
                  className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--color-line-2)] pb-3"
                  data-testid="matter-tasks-assignee-filter"
                >
                  <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Filter tasks by assignee">
                    <Button
                      type="button"
                      size="sm"
                      variant={taskAssigneeFilter === "all" ? "primary" : "outline"}
                      aria-pressed={taskAssigneeFilter === "all"}
                      data-testid="matter-tasks-filter-all"
                      onClick={() => setTaskAssigneeFilter("all")}
                    >
                      All tasks ({tasks.length})
                    </Button>
                    {currentMembershipId ? (
                      <Button
                        type="button"
                        size="sm"
                        variant={taskAssigneeFilter === "mine" ? "primary" : "outline"}
                        aria-pressed={taskAssigneeFilter === "mine"}
                        data-testid="matter-tasks-filter-mine"
                        onClick={() => setTaskAssigneeFilter("mine")}
                      >
                        Assigned to me ({myCount})
                      </Button>
                    ) : null}
                    <Button
                      type="button"
                      size="sm"
                      variant={taskAssigneeFilter === "unassigned" ? "primary" : "outline"}
                      aria-pressed={taskAssigneeFilter === "unassigned"}
                      data-testid="matter-tasks-filter-unassigned"
                      onClick={() => setTaskAssigneeFilter("unassigned")}
                    >
                      Unassigned ({unassignedCount})
                    </Button>
                  </div>
                  {assigneeOptions.length > 0 ? (
                    <label className="flex items-center gap-1.5 text-xs text-[var(--color-mute)]">
                      <span>Member</span>
                      <select
                        aria-label="Filter tasks by member"
                        data-testid="matter-tasks-filter-member"
                        className="h-9 rounded-md border border-[var(--color-line)] bg-[var(--color-surface)] px-2 text-xs text-[var(--color-ink)]"
                        value={
                          taskAssigneeFilter === "all" ||
                          taskAssigneeFilter === "mine" ||
                          taskAssigneeFilter === "unassigned"
                            ? ""
                            : taskAssigneeFilter
                        }
                        onChange={(event) =>
                          setTaskAssigneeFilter(event.target.value || "all")
                        }
                      >
                        <option value="">Any assignee</option>
                        {assigneeOptions.map((member) => (
                          <option key={member.membership_id} value={member.membership_id}>
                            {member.full_name}
                          </option>
                        ))}
                      </select>
                    </label>
                  ) : null}
                </div>
                {visibleTasks.length === 0 ? (
                  <div
                    className="flex flex-col items-start gap-2 rounded-lg border border-[var(--color-line)] bg-[var(--color-bg-2)] p-4 text-sm text-[var(--color-mute)]"
                    data-testid="matter-tasks-filter-empty"
                  >
                    <p>No tasks match the selected assignee filter.</p>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => setTaskAssigneeFilter("all")}
                    >
                      Show all tasks
                    </Button>
                  </div>
                ) : (
                  <ul className="flex flex-col gap-3">
                    {visibleTasks.map((task) => (
                      <TaskRow
                        key={task.id}
                        task={task}
                        todayIso={todayIso}
                        isDisposed={isDisposed}
                        assigneeOptions={assigneeOptions}
                        focused={focusKind === "task" && task.id === focusItemId}
                        onToggle={() =>
                          updateTaskMutation.mutate({
                            id: task.id,
                            status: task.status === "completed" ? "todo" : "completed",
                          })
                        }
                        onEdit={() => openEditDialog(task)}
                        onDelete={() => setDeletingTask(task)}
                        onReassign={(ownerMembershipId) =>
                          reassignTaskMutation.mutate({
                            taskId: task.id,
                            ownerMembershipId,
                          })
                        }
                        busy={
                          updateTaskMutation.isPending ||
                          reassignTaskMutation.isPending
                        }
                      />
                    ))}
                  </ul>
                )}
              </div>
            );
          })()}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Deadlines</CardTitle>
          <CardDescription>Manual and source-backed matter deadlines.</CardDescription>
        </CardHeader>
        <CardContent className="@container flex flex-col gap-5">
          {isDisposed ? (
            <p
              className="rounded-md border border-[var(--color-line)] bg-[var(--color-bg-2)] px-3 py-2 text-sm text-[var(--color-mute)]"
              data-testid="disposed-deadline-write-guard"
            >
              This matter is disposed. Its deadlines are retained as history and cannot
              be created or changed.
            </p>
          ) : (
          <form
            className="grid min-w-0 gap-3 @md:grid-cols-2 @2xl:grid-cols-[minmax(12rem,1fr)_10rem_9rem_auto]"
            onSubmit={submitDeadline}
          >
            <Field label="Deadline" className="@md:col-span-2 @2xl:col-span-1">
              <Input
                value={deadlineForm.title}
                onChange={(event) =>
                  setDeadlineForm((current) => ({
                    ...current,
                    title: event.target.value,
                  }))
                }
                placeholder="File rejoinder"
                required
              />
            </Field>
            <Field label="Due">
              <Input
                type="date"
                value={deadlineForm.due_on}
                onChange={(event) =>
                  setDeadlineForm((current) => ({
                    ...current,
                    due_on: event.target.value,
                  }))
                }
                required
              />
            </Field>
            <Field label="Kind">
              <Input
                value={deadlineForm.kind}
                onChange={(event) =>
                  setDeadlineForm((current) => ({
                    ...current,
                    kind: event.target.value,
                  }))
                }
              />
            </Field>
            <Button
              className="self-end"
              type="submit"
              disabled={createDeadlineMutation.isPending}
            >
              <Plus className="h-4 w-4" aria-hidden /> Add
            </Button>
            <Field label="Assignee" className="@2xl:col-span-3">
              <select
                className="h-10 rounded-md border border-[var(--color-line)] bg-white px-3 text-sm"
                value={deadlineForm.assignee_membership_id}
                onChange={(event) =>
                  setDeadlineForm((current) => ({
                    ...current,
                    assignee_membership_id: event.target.value,
                  }))
                }
              >
                <option value="">Unassigned</option>
                {assigneeOptions.map((member) => (
                  <option key={member.membership_id} value={member.membership_id}>
                    {member.full_name}
                  </option>
                ))}
              </select>
            </Field>
          </form>
          )}

          {deadlinesQuery.isPending ? (
            <p className="text-sm text-[var(--color-mute)]">Loading deadlines...</p>
          ) : deadlines.length === 0 ? (
            <EmptyState
              icon={TimerReset}
              title="No deadlines"
              description="Add the first matter deadline above."
            />
          ) : (
            <ul className="flex flex-col gap-3">
              {deadlines.map((deadline) => (
                <DeadlineRow
                  key={deadline.id}
                  deadline={deadline}
                  focused={focusKind === "deadline" && deadline.id === focusItemId}
                  onToggle={() =>
                    updateDeadlineMutation.mutate({
                      id: deadline.id,
                      status: deadline.status === "done" ? "open" : "done",
                    })
                  }
                  busy={updateDeadlineMutation.isPending}
                />
              ))}
            </ul>
          )}
        </CardContent>
      </Card>

      {editingTask ? (
        <Dialog
          open
          onOpenChange={(open) => {
            if (!open) {
              setEditingTask(null);
              setEditError(null);
            }
          }}
        >
          <DialogContent className="max-w-md" data-testid="edit-task-dialog">
            <DialogHeader>
              <DialogTitle>Edit task</DialogTitle>
              <DialogDescription>
                Update task details, due date, priority, status, or assigned employee.
              </DialogDescription>
            </DialogHeader>
            <form className="flex flex-col gap-3" noValidate onSubmit={submitEditTask}>
              <div>
                <Label htmlFor="edit-task-title">Title</Label>
                <Input
                  id="edit-task-title"
                  value={editForm.title}
                  onChange={(event) =>
                    setEditForm((current) => ({ ...current, title: event.target.value }))
                  }
                  required
                  data-testid="edit-task-title"
                />
              </div>
              <div>
                <Label htmlFor="edit-task-description">Description</Label>
                <Textarea
                  id="edit-task-description"
                  rows={3}
                  value={editForm.description}
                  onChange={(event) =>
                    setEditForm((current) => ({
                      ...current,
                      description: event.target.value,
                    }))
                  }
                  data-testid="edit-task-description"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <Label htmlFor="edit-task-due">Due date</Label>
                  <Input
                    id="edit-task-due"
                    type="date"
                    min={
                      editingTask.due_on && editingTask.due_on.slice(0, 10) < todayIso
                        ? undefined
                        : todayIso
                    }
                    value={editForm.due_on}
                    onChange={(event) => {
                      setEditError(null);
                      setEditForm((current) => ({ ...current, due_on: event.target.value }));
                    }}
                    data-testid="edit-task-due"
                  />
                </div>
                <div>
                  <Label htmlFor="edit-task-priority">Priority</Label>
                  <select
                    id="edit-task-priority"
                    className="h-10 w-full rounded-md border border-[var(--color-line)] bg-white px-3 text-sm"
                    value={editForm.priority}
                    onChange={(event) =>
                      setEditForm((current) => ({
                        ...current,
                        priority: event.target.value as MatterTaskRecord["priority"],
                      }))
                    }
                    data-testid="edit-task-priority"
                  >
                    <option value="low">Low</option>
                    <option value="medium">Medium</option>
                    <option value="high">High</option>
                    <option value="urgent">Urgent</option>
                  </select>
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <Label htmlFor="edit-task-status">Status</Label>
                  <select
                    id="edit-task-status"
                    className="h-10 w-full rounded-md border border-[var(--color-line)] bg-white px-3 text-sm"
                    value={editForm.status}
                    onChange={(event) =>
                      setEditForm((current) => ({
                        ...current,
                        status: event.target.value as MatterTaskRecord["status"],
                      }))
                    }
                    data-testid="edit-task-status"
                  >
                    <option value="todo">To do</option>
                    <option value="in_progress">In progress</option>
                    <option value="blocked">Blocked</option>
                    <option value="completed">Completed</option>
                  </select>
                </div>
                <div>
                  <Label htmlFor="edit-task-assignee">Assignee</Label>
                  <select
                    id="edit-task-assignee"
                    className="h-10 w-full rounded-md border border-[var(--color-line)] bg-white px-3 text-sm"
                    value={editForm.owner_membership_id}
                    onChange={(event) =>
                      setEditForm((current) => ({
                        ...current,
                        owner_membership_id: event.target.value,
                      }))
                    }
                    data-testid="edit-task-assignee"
                  >
                    <option value="">Unassigned</option>
                    {assigneeOptions.map((member) => (
                      <option key={member.membership_id} value={member.membership_id}>
                        {member.full_name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
              {editError ? (
                <p role="alert" className="text-xs text-[var(--color-danger-text)]">
                  {editError}
                </p>
              ) : null}
              <DialogFooter>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setEditingTask(null)}
                  disabled={editTaskMutation.isPending}
                >
                  Cancel
                </Button>
                <Button
                  type="submit"
                  disabled={editTaskMutation.isPending}
                  data-testid="edit-task-submit"
                >
                  {editTaskMutation.isPending ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> Saving…
                    </>
                  ) : (
                    "Save changes"
                  )}
                </Button>
              </DialogFooter>
            </form>
          </DialogContent>
        </Dialog>
      ) : null}

      {deletingTask ? (
        <ConfirmDialog
          open
          onOpenChange={(open) => {
            if (!open) setDeletingTask(null);
          }}
          title={`Delete task "${deletingTask.title}"?`}
          description="This permanently removes the task from the matter. This action cannot be undone."
          confirmLabel="Delete task"
          pendingLabel="Deleting…"
          onConfirm={async () => {
            await deleteMatterTask(matterId, deletingTask.id);
            await refresh();
            toast.success("Task deleted.");
          }}
          errorFallback="Could not delete task."
          testId="matter-task-delete-dialog"
        />
      ) : null}
    </div>
  );
}

function Field({
  label,
  children,
  className,
}: {
  label: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <Label className={`flex flex-col gap-1 text-xs font-medium ${className ?? ""}`}>
      <span>{label}</span>
      {children}
    </Label>
  );
}

function TaskRow({
  task,
  todayIso,
  isDisposed,
  assigneeOptions,
  onToggle,
  onEdit,
  onDelete,
  onReassign,
  busy,
  focused,
}: {
  task: MatterTaskRecord;
  todayIso: string;
  isDisposed: boolean;
  assigneeOptions: EmployeeOption[];
  onToggle: () => void;
  onEdit: () => void;
  onDelete: () => void;
  onReassign: (ownerMembershipId: string | null) => void;
  busy: boolean;
  focused?: boolean;
}) {
  const completed = task.status === "completed";
  const cancelled = task.status === "cancelled";
  const isUserCreated = task.source_type !== "proceeding_intelligence";
  const dueDay = task.due_on?.slice(0, 10) ?? "";
  const isOverdue = Boolean(dueDay && dueDay < todayIso);
  const ownerOption = task.owner_membership_id
    ? assigneeOptions.find((member) => member.membership_id === task.owner_membership_id)
    : undefined;
  const ownerIsAdmin = Boolean(
    ownerOption?.role && ADMIN_ROLES.has(ownerOption.role.toLowerCase()),
  );

  return (
    <li
      id={`task-${task.id}`}
      tabIndex={focused ? -1 : undefined}
      aria-current={focused ? "true" : undefined}
      data-testid={`matter-task-${task.id}`}
      className={focusedRowClass(focused)}
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-sm font-semibold text-[var(--color-ink)]">{task.title}</h3>
            <StatusBadge status={task.status} />
          </div>
          <p className="mt-1 text-xs text-[var(--color-mute)]">
            {formatDate(task.due_on)} - {task.owner_name ?? "Unassigned"} -{" "}
            {enumLabel(task.priority)}
          </p>
          <p className="mt-1 text-xs text-[var(--color-mute-2)]">
            {sourceLabel(task)}
            {task.source_label ? ` - ${enumLabel(task.source_label)}` : ""}
          </p>
          {!isDisposed && !cancelled && !completed ? (
            isOverdue ? (
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <span
                  className="text-xs font-medium text-[var(--color-warning-800)]"
                  data-testid={`matter-task-due-reassigned-${task.id}`}
                >
                  {ownerIsAdmin && task.owner_name
                    ? `Overdue — automatically reassigned to Admin (${task.owner_name}).`
                    : "Overdue — escalated to Admin."}{" "}
                  Extend due date to reassign.
                </span>
              </div>
            ) : isUserCreated ? (
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <label className="text-xs font-medium text-[var(--color-mute)]">
                  Reassign:
                  <select
                    aria-label={`Reassign task ${task.title}`}
                    data-testid={`matter-task-reassign-${task.id}`}
                    className="ml-1.5 h-8 rounded-md border border-[var(--color-line)] bg-white px-2 text-xs text-[var(--color-ink)]"
                    value={task.owner_membership_id ?? ""}
                    disabled={busy}
                    onChange={(event) => onReassign(event.target.value || null)}
                  >
                    <option value="">Unassigned</option>
                    {assigneeOptions.map((member) => (
                      <option key={member.membership_id} value={member.membership_id}>
                        {member.full_name}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
            ) : null
          ) : null}
        </div>
        {!cancelled && !isDisposed ? (
          <div className="flex flex-wrap items-center gap-1.5">
            <IconButton
              type="button"
              size="sm"
              variant="outline"
              onClick={onEdit}
              disabled={busy}
              label={`Edit task ${task.title}`}
              data-testid={`matter-task-edit-${task.id}`}
            >
              <Pencil className="h-3.5 w-3.5" aria-hidden />
            </IconButton>
            <IconButton
              type="button"
              size="sm"
              variant="outline"
              onClick={onDelete}
              disabled={busy}
              label={`Delete task ${task.title}`}
              className="border-[var(--color-danger-200)] text-[var(--color-danger-700)] hover:border-[var(--color-danger-300)] hover:text-[var(--color-danger-800)]"
              data-testid={`matter-task-delete-${task.id}`}
            >
              <Trash2 className="h-3.5 w-3.5" aria-hidden />
            </IconButton>
            <Button size="sm" variant="outline" onClick={onToggle} disabled={busy}>
              {completed ? (
                <RotateCcw className="h-4 w-4" aria-hidden />
              ) : (
                <CheckCircle2 className="h-4 w-4" aria-hidden />
              )}
              {completed ? "Reopen" : "Complete"}
            </Button>
          </div>
        ) : null}
      </div>
    </li>
  );
}

function DeadlineRow({
  deadline,
  onToggle,
  busy,
  focused,
}: {
  deadline: MatterDeadlineRecord;
  onToggle: () => void;
  busy: boolean;
  focused?: boolean;
}) {
  const done = deadline.status === "done";
  const cancelled = deadline.status === "cancelled";
  return (
    <li
      id={`deadline-${deadline.id}`}
      tabIndex={focused ? -1 : undefined}
      aria-current={focused ? "true" : undefined}
      data-testid={`matter-deadline-${deadline.id}`}
      className={focusedRowClass(focused)}
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-sm font-semibold text-[var(--color-ink)]">
              {deadline.title}
            </h3>
            <StatusBadge status={deadline.status} />
          </div>
          <p className="mt-1 text-xs text-[var(--color-mute)]">
            {formatDate(deadline.due_on)} - {enumLabel(deadline.kind)}
          </p>
          <p className="mt-1 text-xs text-[var(--color-mute-2)]">
            {sourceLabel(deadline)}
            {deadline.source_ref_type ? ` - ${enumLabel(deadline.source_ref_type)}` : ""}
          </p>
        </div>
        {!cancelled ? (
        <Button size="sm" variant="outline" onClick={onToggle} disabled={busy}>
          {done ? (
            <RotateCcw className="h-4 w-4" aria-hidden />
          ) : (
            <CheckCircle2 className="h-4 w-4" aria-hidden />
          )}
          {done ? "Reopen" : "Complete"}
        </Button>
        ) : null}
      </div>
    </li>
  );
}

function focusedRowClass(focused: boolean | undefined): string {
  return focused
    ? "rounded-lg border-2 border-[var(--color-brand-500)] bg-[var(--color-bg)] p-3 outline-none scroll-mt-24"
    : "rounded-lg border border-[var(--color-line)] bg-[var(--color-bg)] p-3";
}
