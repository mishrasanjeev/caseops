import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const {
  matterMock,
  workProductMock,
  invoicesMock,
  timeEntriesMock,
  fetchTasksMock,
  startTaskMock,
  uploadTaskFileMock,
  replaceTaskFileMock,
  deleteTaskFileMock,
  submitTaskMock,
  submitInvoiceWithTasksMock,
} = vi.hoisted(() => ({
  matterMock: vi.fn(),
  workProductMock: vi.fn(),
  invoicesMock: vi.fn(),
  timeEntriesMock: vi.fn(),
  fetchTasksMock: vi.fn(),
  startTaskMock: vi.fn(),
  uploadTaskFileMock: vi.fn(),
  replaceTaskFileMock: vi.fn(),
  deleteTaskFileMock: vi.fn(),
  submitTaskMock: vi.fn(),
  submitInvoiceWithTasksMock: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  useParams: () => ({ id: "matter-oc-1" }),
}));

vi.mock("@/lib/api/portal", () => ({
  fetchPortalOcMatter: matterMock,
  fetchPortalOcWorkProduct: workProductMock,
  fetchPortalOcInvoices: invoicesMock,
  fetchPortalOcTimeEntries: timeEntriesMock,
  uploadPortalOcWorkProduct: vi.fn(),
  submitPortalOcInvoice: vi.fn(),
  submitPortalOcTimeEntry: vi.fn(),
}));

vi.mock("@/lib/api/outside-counsel-workflow", () => ({
  fetchPortalOcTasks: fetchTasksMock,
  startPortalOcTask: startTaskMock,
  uploadPortalOcTaskFile: uploadTaskFileMock,
  replacePortalOcTaskFile: replaceTaskFileMock,
  deletePortalOcTaskFile: deleteTaskFileMock,
  submitPortalOcTask: submitTaskMock,
  submitPortalOcInvoiceWithTasks: submitInvoiceWithTasksMock,
  portalOcTaskFilePreviewPath: (m: string, t: string, f: string) =>
    `/api/portal/oc/matters/${m}/tasks/${t}/files/${f}/download?inline=true`,
  downloadPortalOcTaskFile: vi.fn(),
  downloadPortalOcReferenceDoc: vi.fn(),
}));

vi.mock("@/components/document/PdfPreviewDialog", () => ({
  PdfPreviewDialog: (props: { open: boolean; title: string; source: string | null }) =>
    props.open ? (
      <div role="dialog" aria-label={props.title} data-source={props.source ?? ""} />
    ) : null,
}));

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));

import PortalOcMatterDetailPage from "@/app/portal/oc/matters/[id]/page";

function withClient(children: ReactNode) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

const MATTER = {
  id: "matter-oc-1",
  title: "State v Mehta",
  matter_code: "OC-001",
  status: "active",
  practice_area: "Commercial",
  forum_level: "high_court",
  court_name: "Delhi High Court",
  next_hearing_on: "2026-12-25",
};

const TASK_DRAFT = {
  id: "task-draft",
  company_id: "co1",
  matter_id: "matter-oc-1",
  assignment_id: null,
  outside_counsel_id: "c1",
  counsel_name: "Deshmukh Chambers",
  portal_user_id: "pu1",
  portal_user_name: "Adv. Rohan",
  portal_user_email: "rohan@deshmukh.in",
  internal_contact_membership_id: "m1",
  internal_contact_name: "Partner One",
  created_by_membership_id: "m1",
  title: "Draft",
  instructions: "Prepare written statement.",
  expected_deliverables: ["Main draft", "Annexures"],
  priority: "urgent" as const,
  assigned_on: "2026-12-01",
  due_on: "2026-12-05",
  requires_document: true,
  status: "pending" as const,
  is_overdue: true,
  counsel_status_label: "Pending",
  firm_status_label: "Assigned / Pending",
  completion_note: null,
  review_comment: null,
  reviewed_by_membership_id: null,
  reviewed_by_name: null,
  reviewed_at: null,
  submitted_at: null,
  submission_version: 0,
  reassigned_from_portal_user_id: null,
  reference_documents: [
    {
      id: "ref-1",
      matter_attachment_id: "att-ref-1",
      original_filename: "plaint.pdf",
      content_type: "application/pdf",
      size_bytes: 2048,
    },
  ],
  files: [
    {
      id: "file-1",
      task_id: "task-draft",
      portal_user_id: "pu1",
      submission_version: 1,
      original_filename: "draft_v1.pdf",
      content_type: "application/pdf",
      size_bytes: 4096,
      sha256_hex: "abc",
      stage_status: "staged" as const,
      replace_count: 0,
      can_replace: true,
      replaced_from_file_id: null,
      replaced_at: null,
      submitted_at: null,
      matter_attachment_id: null,
      review_status: "pending_submission" as const,
      review_comment: null,
      reviewed_by_membership_id: null,
      reviewed_by_name: null,
      reviewed_at: null,
      created_at: "2026-12-06T10:00:00Z",
      updated_at: "2026-12-06T10:00:00Z",
    },
  ],
  created_at: "2026-12-01T10:00:00Z",
  updated_at: "2026-12-06T10:00:00Z",
};

describe("PortalOcMatterDetailPage assigned tasks & deliverable submission (§4–§6)", () => {
  beforeEach(() => {
    matterMock.mockReset();
    workProductMock.mockReset();
    invoicesMock.mockReset();
    timeEntriesMock.mockReset();
    fetchTasksMock.mockReset();
    startTaskMock.mockReset();
    uploadTaskFileMock.mockReset();
    replaceTaskFileMock.mockReset();
    deleteTaskFileMock.mockReset();
    submitTaskMock.mockReset();
    submitInvoiceWithTasksMock.mockReset();

    matterMock.mockResolvedValue(MATTER);
    workProductMock.mockResolvedValue({ items: [] });
    invoicesMock.mockResolvedValue({ invoices: [] });
    timeEntriesMock.mockResolvedValue({ entries: [] });
    fetchTasksMock.mockResolvedValue({
      tasks: [TASK_DRAFT],
      permissions: { can_upload: true, can_reply: true, can_invoice: true },
    });
    startTaskMock.mockResolvedValue({ ...TASK_DRAFT, status: "in_progress", counsel_status_label: "In Progress" });
    submitTaskMock.mockResolvedValue({
      ...TASK_DRAFT,
      status: "submitted_for_review",
      counsel_status_label: "Completed – Awaiting Firm Review",
    });
    deleteTaskFileMock.mockResolvedValue(undefined);
  });

  it("renders Assigned Tasks with Overdue badge, Start Work button, and NO manual Complete button", async () => {
    const user = userEvent.setup();
    render(withClient(<PortalOcMatterDetailPage />));

    expect(await screen.findByTestId("portal-oc-task-task-draft")).toBeInTheDocument();
    expect(screen.getByTestId("portal-oc-task-overdue-task-draft")).toHaveTextContent("Overdue");
    expect(screen.getByTestId("portal-oc-task-status-task-draft")).toHaveTextContent("Pending");
    expect(screen.queryByRole("button", { name: /mark completed/i })).not.toBeInTheDocument();

    await user.click(screen.getByTestId("portal-oc-task-start-task-draft"));
    await waitFor(() => expect(startTaskMock).toHaveBeenCalledWith("matter-oc-1", "task-draft"));
  });

  it("supports preview, confirmed draft removal, and Submit for Review on a selected task", async () => {
    const user = userEvent.setup();
    render(withClient(<PortalOcMatterDetailPage />));

    await user.click(await screen.findByTestId("portal-oc-task-upload-cta-task-draft"));
    expect(screen.getByTestId("portal-oc-task-select")).toHaveValue("task-draft");
    expect(screen.getByTestId("portal-oc-staged-file-file-1")).toBeInTheDocument();

    // Preview opens PdfPreviewDialog pointing to the portal task file preview path
    await user.click(screen.getByTestId("portal-oc-file-preview-file-1"));
    expect(screen.getByRole("dialog", { name: "draft_v1.pdf" })).toHaveAttribute(
      "data-source",
      "/api/portal/oc/matters/matter-oc-1/tasks/task-draft/files/file-1/download?inline=true",
    );

    // Submit for Review sends submitPortalOcTask
    await user.click(screen.getByTestId("portal-oc-task-submit"));
    await waitFor(() =>
      expect(submitTaskMock).toHaveBeenCalledWith("matter-oc-1", "task-draft", null),
    );
  });

  it("confirms draft removal through ConfirmDialog before calling deletePortalOcTaskFile", async () => {
    const user = userEvent.setup();
    render(withClient(<PortalOcMatterDetailPage />));

    await user.click(await screen.findByTestId("portal-oc-task-upload-cta-task-draft"));
    await user.click(screen.getByTestId("portal-oc-file-remove-file-1"));
    expect(screen.getByTestId("portal-oc-file-remove-dialog")).toBeInTheDocument();
    expect(deleteTaskFileMock).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "Remove draft" }));
    await waitFor(() =>
      expect(deleteTaskFileMock).toHaveBeenCalledWith("matter-oc-1", "task-draft", "file-1"),
    );
  });

  it("links selected tasks when submitting an OC invoice", async () => {
    const user = userEvent.setup();
    submitInvoiceWithTasksMock.mockResolvedValue({ id: "inv-linked" });
    render(withClient(<PortalOcMatterDetailPage />));

    await screen.findByTestId("portal-oc-task-task-draft");
    await user.click(screen.getByRole("tab", { name: /invoices/i }));
    await user.type(screen.getByTestId("portal-oc-invoice-number"), "OC-LINK-1");
    await user.type(screen.getByTestId("portal-oc-invoice-description"), "Drafting work");
    await user.type(screen.getByTestId("portal-oc-invoice-amount"), "2000000");
    await user.click(screen.getByTestId("portal-oc-invoice-task-task-draft"));
    await user.click(screen.getByTestId("portal-oc-invoice-submit"));

    await waitFor(() => expect(submitInvoiceWithTasksMock).toHaveBeenCalledTimes(1));
    expect(submitInvoiceWithTasksMock.mock.calls[0][1]).toMatchObject({
      invoice_number: "OC-LINK-1",
      linked_task_ids: ["task-draft"],
    });
  });
});
