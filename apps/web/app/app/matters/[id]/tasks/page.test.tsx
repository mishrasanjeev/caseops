import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { todayLocalDateInput } from "@/lib/dates";

function offsetDateIso(daysOffset: number): string {
  const [y, m, d] = todayLocalDateInput().split("-").map(Number);
  const dt = new Date(y, m - 1, d + daysOffset);
  const yyyy = dt.getFullYear();
  const mm = String(dt.getMonth() + 1).padStart(2, "0");
  const dd = String(dt.getDate()).padStart(2, "0");
  return `${yyyy}-${mm}-${dd}`;
}

const {
  createMatterDeadlineMock,
  createMatterTaskMock,
  deleteMatterTaskMock,
  listCurrentCompanyUsersMock,
  listManagedMatterTasksMock,
  listMatterDeadlinesMock,
  manageMatterTaskMock,
  updateMatterDeadlineMock,
  updateMatterTaskMock,
  useMatterWorkspaceMock,
} = vi.hoisted(() => ({
  createMatterDeadlineMock: vi.fn(),
  createMatterTaskMock: vi.fn(),
  deleteMatterTaskMock: vi.fn(),
  listCurrentCompanyUsersMock: vi.fn(),
  listManagedMatterTasksMock: vi.fn(),
  listMatterDeadlinesMock: vi.fn(),
  manageMatterTaskMock: vi.fn(),
  updateMatterDeadlineMock: vi.fn(),
  updateMatterTaskMock: vi.fn(),
  useMatterWorkspaceMock: vi.fn(),
}));

vi.mock("@/lib/api/endpoints", () => ({
  createMatterDeadline: createMatterDeadlineMock,
  createMatterTask: createMatterTaskMock,
  listMatterDeadlines: listMatterDeadlinesMock,
  updateMatterDeadline: updateMatterDeadlineMock,
  updateMatterTask: updateMatterTaskMock,
}));

vi.mock("@/lib/api/matter-workflows", () => ({
  deleteMatterTask: deleteMatterTaskMock,
  listCurrentCompanyUsers: listCurrentCompanyUsersMock,
  listManagedMatterTasks: listManagedMatterTasksMock,
  manageMatterTask: manageMatterTaskMock,
}));

vi.mock("@/lib/use-matter-workspace", () => ({
  useMatterWorkspace: useMatterWorkspaceMock,
}));

const navigation = vi.hoisted(() => ({ search: new URLSearchParams() }));

vi.mock("next/navigation", () => ({
  useParams: () => ({ id: "m-1" }),
  useSearchParams: () => navigation.search,
}));

vi.mock("sonner", () => ({
  toast: { error: vi.fn(), success: vi.fn() },
}));

import MatterTasksPage from "@/app/app/matters/[id]/tasks/page";

function withClient(children: ReactNode) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

const WORKSPACE = {
  matter: { id: "m-1", title: "Matter", matter_code: "M-1", status: "intake" },
  assignee: null,
  available_assignees: [
    {
      membership_id: "mem-1",
      user_id: "u-1",
      full_name: "Aditi Associate",
      email: "aditi@example.com",
      role: "member",
      is_active: true,
    },
  ],
  hearings: [],
  attachments: [],
  invoices: [],
  time_entries: [],
  activity: [],
  tasks: [],
  notes: [],
  court_orders: [],
  cause_list_entries: [],
};

const TASKS = {
  matter_id: "m-1",
  tasks: [
    {
      id: "task-1",
      matter_id: "m-1",
      created_by_membership_id: "mem-owner",
      created_by_name: "Owner",
      owner_membership_id: "mem-1",
      owner_name: "Aditi Associate",
      title: "Draft rejoinder",
      description: null,
      due_on: "2026-05-20",
      status: "todo",
      priority: "high",
      source_type: "user",
      source_ref_id: null,
      source_label: null,
      completed_at: null,
      created_at: "2026-05-16T00:00:00Z",
      updated_at: "2026-05-16T00:00:00Z",
    },
    {
      id: "task-2",
      matter_id: "m-1",
      created_by_membership_id: null,
      created_by_name: null,
      owner_membership_id: null,
      owner_name: null,
      title: "File reply affidavit",
      description: null,
      due_on: "2026-05-21",
      status: "todo",
      priority: "medium",
      source_type: "proceeding_intelligence",
      source_ref_id: "signal-1",
      source_label: "reply_affidavit_deadline",
      completed_at: null,
      created_at: "2026-05-16T00:00:00Z",
      updated_at: "2026-05-16T00:00:00Z",
    },
  ],
};

const DEADLINES = {
  matter_id: "m-1",
  deadlines: [
    {
      id: "deadline-1",
      matter_id: "m-1",
      source: "proceeding",
      kind: "reply_due",
      title: "Reply affidavit due",
      notes: null,
      due_on: "2026-05-21",
      status: "open",
      assignee_membership_id: null,
      source_ref_type: "matter_proceeding_signal",
      source_ref_id: "signal-1",
      created_by_membership_id: null,
      completed_at: null,
      created_at: "2026-05-16T00:00:00Z",
      updated_at: "2026-05-16T00:00:00Z",
    },
  ],
};

describe("MatterTasksPage", () => {
  beforeEach(() => {
    useMatterWorkspaceMock.mockReset();
    listManagedMatterTasksMock.mockReset();
    listCurrentCompanyUsersMock.mockReset();
    manageMatterTaskMock.mockReset();
    deleteMatterTaskMock.mockReset();
    listMatterDeadlinesMock.mockReset();
    createMatterTaskMock.mockReset();
    createMatterDeadlineMock.mockReset();
    updateMatterTaskMock.mockReset();
    updateMatterDeadlineMock.mockReset();

    useMatterWorkspaceMock.mockReturnValue({ data: WORKSPACE });
    listManagedMatterTasksMock.mockResolvedValue(TASKS);
    listCurrentCompanyUsersMock.mockResolvedValue({
      company_id: "c-1",
      company_slug: "firm",
      users: [
        {
          membership_id: "mem-1",
          role: "member",
          membership_active: true,
          user_id: "u-1",
          email: "aditi@example.com",
          full_name: "Aditi Associate",
          user_active: true,
          created_at: "2026-01-01T00:00:00Z",
        },
        {
          membership_id: "mem-2",
          role: "partner",
          membership_active: true,
          user_id: "u-2",
          email: "rohan@example.com",
          full_name: "Rohan Partner",
          user_active: true,
          created_at: "2026-01-01T00:00:00Z",
        },
      ],
    });
    manageMatterTaskMock.mockResolvedValue(TASKS.tasks[0]);
    deleteMatterTaskMock.mockResolvedValue({ deleted: true, task_id: "task-1" });
    listMatterDeadlinesMock.mockResolvedValue(DEADLINES);
    createMatterTaskMock.mockResolvedValue(TASKS.tasks[0]);
    createMatterDeadlineMock.mockResolvedValue(DEADLINES.deadlines[0]);
    updateMatterTaskMock.mockResolvedValue({
      ...TASKS.tasks[0],
      status: "completed",
      completed_at: "2026-05-16T01:00:00Z",
    });
    updateMatterDeadlineMock.mockResolvedValue({
      ...DEADLINES.deadlines[0],
      status: "done",
      completed_at: "2026-05-16T01:00:00Z",
    });
  });

  it("renders user-created and source-backed tasks and deadlines", async () => {
    render(withClient(<MatterTasksPage />));

    expect(await screen.findByText("Draft rejoinder")).toBeInTheDocument();
    expect(screen.getByText("File reply affidavit")).toBeInTheDocument();
    expect(screen.getByText("Reply affidavit due")).toBeInTheDocument();
    expect(screen.getAllByText(/Aditi Associate/).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/Source-backed/)).toHaveLength(2);
  });

  it("creates user-controlled task and deadline records", async () => {
    render(withClient(<MatterTasksPage />));

    fireEvent.change(await screen.findByPlaceholderText("Prepare reply affidavit"), {
      target: { value: "Prepare list of dates" },
    });
    fireEvent.change(screen.getAllByLabelText("Due")[0], {
      target: { value: "2028-05-22" },
    });
    fireEvent.change(screen.getByLabelText("Owner"), {
      target: { value: "mem-1" },
    });
    fireEvent.click(screen.getAllByRole("button", { name: "Add" })[0]);

    await waitFor(() =>
      expect(createMatterTaskMock).toHaveBeenCalledWith(
        "m-1",
        expect.objectContaining({
          title: "Prepare list of dates",
          due_on: "2028-05-22",
          owner_membership_id: "mem-1",
        }),
      ),
    );

    fireEvent.change(screen.getByPlaceholderText("File rejoinder"), {
      target: { value: "File affidavit" },
    });
    fireEvent.change(screen.getAllByLabelText("Due")[1], {
      target: { value: "2026-05-23" },
    });
    fireEvent.click(screen.getAllByRole("button", { name: "Add" })[1]);

    await waitFor(() =>
      expect(createMatterDeadlineMock).toHaveBeenCalledWith(
        "m-1",
        expect.objectContaining({
          source: "custom",
          title: "File affidavit",
          due_on: "2026-05-23",
        }),
      ),
    );
  });

  it("uses existing update endpoints for complete actions", async () => {
    render(withClient(<MatterTasksPage />));

    await screen.findByText("Draft rejoinder");
    const completeButtons = screen.getAllByRole("button", { name: "Complete" });
    fireEvent.click(completeButtons[0]);
    fireEvent.click(completeButtons[completeButtons.length - 1]);

    await waitFor(() =>
      expect(updateMatterTaskMock).toHaveBeenCalledWith("m-1", "task-1", {
        status: "completed",
      }),
    );
    await waitFor(() =>
      expect(updateMatterDeadlineMock).toHaveBeenCalledWith(
        "m-1",
        "deadline-1",
        { status: "done" },
      ),
    );
  });

  it("keeps disposal-cancelled work read-only and hides operational create forms", async () => {
    useMatterWorkspaceMock.mockReturnValue({
      data: {
        ...WORKSPACE,
        matter: { ...WORKSPACE.matter, status: "disposed" },
      },
    });
    listManagedMatterTasksMock.mockResolvedValue({
      matter_id: "m-1",
      tasks: [
        {
          ...TASKS.tasks[0],
          status: "cancelled",
          title: "Cancelled on disposal",
        },
      ],
    });
    listMatterDeadlinesMock.mockResolvedValue({
      matter_id: "m-1",
      deadlines: [
        {
          ...DEADLINES.deadlines[0],
          status: "cancelled",
          title: "Cancelled deadline on disposal",
        },
      ],
    });

    render(withClient(<MatterTasksPage />));

    expect(await screen.findByText("Cancelled on disposal")).toBeInTheDocument();
    expect(screen.getByText("Cancelled deadline on disposal")).toBeInTheDocument();
    expect(screen.getByTestId("disposed-task-write-guard")).toBeInTheDocument();
    expect(screen.getByTestId("disposed-deadline-write-guard")).toBeInTheDocument();
    expect(screen.queryByPlaceholderText("Prepare reply affidavit")).not.toBeInTheDocument();
    expect(screen.queryByPlaceholderText("File rejoinder")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Complete" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Reopen" })).not.toBeInTheDocument();
  });

  it("BUG-018: supports Edit pencil modal, Delete with ConfirmDialog, and Reassign dropdown before due date", async () => {
    listManagedMatterTasksMock.mockResolvedValue({
      matter_id: "m-1",
      tasks: [
        {
          ...TASKS.tasks[0],
          due_on: "2028-11-20",
        },
      ],
    });
    render(withClient(<MatterTasksPage />));

    expect(await screen.findByText("Draft rejoinder")).toBeInTheDocument();
    expect(screen.getByText(/20-11-2028/)).toBeInTheDocument();

    // Reassign before due date
    const reassign = await screen.findByTestId("matter-task-reassign-task-1");
    await waitFor(() =>
      expect(screen.getAllByRole("option", { name: "Rohan Partner" }).length).toBeGreaterThan(0),
    );
    fireEvent.change(reassign, { target: { value: "mem-2" } });
    await waitFor(() =>
      expect(manageMatterTaskMock).toHaveBeenCalledWith("m-1", "task-1", {
        owner_membership_id: "mem-2",
      }),
    );

    // Edit pencil modal
    fireEvent.click(screen.getByTestId("matter-task-edit-task-1"));
    const titleInput = await screen.findByTestId("edit-task-title");
    fireEvent.change(titleInput, { target: { value: "Draft amended rejoinder" } });
    fireEvent.click(screen.getByTestId("edit-task-submit"));
    await waitFor(() =>
      expect(manageMatterTaskMock).toHaveBeenCalledWith(
        "m-1",
        "task-1",
        expect.objectContaining({ title: "Draft amended rejoinder" }),
      ),
    );

    // Delete via ConfirmDialog
    fireEvent.click(screen.getByTestId("matter-task-delete-task-1"));
    expect(await screen.findByTestId("matter-task-delete-dialog")).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("matter-task-delete-dialog-confirm"));
    await waitFor(() =>
      expect(deleteMatterTaskMock).toHaveBeenCalledWith("m-1", "task-1"),
    );
  });

  it("AISH-03 (BUG-003): blocks creating a task with a past due date and allows today or future dates", async () => {
    const yesterdayIso = offsetDateIso(-1);
    const todayIso = todayLocalDateInput();
    const tomorrowIso = offsetDateIso(1);

    render(withClient(<MatterTasksPage />));
    const titleInput = await screen.findByPlaceholderText("Prepare reply affidavit");
    const dueInput = screen.getAllByLabelText("Due")[0];
    expect(dueInput).toHaveAttribute("min", todayIso);

    // Past due date is blocked with inline alert and zero API call.
    fireEvent.change(titleInput, { target: { value: "File overdue brief" } });
    fireEvent.change(dueInput, { target: { value: yesterdayIso } });
    fireEvent.click(screen.getAllByRole("button", { name: "Add" })[0]);

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(
      "Task due date cannot be in the past. Choose today or a future date.",
    );
    expect(createMatterTaskMock).not.toHaveBeenCalled();

    // Today's date is allowed.
    fireEvent.change(dueInput, { target: { value: todayIso } });
    fireEvent.click(screen.getAllByRole("button", { name: "Add" })[0]);
    await waitFor(() =>
      expect(createMatterTaskMock).toHaveBeenCalledWith(
        "m-1",
        expect.objectContaining({ title: "File overdue brief", due_on: todayIso }),
      ),
    );

    // Future date is also allowed.
    fireEvent.change(titleInput, { target: { value: "Prepare compilation" } });
    fireEvent.change(dueInput, { target: { value: tomorrowIso } });
    fireEvent.click(screen.getAllByRole("button", { name: "Add" })[0]);
    await waitFor(() =>
      expect(createMatterTaskMock).toHaveBeenCalledWith(
        "m-1",
        expect.objectContaining({ title: "Prepare compilation", due_on: tomorrowIso }),
      ),
    );
  });

  it("AISH-03 (BUG-003): allows editing an existing overdue task when due date is unchanged, but blocks changing to another past date", async () => {
    const pastIso = offsetDateIso(-5);
    const otherPastIso = offsetDateIso(-2);
    listManagedMatterTasksMock.mockResolvedValue({
      matter_id: "m-1",
      tasks: [
        {
          ...TASKS.tasks[0],
          due_on: pastIso,
        },
      ],
    });

    render(withClient(<MatterTasksPage />));
    await screen.findByText("Draft rejoinder");

    fireEvent.click(screen.getByTestId("matter-task-edit-task-1"));
    const dialog = await screen.findByTestId("edit-task-dialog");

    // Changing due date to another past date is blocked inline.
    fireEvent.change(within(dialog).getByTestId("edit-task-due"), {
      target: { value: otherPastIso },
    });
    fireEvent.click(within(dialog).getByTestId("edit-task-submit"));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent(
      "Task due date cannot be in the past. Choose today or a future date.",
    );
    expect(manageMatterTaskMock).not.toHaveBeenCalled();

    // Leaving the original overdue date unchanged allows editing title/priority.
    fireEvent.change(within(dialog).getByTestId("edit-task-due"), {
      target: { value: pastIso },
    });
    fireEvent.change(within(dialog).getByTestId("edit-task-title"), {
      target: { value: "Draft revised rejoinder" },
    });
    fireEvent.click(within(dialog).getByTestId("edit-task-submit"));
    await waitFor(() =>
      expect(manageMatterTaskMock).toHaveBeenCalledWith(
        "m-1",
        "task-1",
        expect.objectContaining({ title: "Draft revised rejoinder", due_on: pastIso }),
      ),
    );
  });

  it("AISH-04 (BUG-004): displays automatic Admin reassignment status on overdue incomplete tasks and hides it on completed tasks", async () => {
    const pastIso = offsetDateIso(-3);
    listCurrentCompanyUsersMock.mockResolvedValue({
      company_id: "c-1",
      company_slug: "firm",
      users: [
        {
          membership_id: "mem-1",
          role: "member",
          membership_active: true,
          user_id: "u-1",
          email: "aditi@example.com",
          full_name: "Aditi Associate",
          user_active: true,
          created_at: "2026-01-01T00:00:00Z",
        },
        {
          membership_id: "mem-admin",
          role: "admin",
          membership_active: true,
          user_id: "u-admin",
          email: "admin@example.com",
          full_name: "Meera Admin",
          user_active: true,
          created_at: "2026-01-01T00:00:00Z",
        },
      ],
    });
    listManagedMatterTasksMock.mockResolvedValue({
      matter_id: "m-1",
      tasks: [
        {
          ...TASKS.tasks[0],
          id: "task-overdue-admin",
          title: "Overdue admin task",
          due_on: pastIso,
          status: "todo",
          owner_membership_id: "mem-admin",
          owner_name: "Meera Admin",
        },
        {
          ...TASKS.tasks[0],
          id: "task-overdue-escalated",
          title: "Overdue escalated task",
          due_on: pastIso,
          status: "in_progress",
          owner_membership_id: "mem-1",
          owner_name: "Aditi Associate",
        },
        {
          ...TASKS.tasks[0],
          id: "task-completed-past",
          title: "Completed past task",
          due_on: pastIso,
          status: "completed",
          owner_membership_id: "mem-admin",
          owner_name: "Meera Admin",
          completed_at: "2026-05-16T01:00:00Z",
        },
      ],
    });

    render(withClient(<MatterTasksPage />));

    const adminBanner = await screen.findByTestId("matter-task-due-reassigned-task-overdue-admin");
    await waitFor(() =>
      expect(adminBanner).toHaveTextContent(
        "Overdue — automatically reassigned to Admin (Meera Admin). Extend due date to reassign.",
      ),
    );
    expect(screen.queryByTestId("matter-task-reassign-task-overdue-admin")).toBeNull();

    const escalatedBanner = screen.getByTestId("matter-task-due-reassigned-task-overdue-escalated");
    expect(escalatedBanner).toHaveTextContent(
      "Overdue — escalated to Admin. Extend due date to reassign.",
    );
    expect(screen.queryByTestId("matter-task-reassign-task-overdue-escalated")).toBeNull();

    // Completed task stays untouched — no auto-reassignment or escalation status.
    expect(screen.getByTestId("matter-task-task-completed-past")).toBeInTheDocument();
    expect(screen.queryByTestId("matter-task-due-reassigned-task-completed-past")).toBeNull();
    expect(screen.queryByTestId("matter-task-reassign-task-completed-past")).toBeNull();
  });
});

// Nov 24 workbook row 2: Today and the cockpit "Next action" Open link name a
// task or deadline; the Tasks page must open that exact item.
describe("MatterTasksPage deep links", () => {
  beforeEach(() => {
    useMatterWorkspaceMock.mockReturnValue({ data: WORKSPACE });
    listManagedMatterTasksMock.mockResolvedValue(TASKS);
    listCurrentCompanyUsersMock.mockResolvedValue({
      company_id: "c-1",
      company_slug: "firm",
      users: [],
    });
    listMatterDeadlinesMock.mockResolvedValue(DEADLINES);
  });

  it("focuses and marks the task named by ?task=", async () => {
    navigation.search = new URLSearchParams("task=task-2");
    render(withClient(<MatterTasksPage />));
    const row = await screen.findByTestId("matter-task-task-2");
    await waitFor(() => expect(row).toHaveFocus());
    expect(row).toHaveAttribute("aria-current", "true");
    expect(screen.getByTestId("matter-task-task-1")).not.toHaveAttribute("aria-current");
    expect(screen.queryByTestId("matter-tasks-focus-missing")).toBeNull();
  });

  it("focuses the deadline named by ?deadline=", async () => {
    navigation.search = new URLSearchParams("deadline=deadline-1");
    render(withClient(<MatterTasksPage />));
    const row = await screen.findByTestId("matter-deadline-deadline-1");
    await waitFor(() => expect(row).toHaveFocus());
    expect(row).toHaveAttribute("aria-current", "true");
  });

  it("says so when the linked task no longer exists", async () => {
    navigation.search = new URLSearchParams("task=task-removed");
    render(withClient(<MatterTasksPage />));
    expect(await screen.findByTestId("matter-tasks-focus-missing")).toHaveTextContent(
      "The task you opened is no longer on this matter.",
    );
    navigation.search = new URLSearchParams();
  });
});
