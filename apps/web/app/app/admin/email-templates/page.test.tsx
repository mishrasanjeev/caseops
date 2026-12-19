import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const {
  archiveEmailTemplateMock,
  createEmailTemplateMock,
  listEmailTemplatesMock,
  toastErrorMock,
  toastSuccessMock,
  updateEmailTemplateMock,
} = vi.hoisted(() => ({
  archiveEmailTemplateMock: vi.fn(),
  createEmailTemplateMock: vi.fn(),
  listEmailTemplatesMock: vi.fn(),
  toastErrorMock: vi.fn(),
  toastSuccessMock: vi.fn(),
  updateEmailTemplateMock: vi.fn(),
}));

vi.mock("@/lib/api/endpoints", () => ({
  archiveEmailTemplate: archiveEmailTemplateMock,
  createEmailTemplate: createEmailTemplateMock,
  listEmailTemplates: listEmailTemplatesMock,
  updateEmailTemplate: updateEmailTemplateMock,
}));

vi.mock("sonner", () => ({
  toast: { success: toastSuccessMock, error: toastErrorMock },
}));

import AdminEmailTemplatesPage from "@/app/app/admin/email-templates/page";
import type { EmailTemplateRecord } from "@/lib/api/schemas";

function withClient(children: ReactNode) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

const SAMPLE_TEMPLATE: EmailTemplateRecord = {
  id: "tpl-1",
  name: "Hearing Reminder",
  kind: "hearing_reminder",
  description: "Sent before listed hearings.",
  subject_template: "Hearing on {{hearing_date}} for {{client_name}}",
  body_template: "Dear {{client_name}}, please note {{hearing_date}}.",
  variables: [
    { name: "hearing_date", label: "Hearing Date", required: true },
    { name: "client_name", label: "Client Name", required: false },
  ],
  is_active: true,
  created_at: "2026-05-01T00:00:00Z",
  updated_at: "2026-05-02T00:00:00Z",
} as EmailTemplateRecord;

describe("AdminEmailTemplatesPage", () => {
  beforeEach(() => {
    listEmailTemplatesMock.mockReset();
    createEmailTemplateMock.mockReset();
    updateEmailTemplateMock.mockReset();
    archiveEmailTemplateMock.mockReset();
    toastSuccessMock.mockReset();
    toastErrorMock.mockReset();
  });

  it("renders error state with retry and empty state when no templates exist", async () => {
    const user = userEvent.setup();
    listEmailTemplatesMock.mockRejectedValueOnce(new Error("Service unavailable"));
    listEmailTemplatesMock.mockResolvedValueOnce({ templates: [] });

    render(withClient(<AdminEmailTemplatesPage />));
    expect(await screen.findByText("Could not load templates")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /Try again|Retry/i }));
    expect(await screen.findByText("No templates yet")).toBeInTheDocument();
  });

  it("creates a new template with auto-detected variables and guards blank submits", async () => {
    const user = userEvent.setup();
    listEmailTemplatesMock.mockResolvedValue({ templates: [] });
    createEmailTemplateMock.mockResolvedValue({ id: "tpl-new" });

    render(withClient(<AdminEmailTemplatesPage />));
    expect(await screen.findByText("No templates yet")).toBeInTheDocument();

    await user.click(screen.getByTestId("email-template-new-toggle"));
    expect(screen.getByTestId("email-template-submit")).toBeDisabled();

    fireEvent.change(screen.getByTestId("email-template-name"), {
      target: { value: "  Status Update  " },
    });
    fireEvent.change(screen.getByTestId("email-template-kind"), {
      target: { value: "   " },
    });
    fireEvent.change(screen.getByTestId("email-template-description"), {
      target: { value: "Weekly matter note" },
    });
    fireEvent.change(screen.getByTestId("email-template-subject"), {
      target: { value: "Update for {{client_name}}" },
    });
    fireEvent.change(screen.getByTestId("email-template-body"), {
      target: { value: "Dear {{client_name}}, next date {{hearing_date}}." },
    });

    expect(screen.getByText("Detected variables (2)")).toBeInTheDocument();
    await user.click(screen.getByTestId("email-template-submit"));

    await waitFor(() => {
      expect(createEmailTemplateMock).toHaveBeenCalledWith({
        name: "Status Update",
        kind: "general",
        description: "Weekly matter note",
        subject_template: "Update for {{client_name}}",
        body_template: "Dear {{client_name}}, next date {{hearing_date}}.",
        variables: [
          { name: "client_name", label: null, required: true },
          { name: "hearing_date", label: null, required: true },
        ],
      });
    });
    expect(toastSuccessMock).toHaveBeenCalledWith("Template saved.");
  });

  it("edits an existing template with optimistic concurrency, handles edit failure, and archives via ConfirmDialog", async () => {
    const user = userEvent.setup();
    listEmailTemplatesMock.mockResolvedValue({ templates: [SAMPLE_TEMPLATE] });
    updateEmailTemplateMock.mockRejectedValueOnce(new Error("Stale version"));
    updateEmailTemplateMock.mockResolvedValueOnce({ ...SAMPLE_TEMPLATE, name: "Hearing Notice" });
    archiveEmailTemplateMock.mockResolvedValue({ archived: true });

    render(withClient(<AdminEmailTemplatesPage />));
    expect(await screen.findByTestId("email-template-tpl-1")).toBeInTheDocument();
    expect(screen.getByText("{{client_name}}?")).toBeInTheDocument();

    // Open edit form and cancel once
    await user.click(screen.getByTestId("email-template-edit-tpl-1"));
    await user.click(screen.getByRole("button", { name: "Cancel editing" }));
    expect(screen.queryByRole("heading", { name: "Edit template" })).not.toBeInTheDocument();

    // Open edit form again, modify name + body (preserving existing variable metadata)
    await user.click(screen.getByTestId("email-template-edit-tpl-1"));
    fireEvent.change(screen.getByTestId("email-template-name"), {
      target: { value: "Hearing Notice" },
    });
    fireEvent.change(screen.getByTestId("email-template-body"), {
      target: { value: "Hello {{client_name}}, listed on {{hearing_date}} in {{court_name}}." },
    });

    // First save rejects -> refreshes list + shows error toast
    await user.click(screen.getByTestId("email-template-submit"));
    await waitFor(() => {
      expect(toastErrorMock).toHaveBeenCalled();
    });

    // Second save succeeds
    await user.click(screen.getByTestId("email-template-submit"));
    await waitFor(() => {
      expect(updateEmailTemplateMock).toHaveBeenLastCalledWith({
        templateId: "tpl-1",
        expected_updated_at: "2026-05-02T00:00:00Z",
        name: "Hearing Notice",
        body_template: "Hello {{client_name}}, listed on {{hearing_date}} in {{court_name}}.",
        variables: [
          { name: "hearing_date", label: "Hearing Date", required: true },
          { name: "client_name", label: "Client Name", required: false },
          { name: "court_name", label: null, required: true },
        ],
      });
    });

    // Archive flow via ConfirmDialog
    await user.click(screen.getByTestId("email-template-archive-tpl-1"));
    expect(screen.getByTestId("email-template-archive-dialog")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Archive template" }));
    await waitFor(() => {
      expect(archiveEmailTemplateMock).toHaveBeenCalledWith("tpl-1", expect.anything());
      expect(toastSuccessMock).toHaveBeenCalledWith("Template archived.");
    });
  });
});
